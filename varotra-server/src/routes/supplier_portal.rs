//! Portail fournisseur (Phase 6, §12.5/§13) : inscription, partenariats et
//! traitement des commandes reçues des magasins.
//!
//! Le fournisseur est un `account_users` de type `supplier` lié à un
//! `supplier_accounts` (colonne `supplier_id`, prévue par la migration 0001).
//! Toutes les routes vérifient l'appartenance réelle (aïeule) via
//! `require_supplier` ; l'isolation inter-magasins (§C) s'applique aussi :
//! un fournisseur ne voit que les commandes des magasins avec lesquels il a
//! un partenariat actif.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::auth::password;
use crate::error::{AppError, AppResult};
use crate::routes::purchase_orders;
use crate::state::AppState;

/// Résout le compte courant en fournisseur actif → id de `supplier_accounts`.
async fn require_supplier(pool: &sqlx::PgPool, user_id: &str) -> AppResult<Uuid> {
    let uid = Uuid::parse_str(user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT a.supplier_id, sup.status FROM account_users a \
         JOIN supplier_accounts sup ON sup.id = a.supplier_id \
         WHERE a.id = $1 AND a.account_type = 'supplier' AND a.is_active",
    )
    .bind(uid)
    .fetch_optional(pool)
    .await?;
    let Some((supplier_id, status)) = row else {
        return Err(AppError::Forbidden(
            "accès réservé au portail fournisseur".to_string(),
        ));
    };
    if status != "active" {
        return Err(AppError::Forbidden(
            "compte fournisseur suspendu".to_string(),
        ));
    }
    Ok(supplier_id)
}

// ---------- Inscription fournisseur (public) ----------

#[derive(Debug, Deserialize, ToSchema)]
pub struct RegisterSupplierRequest {
    pub email: String,
    pub password: String,
    pub company_name: String,
    #[serde(default)]
    pub contact_name: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub tax_id: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SupplierCreatedDto {
    pub user_id: String,
    pub supplier_id: String,
    pub company_name: String,
    pub email: String,
}

/// Inscription au portail fournisseur — création simultanée du compte de
/// connexion (`account_users`, type `supplier`) et du compte commercial
/// (`supplier_accounts`). Connexion ensuite via `/auth/login` standard.
#[utoipa::path(post, path = "/v1/auth/register-supplier", tag = "auth",
    request_body = RegisterSupplierRequest,
    responses(
        (status = 201, description = "Compte fournisseur créé", body = SupplierCreatedDto),
        (status = 400, description = "Requête invalide ou mot de passe trop faible"),
        (status = 409, description = "Email déjà utilisé")
    ))]
pub async fn register_supplier(
    State(state): State<AppState>,
    Json(req): Json<RegisterSupplierRequest>,
) -> AppResult<(StatusCode, Json<SupplierCreatedDto>)> {
    let email = req.email.trim().to_lowercase();
    if !email.contains('@') {
        return Err(AppError::BadRequest("email invalide".to_string()));
    }
    let company = req.company_name.trim();
    if company.is_empty() {
        return Err(AppError::BadRequest("raison sociale requise".to_string()));
    }
    if req.password.chars().count() < 10 {
        return Err(AppError::BadRequest(
            "mot de passe trop faible (≥ 10 caractères)".to_string(),
        ));
    }
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM account_users WHERE lower(email) = $1")
            .bind(&email)
            .fetch_optional(&state.pool)
            .await?;
    if exists.is_some() {
        return Err(AppError::Conflict("email déjà utilisé".to_string()));
    }
    let hash = password::hash_password(&req.password)
        .map_err(|e| AppError::BadRequest(format!("mot de passe refusé : {e}")))?;
    let supplier_id = Uuid::new_v4();
    let user_id = Uuid::new_v4();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO supplier_accounts (id, company_name, contact_name, email, phone, address, tax_id) \
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(supplier_id)
    .bind(company)
    .bind(&req.contact_name)
    .bind(&email)
    .bind(&req.phone)
    .bind(&req.address)
    .bind(&req.tax_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO account_users (id, email, password_hash, full_name, account_type, supplier_id) \
         VALUES ($1, $2, $3, $4, 'supplier', $5)",
    )
    .bind(user_id)
    .bind(&email)
    .bind(hash)
    .bind(req.contact_name.as_deref().unwrap_or(company))
    .bind(supplier_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(SupplierCreatedDto {
            user_id: user_id.to_string(),
            supplier_id: supplier_id.to_string(),
            company_name: company.to_string(),
            email,
        }),
    ))
}

// ---------- Partenariats ----------

#[derive(Debug, Serialize, ToSchema)]
pub struct SupplierRelationshipDto {
    pub id: String,
    pub store_id: String,
    pub store_name: String,
    pub store_code: String,
    pub status: String,
    pub commercial_terms: serde_json::Value,
    pub associated_at: String,
}

/// Liste des partenariats du fournisseur (tous statuts).
#[utoipa::path(get, path = "/v1/supplier/relationships", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    responses(
        (status = 200, description = "Partenariats", body = [SupplierRelationshipDto]),
        (status = 403, description = "Accès réservé au portail fournisseur")
    ))]
pub async fn list_relationships(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<SupplierRelationshipDto>>> {
    let supplier_id = require_supplier(&state.pool, &auth.user_id).await?;
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        store_id: Uuid,
        store_name: String,
        store_code: String,
        status: String,
        commercial_terms: serde_json::Value,
        associated_at: chrono::DateTime<chrono::Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT r.id, r.store_id, s.name AS store_name, s.store_code, r.status, \
                r.commercial_terms, r.associated_at \
         FROM supplier_store_relationships r \
         JOIN stores s ON s.id = r.store_id \
         WHERE r.supplier_id = $1 ORDER BY r.associated_at DESC LIMIT 200",
    )
    .bind(supplier_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| SupplierRelationshipDto {
                id: r.id.to_string(),
                store_id: r.store_id.to_string(),
                store_name: r.store_name,
                store_code: r.store_code,
                status: r.status,
                commercial_terms: r.commercial_terms,
                associated_at: r.associated_at.to_rfc3339(),
            })
            .collect(),
    ))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SupplierDecisionRequest {
    #[serde(default)]
    pub note: Option<String>,
}

async fn supplier_transition_relationship(
    pool: &sqlx::PgPool,
    user_id: &str,
    rel_id: Uuid,
    from: &[&str],
    to: &str,
) -> AppResult<()> {
    let supplier_id = require_supplier(pool, user_id).await?;
    let updated = sqlx::query(
        "UPDATE supplier_store_relationships SET status = $1 \
         WHERE id = $2 AND supplier_id = $3 AND status = ANY($4)",
    )
    .bind(to)
    .bind(rel_id)
    .bind(supplier_id)
    .bind(from)
    .execute(pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::NotFound(
            "partenariat introuvable ou statut incompatible".to_string(),
        ));
    }
    Ok(())
}

/// Acceptation d'un partenariat demandé par un magasin (`pending → active`).
#[utoipa::path(post, path = "/v1/supplier/relationships/{rel_id}/accept", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(("rel_id" = Uuid, Path, description = "Identifiant du partenariat")),
    responses(
        (status = 204, description = "Partenariat activé"),
        (status = 403, description = "Accès réservé au portail fournisseur"),
        (status = 404, description = "Partenariat introuvable")
    ))]
pub async fn accept_relationship(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(rel_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    supplier_transition_relationship(&state.pool, &auth.user_id, rel_id, &["pending"], "active")
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Refus d'un partenariat demandé (`pending → ended`).
#[utoipa::path(post, path = "/v1/supplier/relationships/{rel_id}/reject", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(("rel_id" = Uuid, Path, description = "Identifiant du partenariat")),
    responses(
        (status = 204, description = "Partenariat refusé"),
        (status = 404, description = "Partenariat introuvable")
    ))]
pub async fn reject_relationship(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(rel_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    supplier_transition_relationship(&state.pool, &auth.user_id, rel_id, &["pending"], "ended")
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Suspension ou fin d'un partenariat actif.
#[utoipa::path(post, path = "/v1/supplier/relationships/{rel_id}/end", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(("rel_id" = Uuid, Path, description = "Identifiant du partenariat")),
    responses(
        (status = 204, description = "Partenariat clos"),
        (status = 404, description = "Partenariat introuvable")
    ))]
pub async fn end_relationship(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(rel_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    supplier_transition_relationship(
        &state.pool,
        &auth.user_id,
        rel_id,
        &["active", "pending"],
        "ended",
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- Commandes reçues ----------

#[derive(Debug, Deserialize, IntoParams)]
pub struct SupplierOrdersQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// Commandes adressées au fournisseur (partenariats actifs uniquement).
#[utoipa::path(get, path = "/v1/supplier/orders", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(SupplierOrdersQuery),
    responses(
        (status = 200, description = "Commandes reçues", body = [purchase_orders::PurchaseOrderDto]),
        (status = 403, description = "Accès réservé au portail fournisseur")
    ))]
pub async fn list_orders(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(q): Query<SupplierOrdersQuery>,
) -> AppResult<Json<Vec<purchase_orders::PurchaseOrderDto>>> {
    let supplier_id = require_supplier(&state.pool, &auth.user_id).await?;
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let sql = match q.status.as_deref() {
        Some(st) if purchase_orders::PO_STATUSES.contains(&st) => {
            "SELECT id FROM purchase_orders WHERE supplier_id = $1 AND status = $2 \
             ORDER BY created_at DESC LIMIT $3".to_string()
        }
        Some(st) => return Err(AppError::BadRequest(format!("statut inconnu : {st}"))),
        None => "SELECT id FROM purchase_orders WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT $2".to_string(),
    };
    let mut query = sqlx::query_scalar::<_, Uuid>(&sql).bind(supplier_id);
    if q.status.is_some() {
        query = query.bind(q.status.as_deref().unwrap()).bind(limit);
    } else {
        query = query.bind(limit);
    }
    let ids = query.fetch_all(&state.pool).await?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(purchase_orders::fetch_order_dto(&state.pool, id).await?);
    }
    Ok(Json(out))
}

/// Garde d'isolation : la commande appartient au fournisseur ET le partenariat
/// avec le magasin émetteur est actif (sinon 404, pas de divulgation).
async fn ensure_supplier_order(pool: &sqlx::PgPool, user_id: &str, po_id: Uuid) -> AppResult<Uuid> {
    let supplier_id = require_supplier(pool, user_id).await?;
    let ok: Option<Uuid> = sqlx::query_scalar(
        "SELECT po.id FROM purchase_orders po \
         JOIN supplier_store_relationships r \
           ON r.supplier_id = po.supplier_id AND r.store_id = po.store_id AND r.status = 'active' \
         WHERE po.id = $1 AND po.supplier_id = $2",
    )
    .bind(po_id)
    .bind(supplier_id)
    .fetch_optional(pool)
    .await?;
    ok.ok_or_else(|| AppError::NotFound("commande introuvable".to_string()))
}

/// Détail complet d'une commande vue par le fournisseur.
#[utoipa::path(get, path = "/v1/supplier/orders/{po_id}", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Détail de la commande", body = purchase_orders::PurchaseOrderDetailDto),
        (status = 404, description = "Commande introuvable ou accès refusé")
    ))]
pub async fn get_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
) -> AppResult<Json<purchase_orders::PurchaseOrderDetailDto>> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    let order = purchase_orders::fetch_order_dto(&state.pool, po_id).await?;
    let history = purchase_orders::bundle_json(
        &state.pool,
        "SELECT COALESCE(from_status,''), to_status, actor_side, COALESCE(note,''), created_at \
         FROM purchase_order_status_history WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    let proposals = purchase_orders::bundle_json(
        &state.pool,
        "SELECT id, lines, total_amount, COALESCE(note,''), status, created_at, decided_at \
         FROM purchase_order_proposals WHERE order_id = $1 ORDER BY created_at DESC",
        po_id,
    )
    .await?;
    let messages = purchase_orders::bundle_json(
        &state.pool,
        "SELECT sender_side, body, created_at, read_at FROM purchase_order_messages \
         WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    let documents = purchase_orders::bundle_json(
        &state.pool,
        "SELECT id, doc_type, file_name, content_type, sha256, size_bytes, \
         (content_base64 IS NOT NULL) AS has_content, uploaded_by_side, created_at \
         FROM purchase_order_documents WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    Ok(Json(purchase_orders::PurchaseOrderDetailDto {
        order,
        history,
        proposals,
        messages,
        documents,
    }))
}

/// Marquage « vue » par le fournisseur (`sent → seen`).
#[utoipa::path(post, path = "/v1/supplier/orders/{po_id}/seen", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Commande marquée vue"),
        (status = 400, description = "Transition interdite")
    ))]
pub async fn mark_seen(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    let from: String = sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1")
        .bind(po_id)
        .fetch_one(&state.pool)
        .await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    purchase_orders::change_status(
        &mut tx,
        po_id,
        &from,
        "seen",
        "supplier",
        actor,
        Some("commande consultée"),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::OK)
}

/// Acceptation directe de la commande (`sent|seen → accepted`) — aucune
/// contre-proposition nécessaire.
#[utoipa::path(post, path = "/v1/supplier/orders/{po_id}/accept", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    request_body = SupplierDecisionRequest,
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Commande confirmée par le fournisseur"),
        (status = 400, description = "Transition interdite")
    ))]
pub async fn accept_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
    Json(req): Json<SupplierDecisionRequest>,
) -> AppResult<StatusCode> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    let from: String = sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1")
        .bind(po_id)
        .fetch_one(&state.pool)
        .await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    purchase_orders::change_status(
        &mut tx,
        po_id,
        &from,
        "accepted",
        "supplier",
        actor,
        req.note.as_deref(),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::OK)
}

/// Rejet de la commande (`sent|seen|proposed → rejected`, motif journalisé).
#[utoipa::path(post, path = "/v1/supplier/orders/{po_id}/reject", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    request_body = SupplierDecisionRequest,
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Commande rejetée"),
        (status = 400, description = "Transition interdite")
    ))]
pub async fn reject_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
    Json(req): Json<SupplierDecisionRequest>,
) -> AppResult<StatusCode> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    let from: String = sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1")
        .bind(po_id)
        .fetch_one(&state.pool)
        .await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    purchase_orders::change_status(
        &mut tx,
        po_id,
        &from,
        "rejected",
        "supplier",
        actor,
        req.note
            .as_deref()
            .or(Some("commande rejetée par le fournisseur")),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::OK)
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateProposalRequest {
    /// Lignes proposées en remplacement (variante produits / quantités / prix).
    pub lines: Vec<purchase_orders::OrderLineIn>,
    #[serde(default)]
    pub total_amount: Option<i64>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ProposalCreatedDto {
    pub proposal_id: String,
    pub order_id: String,
    pub order_status: String,
}

/// Contre-proposition du fournisseur (`sent|seen → proposed`) — le magasin
/// décide ensuite via `/proposals/{id}/accept` ou `/reject`.
#[utoipa::path(post, path = "/v1/supplier/orders/{po_id}/proposals", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    request_body = CreateProposalRequest,
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 201, description = "Proposition enregistrée, commande en négociation", body = ProposalCreatedDto),
        (status = 400, description = "Lignes invalides ou transition interdite")
    ))]
pub async fn create_proposal(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
    Json(req): Json<CreateProposalRequest>,
) -> AppResult<(StatusCode, Json<ProposalCreatedDto>)> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    if req.lines.is_empty() {
        return Err(AppError::BadRequest(
            "au moins une ligne proposée est requise".to_string(),
        ));
    }
    if req.lines.iter().any(|l| l.qty <= 0.0 || l.unit_price < 0) {
        return Err(AppError::BadRequest(
            "lignes invalides (qty ≤ 0 ou prix négatif)".to_string(),
        ));
    }
    let from: String = sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1")
        .bind(po_id)
        .fetch_one(&state.pool)
        .await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let total = req.total_amount.unwrap_or(0);
    let mut tx = state.pool.begin().await?;
    purchase_orders::change_status(
        &mut tx,
        po_id,
        &from,
        "proposed",
        "supplier",
        actor,
        req.note.as_deref().or(Some("contre-proposition envoyée")),
    )
    .await?;
    let prop_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO purchase_order_proposals (id, order_id, lines, total_amount, note, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(prop_id)
    .bind(po_id)
    .bind(serde_json::to_value(&req.lines).unwrap_or_default())
    .bind(total)
    .bind(&req.note)
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(ProposalCreatedDto {
            proposal_id: prop_id.to_string(),
            order_id: po_id.to_string(),
            order_status: "proposed".to_string(),
        }),
    ))
}

/// Message du fournisseur sur le fil de la commande.
#[utoipa::path(post, path = "/v1/supplier/orders/{po_id}/messages", tag = "portail fournisseur",
    security(("bearerAuth" = [])),
    request_body = purchase_orders::MessageRequest,
    params(("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 201, description = "Message envoyé"),
        (status = 404, description = "Commande introuvable ou accès refusé")
    ))]
pub async fn post_message(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(po_id): Path<Uuid>,
    Json(req): Json<purchase_orders::MessageRequest>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    ensure_supplier_order(&state.pool, &auth.user_id, po_id).await?;
    let body = req.body.trim();
    if body.is_empty() || body.len() > 5000 {
        return Err(AppError::BadRequest(
            "message vide ou trop long (> 5000)".to_string(),
        ));
    }
    let actor = Uuid::parse_str(&auth.user_id).ok();
    sqlx::query(
        "INSERT INTO purchase_order_messages (id, order_id, sender_side, sender_user, body) \
         VALUES ($1, $2, 'supplier', $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(po_id)
    .bind(actor)
    .bind(body)
    .execute(&state.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "ok": true }))))
}

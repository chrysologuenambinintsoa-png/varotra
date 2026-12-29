//! Endpoints côté magasin pour les commandes d'achat multi-parties (Phase 6, §13).
//!
//! Cycle serveur : `sent → seen → (proposed ⇄ seen) → accepted → delivered`,
//! avec `rejected` / `canceled` terminaux. Chaque transition est horodatée dans
//! `purchase_order_status_history` et auditée côté magasin. Le fournisseur agit
//! via le portail (`supplier_portal.rs`) ; les deux côtés partagent les règles
//! de transition ci-dessous.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

pub(crate) const PO_STATUSES: &[&str] = &[
    "sent",
    "seen",
    "proposed",
    "accepted",
    "rejected",
    "canceled",
    "delivered",
];

/// Transition autorisée ? (source de vérité partagée store/fournisseur)
pub(crate) fn transition_allowed(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("sent", "seen")
            | ("sent", "proposed")
            | ("seen", "proposed")
            | ("sent", "accepted")
            | ("seen", "accepted")
            | ("proposed", "accepted")
            | ("proposed", "seen") // proposition refusée par le magasin
            | ("sent", "canceled")
            | ("seen", "canceled")
            | ("proposed", "canceled")
            | ("sent", "rejected")
            | ("seen", "rejected")
            | ("proposed", "rejected")
            | ("accepted", "delivered")
    )
}

/// Applique une transition de statut avec garde et historisation (dans une tx).
pub(crate) async fn change_status(
    tx: &mut sqlx::PgConnection,
    order_id: Uuid,
    from: &str,
    to: &str,
    actor_side: &str,
    actor_user: Option<Uuid>,
    note: Option<&str>,
) -> AppResult<()> {
    if !transition_allowed(from, to) {
        return Err(AppError::BadRequest(format!(
            "transition de statut interdite : {from} → {to}"
        )));
    }
    let updated = sqlx::query(
        "UPDATE purchase_orders SET status = $1, updated_at = now() WHERE id = $2 AND status = $3",
    )
    .bind(to)
    .bind(order_id)
    .bind(from)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::Conflict(
            "la commande a changé de statut entre-temps — rechargez".to_string(),
        ));
    }
    sqlx::query(
        "INSERT INTO purchase_order_status_history (id, order_id, from_status, to_status, actor_side, actor_user, note) \
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::new_v4())
    .bind(order_id)
    .bind(from)
    .bind(to)
    .bind(actor_side)
    .bind(actor_user)
    .bind(note)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct OrderLineIn {
    pub sku: Option<String>,
    pub name: String,
    pub qty: f64,
    pub unit_price: i64, // mineures
    #[serde(default)]
    pub unit: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreatePurchaseOrderRequest {
    /// UUID local de la commande (idempotence côté client).
    pub local_id: String,
    #[serde(default)]
    pub po_no: Option<String>,
    pub supplier_account_id: Uuid,
    #[serde(default)]
    pub expected_date: Option<String>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default)]
    pub total_amount: Option<i64>,
    #[serde(default)]
    pub lines: Vec<OrderLineIn>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PurchaseOrderDto {
    pub id: String,
    pub local_id: String,
    pub po_no: Option<String>,
    pub store_id: String,
    pub store_name: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub status: String,
    pub expected_date: Option<String>,
    pub currency: String,
    pub total_amount: i64,
    pub lines: serde_json::Value,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Détail complet : commande + historique + propositions + messages + documents.
#[derive(Debug, Serialize, ToSchema)]
pub struct PurchaseOrderDetailDto {
    #[serde(flatten)]
    pub order: PurchaseOrderDto,
    pub history: serde_json::Value,
    pub proposals: serde_json::Value,
    pub messages: serde_json::Value,
    pub documents: serde_json::Value,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct ListOrdersQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// Envoi d'une commande au fournisseur — permission `purchasing.order.send`.
/// Le partenariat doit être actif ; le couple (magasin, local_id) est unique
/// (rejeu réseau → 409, la commande existe déjà côté serveur).
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = CreatePurchaseOrderRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    responses(
        (status = 201, description = "Commande envoyée au fournisseur", body = PurchaseOrderDto),
        (status = 400, description = "Requête invalide (local_id, lignes)"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin ou fournisseur introuvable"),
        (status = 409, description = "Commande déjà envoyée ou partenariat inactif")
    ))]
pub async fn create_purchase_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<CreatePurchaseOrderRequest>,
) -> AppResult<(StatusCode, Json<PurchaseOrderDto>)> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.order.send",
    )
    .await?;
    let local_id = req.local_id.trim();
    Uuid::parse_str(local_id).map_err(|_| {
        AppError::BadRequest("local_id doit être l'UUID local de la commande".to_string())
    })?;
    if !req.lines.is_empty() && req.lines.iter().any(|l| l.qty <= 0.0 || l.unit_price < 0) {
        return Err(AppError::BadRequest(
            "lignes invalides (qty ≤ 0 ou prix négatif)".to_string(),
        ));
    }

    let mut tx = state.pool.begin().await?;
    // Partenariat actif obligatoire (§13 : pas de commande hors relation établie).
    let rel: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM supplier_store_relationships \
         WHERE supplier_id = $1 AND store_id = $2 AND status = 'active'",
    )
    .bind(req.supplier_account_id)
    .bind(store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if rel.is_none() {
        return Err(AppError::Conflict(
            "aucun partenariat actif avec ce fournisseur".to_string(),
        ));
    }
    let duplicate: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM purchase_orders WHERE store_id = $1 AND local_id = $2")
            .bind(store_id)
            .bind(local_id)
            .fetch_optional(&mut *tx)
            .await?;
    if duplicate.is_some() {
        return Err(AppError::Conflict(
            "commande déjà envoyée (local_id existant)".to_string(),
        ));
    }

    let order_id = Uuid::new_v4();
    let actor = Uuid::parse_str(&auth.user_id).ok();
    sqlx::query(
        "INSERT INTO purchase_orders (id, store_id, supplier_id, local_id, po_no, status, expected_date, \
         currency, total_amount, lines, notes, created_by) \
         VALUES ($1, $2, $3, $4, $5, 'sent', $6, $7, $8, $9, $10, $11)",
    )
    .bind(order_id)
    .bind(store_id)
    .bind(req.supplier_account_id)
    .bind(local_id)
    .bind(&req.po_no)
    .bind(&req.expected_date)
    .bind(req.currency.as_deref().unwrap_or("MGA"))
    .bind(req.total_amount.unwrap_or(0))
    .bind(serde_json::to_value(&req.lines).unwrap_or_default())
    .bind(&req.notes)
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO purchase_order_status_history (id, order_id, from_status, to_status, actor_side, actor_user, note) \
         VALUES ($1, $2, NULL, 'sent', 'store', $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(order_id)
    .bind(actor)
    .bind(req.notes.as_deref().unwrap_or("commande envoyée"))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        None,
        "purchase_order.sent",
        Some("purchase_order"),
        Some(&order_id.to_string()),
        serde_json::json!({ "supplier_id": req.supplier_account_id, "local_id": local_id }),
    )
    .await;

    let dto = fetch_order_dto(&state.pool, order_id).await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Listing des commandes du magasin — tout membre actif (filtre statut optionnel).
#[utoipa::path(get, path = "/v1/stores/{id}/purchase-orders", tag = "commandes",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ListOrdersQuery),
    responses(
        (status = 200, description = "Commandes du magasin", body = [PurchaseOrderDto]),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_purchase_orders(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<ListOrdersQuery>,
) -> AppResult<Json<Vec<PurchaseOrderDto>>> {
    rbac::require_active_member(&state.pool, &auth.user_id, store_id).await?;
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    if let Some(st) = q.status.as_deref() {
        if !PO_STATUSES.contains(&st) {
            return Err(AppError::BadRequest(format!("statut inconnu : {st}")));
        }
    }
    let ids: Vec<Uuid> = match q.status.as_deref() {
        Some(st) => sqlx::query_scalar(
            "SELECT id FROM purchase_orders WHERE store_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT $3",
        )
        .bind(store_id)
        .bind(st)
        .bind(limit)
        .fetch_all(&state.pool)
        .await?,
        None => sqlx::query_scalar(
            "SELECT id FROM purchase_orders WHERE store_id = $1 ORDER BY created_at DESC LIMIT $2",
        )
        .bind(store_id)
        .bind(limit)
        .fetch_all(&state.pool)
        .await?,
    };
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(fetch_order_dto(&state.pool, id).await?);
    }
    Ok(Json(out))
}

/// Détail d'une commande — tout membre actif.
#[utoipa::path(get, path = "/v1/stores/{id}/purchase-orders/{po_id}", tag = "commandes",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Détail complet de la commande", body = PurchaseOrderDetailDto),
        (status = 404, description = "Commande introuvable ou accès refusé")
    ))]
pub async fn get_purchase_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id)): Path<(Uuid, Uuid)>,
) -> AppResult<Json<PurchaseOrderDetailDto>> {
    rbac::require_active_member(&state.pool, &auth.user_id, store_id).await?;
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    if exists.is_none() {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    }
    let order = fetch_order_dto(&state.pool, po_id).await?;
    let history = bundle_json(
        &state.pool,
        "SELECT COALESCE(from_status,''), to_status, actor_side, COALESCE(note,''), created_at \
         FROM purchase_order_status_history WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    let proposals = bundle_json(
        &state.pool,
        "SELECT id, lines, total_amount, COALESCE(note,''), status, created_at, decided_at \
         FROM purchase_order_proposals WHERE order_id = $1 ORDER BY created_at DESC",
        po_id,
    )
    .await?;
    let messages = bundle_json(
        &state.pool,
        "SELECT sender_side, body, created_at, read_at FROM purchase_order_messages \
         WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    let documents = bundle_json(
        &state.pool,
        "SELECT id, doc_type, file_name, content_type, sha256, size_bytes, \
         (content_base64 IS NOT NULL) AS has_content, uploaded_by_side, created_at \
         FROM purchase_order_documents WHERE order_id = $1 ORDER BY created_at",
        po_id,
    )
    .await?;
    Ok(Json(PurchaseOrderDetailDto {
        order,
        history,
        proposals,
        messages,
        documents,
    }))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MessageRequest {
    pub body: String,
}

/// Message commercial lié à la commande — tout membre actif.
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders/{po_id}/messages", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = MessageRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 201, description = "Message envoyé"),
        (status = 404, description = "Commande introuvable ou accès refusé")
    ))]
pub async fn post_order_message(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<MessageRequest>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    rbac::require_active_member(&state.pool, &auth.user_id, store_id).await?;
    let body = req.body.trim();
    if body.is_empty() || body.len() > 5000 {
        return Err(AppError::BadRequest(
            "message vide ou trop long (> 5000)".to_string(),
        ));
    }
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    if exists.is_none() {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    }
    let actor = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO purchase_order_messages (id, order_id, sender_side, sender_user, body) \
         VALUES ($1, $2, 'store', $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(po_id)
    .bind(actor)
    .bind(body)
    .execute(&mut *tx)
    .await?;
    crate::push::enqueue(
        &mut tx,
        store_id,
        "supplier_message",
        "Nouveau message sur une commande fournisseur",
        &format!("Commande {po_id} : un nouveau message est disponible."),
        &serde_json::json!({ "orderId": po_id, "senderSide": "store" }),
        None,
    )
    .await?;
    crate::notifications::enqueue_store_members(
        &mut tx,
        store_id,
        actor,
        "desktop_store_update",
        "Nouveau message sur une commande",
        &format!("Un message a été ajouté à la commande {po_id}."),
        &serde_json::json!({ "tab": "purchases", "storeId": store_id, "orderId": po_id }),
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "ok": true }))))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct DecisionRequest {
    #[serde(default)]
    pub note: Option<String>,
}

/// Annulation d'une commande par le magasin (statuts ouverts uniquement) —
/// permission `purchasing.order.send`.
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders/{po_id}/cancel", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = DecisionRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Commande annulée", body = PurchaseOrderDto),
        (status = 400, description = "Statut terminal ou transition interdite"),
        (status = 403, description = "Permission requise")
    ))]
pub async fn cancel_purchase_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<DecisionRequest>,
) -> AppResult<Json<PurchaseOrderDto>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.order.send",
    )
    .await?;
    let current: Option<String> =
        sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some(from) = current else {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    };
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    change_status(
        &mut tx,
        po_id,
        &from,
        "canceled",
        "store",
        actor,
        req.note.as_deref(),
    )
    .await?;
    tx.commit().await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        None,
        "purchase_order.canceled",
        Some("purchase_order"),
        Some(&po_id.to_string()),
        serde_json::json!({ "note": req.note }),
    )
    .await;
    Ok(Json(fetch_order_dto(&state.pool, po_id).await?))
}

/// Acceptation d'une proposition du fournisseur — permission
/// `purchasing.proposal.approve`. Les lignes de la commande deviennent celles de
/// la proposition (contre-offre validée), statut → `accepted`.
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders/{po_id}/proposals/{prop_id}/accept", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = DecisionRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande"), ("prop_id" = Uuid, Path, description = "Identifiant de la proposition")),
    responses(
        (status = 200, description = "Proposition acceptée, commande confirmée", body = PurchaseOrderDto),
        (status = 400, description = "Proposition non en attente"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Commande ou proposition introuvable")
    ))]
pub async fn accept_proposal(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id, prop_id)): Path<(Uuid, Uuid, Uuid)>,
    Json(req): Json<DecisionRequest>,
) -> AppResult<Json<PurchaseOrderDto>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.proposal.approve",
    )
    .await?;
    let current: Option<String> =
        sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some(from) = current else {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    };
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    let proposal: Option<(String, serde_json::Value, i64)> = sqlx::query_as(
        "SELECT status, lines, total_amount FROM purchase_order_proposals \
         WHERE id = $1 AND order_id = $2",
    )
    .bind(prop_id)
    .bind(po_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((pstatus, lines, total)) = proposal else {
        return Err(AppError::NotFound("proposition introuvable".to_string()));
    };
    if pstatus != "pending" {
        return Err(AppError::BadRequest(format!(
            "proposition déjà traitée ({pstatus})"
        )));
    }
    // Garde atomique : la commande doit toujours être dans le statut vu au push.
    change_status(
        &mut tx,
        po_id,
        &from,
        "accepted",
        "store",
        actor,
        req.note.as_deref(),
    )
    .await?;
    sqlx::query(
        "UPDATE purchase_order_proposals SET status = 'accepted', decided_at = now() WHERE id = $1",
    )
    .bind(prop_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE purchase_orders SET lines = $1, total_amount = $2, updated_at = now() WHERE id = $3")
        .bind(lines)
        .bind(total)
        .bind(po_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        None,
        "purchase_order.proposal_accepted",
        Some("purchase_order"),
        Some(&po_id.to_string()),
        serde_json::json!({ "proposal_id": prop_id }),
    )
    .await;
    Ok(Json(fetch_order_dto(&state.pool, po_id).await?))
}

/// Refus d'une proposition — la commande revient à `seen` (négociation ouverte).
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders/{po_id}/proposals/{prop_id}/reject", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = DecisionRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande"), ("prop_id" = Uuid, Path, description = "Identifiant de la proposition")),
    responses(
        (status = 200, description = "Proposition refusée", body = PurchaseOrderDto),
        (status = 403, description = "Permission requise")
    ))]
pub async fn reject_proposal(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id, prop_id)): Path<(Uuid, Uuid, Uuid)>,
    Json(req): Json<DecisionRequest>,
) -> AppResult<Json<PurchaseOrderDto>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.proposal.approve",
    )
    .await?;
    let current: Option<String> =
        sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some(from) = current else {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    };
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE purchase_order_proposals SET status = 'rejected', decided_at = now() \
         WHERE id = $1 AND order_id = $2 AND status = 'pending'",
    )
    .bind(prop_id)
    .bind(po_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::BadRequest(
            "proposition introuvable ou déjà traitée".to_string(),
        ));
    }
    change_status(
        &mut tx,
        po_id,
        &from,
        "seen",
        "store",
        actor,
        req.note.as_deref().or(Some("proposition refusée")),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(fetch_order_dto(&state.pool, po_id).await?))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct DeliverRequest {
    /// Référence locale de la réception (informatif, Phase 7) — jamais authentifiant.
    #[serde(default)]
    pub reception_id: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
}

/// Confirmation de livraison (Phase 7) : la réception a été validée localement,
/// le magasin fait passer la commande `accepted → delivered` — permission
/// `purchasing.order.send`. La réception physique reste la source locale ; le
/// serveur n'affecte jamais le stock lui-même (§13 règle absolue).
#[utoipa::path(post, path = "/v1/stores/{id}/purchase-orders/{po_id}/deliver", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = DeliverRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("po_id" = Uuid, Path, description = "Identifiant serveur de la commande")),
    responses(
        (status = 200, description = "Commande marquée livrée", body = PurchaseOrderDto),
        (status = 400, description = "Transition interdite (commande non confirmée)"),
        (status = 403, description = "Permission requise")
    ))]
pub async fn deliver_purchase_order(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, po_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<DeliverRequest>,
) -> AppResult<Json<PurchaseOrderDto>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.order.send",
    )
    .await?;
    let current: Option<String> =
        sqlx::query_scalar("SELECT status FROM purchase_orders WHERE id = $1 AND store_id = $2")
            .bind(po_id)
            .bind(store_id)
            .fetch_optional(&state.pool)
            .await?;
    let Some(from) = current else {
        return Err(AppError::NotFound("commande introuvable".to_string()));
    };
    let actor = Uuid::parse_str(&auth.user_id).ok();
    let mut tx = state.pool.begin().await?;
    let note = match (&req.reception_id, &req.note) {
        (Some(r), Some(n)) => Some(format!("réception {r} — {n}")),
        (Some(r), None) => Some(format!("réception {r}")),
        (None, n) => n.clone(),
    };
    change_status(
        &mut tx,
        po_id,
        &from,
        "delivered",
        "store",
        actor,
        note.as_deref(),
    )
    .await?;
    tx.commit().await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        None,
        "purchase_order.delivered",
        Some("purchase_order"),
        Some(&po_id.to_string()),
        serde_json::json!({ "reception_id": req.reception_id }),
    )
    .await;
    Ok(Json(fetch_order_dto(&state.pool, po_id).await?))
}

// ---------- Relations magasin ↔ fournisseur ----------

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRelationshipRequest {
    /// Email du compte fournisseur (portail).
    pub supplier_email: String,
    #[serde(default)]
    pub commercial_terms: serde_json::Value,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RelationshipDto {
    pub id: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub supplier_email: String,
    pub store_id: String,
    pub store_name: String,
    pub status: String,
    pub commercial_terms: serde_json::Value,
    pub associated_at: String,
}

/// Demande de partenariat vers un fournisseur — permission `purchasing.order.send`.
/// Le fournisseur doit accepter depuis son portail pour l'activer (§13).
#[utoipa::path(post, path = "/v1/stores/{id}/supplier-relationships", tag = "commandes",
    security(("bearerAuth" = [])),
    request_body = CreateRelationshipRequest,
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    responses(
        (status = 201, description = "Demande envoyée (pending)", body = RelationshipDto),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable"),
        (status = 409, description = "Relation déjà existante")
    ))]
pub async fn create_relationship(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<CreateRelationshipRequest>,
) -> AppResult<(StatusCode, Json<RelationshipDto>)> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.order.send",
    )
    .await?;
    let email = req.supplier_email.trim().to_lowercase();
    let supplier: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM supplier_accounts WHERE lower(email) = $1 AND status = 'active'",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;
    let Some(supplier_id) = supplier else {
        return Err(AppError::NotFound(
            "aucun compte fournisseur actif avec cet email".to_string(),
        ));
    };
    let existing: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM supplier_store_relationships WHERE supplier_id = $1 AND store_id = $2",
    )
    .bind(supplier_id)
    .bind(store_id)
    .fetch_optional(&state.pool)
    .await?;
    if existing.is_some() {
        return Err(AppError::Conflict(
            "relation déjà existante avec ce fournisseur".to_string(),
        ));
    }
    let rel_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO supplier_store_relationships (id, supplier_id, store_id, status, commercial_terms) \
         VALUES ($1, $2, $3, 'pending', $4)",
    )
    .bind(rel_id)
    .bind(supplier_id)
    .bind(store_id)
    .bind(req.commercial_terms)
    .execute(&state.pool)
    .await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "supplier_relationship.requested",
        Some("supplier_store_relationship"),
        Some(&rel_id.to_string()),
        serde_json::json!({ "supplier_id": supplier_id }),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(fetch_relationship_dto(&state.pool, rel_id).await?),
    ))
}

/// Listing des relations fournisseur du magasin — tout membre actif.
#[utoipa::path(get, path = "/v1/stores/{id}/supplier-relationships", tag = "commandes",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    responses(
        (status = 200, description = "Relations fournisseurs", body = [RelationshipDto]),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_relationships(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<RelationshipDto>>> {
    rbac::require_active_member(&state.pool, &auth.user_id, store_id).await?;
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM supplier_store_relationships WHERE store_id = $1 ORDER BY associated_at DESC LIMIT 200",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(fetch_relationship_dto(&state.pool, id).await?);
    }
    Ok(Json(out))
}

/// Clôture d'une relation par le magasin (suspension ou fin).
#[utoipa::path(post, path = "/v1/stores/{id}/supplier-relationships/{rel_id}/end", tag = "commandes",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("rel_id" = Uuid, Path, description = "Identifiant de la relation")),
    responses(
        (status = 204, description = "Relation close"),
        (status = 403, description = "Permission requise")
    ))]
pub async fn end_relationship(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, rel_id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "purchasing.order.send",
    )
    .await?;
    let updated = sqlx::query(
        "UPDATE supplier_store_relationships SET status = 'ended' \
         WHERE id = $1 AND store_id = $2 AND status IN ('pending', 'active')",
    )
    .bind(rel_id)
    .bind(store_id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::NotFound(
            "relation introuvable ou déjà close".to_string(),
        ));
    }
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "supplier_relationship.ended",
        Some("supplier_store_relationship"),
        Some(&rel_id.to_string()),
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- Helpers ----------

pub(crate) async fn fetch_order_dto(
    pool: &sqlx::PgPool,
    order_id: Uuid,
) -> AppResult<PurchaseOrderDto> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        local_id: String,
        po_no: Option<String>,
        store_id: Uuid,
        store_name: String,
        supplier_id: Uuid,
        supplier_name: String,
        status: String,
        expected_date: Option<String>,
        currency: String,
        total_amount: i64,
        lines: serde_json::Value,
        notes: Option<String>,
        created_at: chrono::DateTime<chrono::Utc>,
        updated_at: chrono::DateTime<chrono::Utc>,
    }
    let row: Row = sqlx::query_as(
        "SELECT po.id, po.local_id, po.po_no, po.store_id, s.name AS store_name, \
                po.supplier_id, sup.company_name AS supplier_name, po.status, po.expected_date, \
                po.currency, po.total_amount, po.lines, po.notes, po.created_at, po.updated_at \
         FROM purchase_orders po \
         JOIN stores s ON s.id = po.store_id \
         JOIN supplier_accounts sup ON sup.id = po.supplier_id \
         WHERE po.id = $1",
    )
    .bind(order_id)
    .fetch_one(pool)
    .await?;
    Ok(PurchaseOrderDto {
        id: row.id.to_string(),
        local_id: row.local_id,
        po_no: row.po_no,
        store_id: row.store_id.to_string(),
        store_name: row.store_name,
        supplier_id: row.supplier_id.to_string(),
        supplier_name: row.supplier_name,
        status: row.status,
        expected_date: row.expected_date,
        currency: row.currency,
        total_amount: row.total_amount,
        lines: row.lines,
        notes: row.notes,
        created_at: row.created_at.to_rfc3339(),
        updated_at: row.updated_at.to_rfc3339(),
    })
}

pub(crate) async fn fetch_relationship_dto(
    pool: &sqlx::PgPool,
    rel_id: Uuid,
) -> AppResult<RelationshipDto> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        supplier_id: Uuid,
        supplier_name: String,
        supplier_email: String,
        store_id: Uuid,
        store_name: String,
        status: String,
        commercial_terms: serde_json::Value,
        associated_at: chrono::DateTime<chrono::Utc>,
    }
    let row: Row = sqlx::query_as(
        "SELECT r.id, r.supplier_id, sup.company_name AS supplier_name, sup.email AS supplier_email, \
                r.store_id, s.name AS store_name, r.status, r.commercial_terms, r.associated_at \
         FROM supplier_store_relationships r \
         JOIN supplier_accounts sup ON sup.id = r.supplier_id \
         JOIN stores s ON s.id = r.store_id \
         WHERE r.id = $1",
    )
    .bind(rel_id)
    .fetch_one(pool)
    .await?;
    Ok(RelationshipDto {
        id: row.id.to_string(),
        supplier_id: row.supplier_id.to_string(),
        supplier_name: row.supplier_name,
        supplier_email: row.supplier_email,
        store_id: row.store_id.to_string(),
        store_name: row.store_name,
        status: row.status,
        commercial_terms: row.commercial_terms,
        associated_at: row.associated_at.to_rfc3339(),
    })
}

/// Bundle JSON générique (historique, propositions, messages, documents).
/// Décodage tolérant : NULL → null, types Postgres mappés manuellement.
pub(crate) async fn bundle_json(
    pool: &sqlx::PgPool,
    sql: &str,
    order_id: Uuid,
) -> AppResult<serde_json::Value> {
    use sqlx::{Column, Row};
    let rows = sqlx::query(sql).bind(order_id).fetch_all(pool).await?;
    let mut arr = Vec::with_capacity(rows.len());
    for r in &rows {
        let mut obj = serde_json::Map::new();
        for (i, col) in r.columns().iter().enumerate() {
            let v: serde_json::Value = match sqlx::TypeInfo::name(col.type_info()) {
                "BOOL" => r
                    .try_get::<Option<bool>, _>(i)
                    .map(|b| serde_json::Value::Bool(b.unwrap_or(false)))
                    .unwrap_or(serde_json::Value::Null),
                "INT2" | "INT4" | "INT8" => r
                    .try_get::<Option<i64>, _>(i)
                    .map(|n| serde_json::Value::from(n.unwrap_or(0)))
                    .unwrap_or(serde_json::Value::Null),
                "FLOAT4" | "FLOAT8" | "NUMERIC" => r
                    .try_get::<Option<f64>, _>(i)
                    .map(|f| serde_json::Value::from(f.unwrap_or(0.0)))
                    .unwrap_or(serde_json::Value::Null),
                "JSON" | "JSONB" => r
                    .try_get::<Option<serde_json::Value>, _>(i)
                    .unwrap_or(None)
                    .unwrap_or(serde_json::Value::Null),
                _ => r
                    .try_get::<Option<String>, _>(i)
                    .unwrap_or(None)
                    .map(serde_json::Value::String)
                    .unwrap_or(serde_json::Value::Null),
            };
            obj.insert(col.name().to_string(), v);
        }
        arr.push(serde_json::Value::Object(obj));
    }
    Ok(serde_json::Value::Array(arr))
}

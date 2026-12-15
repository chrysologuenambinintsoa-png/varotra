//! Endpoints `/v1/stores/{id}/registers` — gestion multi-caisses (Phase 5, §E).
//!
//! Le serveur tient le registre d'affectation : chaque caisse locale (identifiée
//! par son UUID local) peut être liée à un appareil enrôlé et à un caissier.
//! La limite `max_registers` du forfait est appliquée côté serveur à la création.
//! Les ventes restent exécutées localement ; la consolidation lit les événements
//! append-only déjà répliqués via `/v1/sync/push` (jamais d'écriture directe).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

#[derive(Debug, Deserialize, IntoParams)]
pub struct StorePath {
    pub id: Uuid,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRegisterRequest {
    /// UUID local de la caisse (cash_registers.id côté client).
    pub local_id: String,
    pub name: String,
    #[serde(default)]
    pub location: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RegisterDto {
    pub id: String,
    pub local_id: String,
    pub name: String,
    pub location: Option<String>,
    pub is_active: bool,
    /// Affectation active : appareil + caissier (null si non affectée).
    pub bound_device_id: Option<String>,
    pub bound_device_name: Option<String>,
    pub bound_user_id: Option<String>,
    pub bound_user_name: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BindRegisterRequest {
    pub device_id: Uuid,
    /// Caissier affecté (membre actif du magasin).
    pub user_id: Uuid,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BindRegisterResponse {
    pub register_id: String,
    pub device_id: String,
    pub user_id: String,
    pub status: String,
}

fn valid_local_id(raw: &str) -> AppResult<Uuid> {
    Uuid::parse_str(raw.trim()).map_err(|_| {
        AppError::BadRequest("local_id doit être l'UUID local de la caisse".to_string())
    })
}

/// Création (ou réactivation) d'une caisse — permission `employees.manage`.
/// Limite `max_registers` du forfait appliquée côté serveur (§B).
#[utoipa::path(post, path = "/v1/stores/{id}/registers", tag = "caisses",
    security(("bearerAuth" = [])),
    request_body = CreateRegisterRequest,
    params(StorePath),
    responses(
        (status = 201, description = "Caisse créée (ou réactivée)", body = RegisterDto),
        (status = 400, description = "local_id invalide"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé"),
        (status = 409, description = "Limite de caisses du forfait atteinte")
    ))]
pub async fn create_register(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<CreateRegisterRequest>,
) -> AppResult<(StatusCode, Json<RegisterDto>)> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.manage").await?;
    let local_id = valid_local_id(&req.local_id)?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::BadRequest("nom de caisse requis".to_string()));
    }

    let mut tx = state.pool.begin().await?;
    // Réactivation si la caisse locale est déjà connue (upsert sémantique).
    let existing: Option<(Uuid, bool)> = sqlx::query_as(
        "SELECT id, is_active FROM store_registers WHERE store_id = $1 AND local_id = $2",
    )
    .bind(store_id)
    .bind(local_id.to_string())
    .fetch_optional(&mut *tx)
    .await?;

    let register_id = if let Some((id, is_active)) = existing {
        if !is_active {
            sqlx::query("UPDATE store_registers SET is_active = TRUE, name = $1, location = $2, updated_at = now() WHERE id = $3")
                .bind(name)
                .bind(&req.location)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        id
    } else {
        // Nouvelle caisse : vérifie la limite du forfait (caisses actives).
        let license =
            crate::routes::license_guard::ensure_store_operational(&mut tx, store_id).await?;
        let active_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM store_registers WHERE store_id = $1 AND is_active",
        )
        .bind(store_id)
        .fetch_one(&mut *tx)
        .await?;
        if let Some(max) = license.max_registers {
            if active_count >= max as i64 {
                return Err(AppError::Conflict(format!(
                    "limite de caisses du forfait atteinte ({max})"
                )));
            }
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO store_registers (id, store_id, local_id, name, location) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(id)
        .bind(store_id)
        .bind(local_id.to_string())
        .bind(name)
        .bind(&req.location)
        .execute(&mut *tx)
        .await?;
        id
    };
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "register.created",
        Some("register"),
        Some(&register_id.to_string()),
        serde_json::json!({ "local_id": local_id.to_string(), "name": name }),
    )
    .await;

    let row = fetch_register_dto(&state.pool, store_id, register_id).await?;
    Ok((StatusCode::CREATED, Json(row)))
}

/// Liste des caisses du magasin avec leur affectation active — tout membre actif
/// (l'écran de sélection de caisse à l'ouverture de session, §15.1 point 3).
#[utoipa::path(get, path = "/v1/stores/{id}/registers", tag = "caisses",
    security(("bearerAuth" = [])),
    params(StorePath),
    responses(
        (status = 200, description = "Caisses du magasin", body = [RegisterDto]),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_registers(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<RegisterDto>>> {
    rbac::require_active_member(&state.pool, &auth.user_id, store_id).await?;
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id FROM store_registers WHERE store_id = $1 ORDER BY created_at LIMIT 200",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(fetch_register_dto(&state.pool, store_id, r.id).await?);
    }
    Ok(Json(out))
}

/// Affectation d'une caisse : appareil enrôlé + caissier (permission
/// `employees.manage`). L'ancien binding actif est révoqué (traçé) avant le
/// nouveau ; l'appareil et le caissier sont vérifiés.
#[utoipa::path(post, path = "/v1/stores/{id}/registers/{register_id}/bind", tag = "caisses",
    security(("bearerAuth" = [])),
    request_body = BindRegisterRequest,
    params(StorePath, ("register_id" = Uuid, Path, description = "Identifiant serveur de la caisse")),
    responses(
        (status = 201, description = "Caisse affectée", body = BindRegisterResponse),
        (status = 400, description = "Appareil ou caissier invalide"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Caisse introuvable ou accès refusé")
    ))]
pub async fn bind_register(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, register_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<BindRegisterRequest>,
) -> AppResult<(StatusCode, Json<BindRegisterResponse>)> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.manage").await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();

    let mut tx = state.pool.begin().await?;
    let register_ok: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM store_registers WHERE id = $1 AND store_id = $2 AND is_active",
    )
    .bind(register_id)
    .bind(store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if register_ok.is_none() {
        return Err(AppError::NotFound(
            "caisse introuvable dans ce magasin".to_string(),
        ));
    }
    // Appareil : enrôlé, actif, même magasin.
    let device_ok: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM devices WHERE id = $1 AND store_id = $2 AND status = 'active'",
    )
    .bind(req.device_id)
    .bind(store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if device_ok.is_none() {
        return Err(AppError::BadRequest(
            "appareil inconnu, révoqué ou hors magasin".to_string(),
        ));
    }
    // Caissier : membre actif du magasin.
    let user_ok: Option<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM user_store_memberships WHERE user_id = $1 AND store_id = $2 AND status = 'active'",
    )
    .bind(req.user_id)
    .bind(store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if user_ok.is_none() {
        return Err(AppError::BadRequest(
            "caissier non membre actif du magasin".to_string(),
        ));
    }

    // Révocation du binding actif précédent (traçabilité complète du circuit).
    sqlx::query(
        "UPDATE register_bindings SET status = 'revoked', revoked_at = now(), revoked_by = $1 \
         WHERE register_id = $2 AND status = 'active'",
    )
    .bind(actor)
    .bind(register_id)
    .execute(&mut *tx)
    .await?;
    let binding_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO register_bindings (id, store_id, register_id, device_id, user_id) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(binding_id)
    .bind(store_id)
    .bind(register_id)
    .bind(req.device_id)
    .bind(req.user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        Some(req.device_id),
        "register.bound",
        Some("register_binding"),
        Some(&binding_id.to_string()),
        serde_json::json!({ "register_id": register_id, "device_id": req.device_id, "user_id": req.user_id }),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(BindRegisterResponse {
            register_id: register_id.to_string(),
            device_id: req.device_id.to_string(),
            user_id: req.user_id.to_string(),
            status: "active".to_string(),
        }),
    ))
}

/// Désaffectation d'une caisse (permission `employees.manage`).
#[utoipa::path(post, path = "/v1/stores/{id}/registers/{register_id}/unbind", tag = "caisses",
    security(("bearerAuth" = [])),
    params(StorePath, ("register_id" = Uuid, Path, description = "Identifiant serveur de la caisse")),
    responses(
        (status = 204, description = "Caisse désaffectée"),
        (status = 404, description = "Caisse sans affectation active ou introuvable")
    ))]
pub async fn unbind_register(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, register_id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.manage").await?;
    let updated = sqlx::query(
        "UPDATE register_bindings SET status = 'revoked', revoked_at = now(), revoked_by = $1 \
         WHERE register_id = $2 AND store_id = $3 AND status = 'active'",
    )
    .bind(Uuid::parse_str(&auth.user_id).ok())
    .bind(register_id)
    .bind(store_id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::NotFound(
            "aucune affectation active pour cette caisse".to_string(),
        ));
    }
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "register.unbound",
        Some("register"),
        Some(&register_id.to_string()),
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- Consolidation par caisse (§E « Historique et statistiques ») ----------

/// Contrat de payload attendu des événements de vente (documenté, tolérant) :
/// `{ "register_id": "<UUID local>", "total": <mineures>, "user_id": "…" }`.
/// Les clés absentes ou invalides sont ignorées (robustesse hors connexion).
#[derive(Debug, Serialize, ToSchema)]
pub struct RegisterSummaryDto {
    pub register_id: String,
    pub name: String,
    pub sales_count: i64,
    /// Chiffre d'affaires synchronisé (unités mineures).
    pub sales_total: i64,
    /// Encaissements (mouvements `sale`) et remboursements (`refund`), signés.
    pub cash_in: i64,
    pub cash_out: i64,
    pub sessions_opened: i64,
    pub sessions_closed: i64,
    /// Somme des écarts de clôture (mineures) — historisée, jamais masquée (§E).
    pub variance_total: i64,
    /// Dernière activité synchronisée pour cette caisse.
    pub last_activity: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct SummaryQuery {
    #[serde(default = "default_summary_days")]
    pub days: i64,
}

fn default_summary_days() -> i64 {
    30
}

/// Statistiques consolidées par caisse, agrégées depuis `sync_events`
/// (append-only) — permission `reports.view`.
#[utoipa::path(get, path = "/v1/stores/{id}/registers/summary", tag = "caisses",
    security(("bearerAuth" = [])),
    params(StorePath, SummaryQuery),
    responses(
        (status = 200, description = "Statistiques par caisse", body = [RegisterSummaryDto]),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn registers_summary(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    axum::extract::Query(q): axum::extract::Query<SummaryQuery>,
) -> AppResult<Json<Vec<RegisterSummaryDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "reports.view").await?;
    let days = q.days.clamp(1, 730);
    let since = (Utc::now() - chrono::Duration::days(days)).to_rfc3339();

    #[derive(sqlx::FromRow)]
    struct Reg {
        id: Uuid,
        local_id: String,
        name: String,
    }
    let registers: Vec<Reg> = sqlx::query_as(
        "SELECT id, local_id, name FROM store_registers WHERE store_id = $1 AND is_active ORDER BY created_at",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;

    let mut out = Vec::with_capacity(registers.len());
    for reg in &registers {
        #[derive(sqlx::FromRow)]
        struct Agg {
            sales_count: i64,
            sales_total: Option<i64>,
        }
        // Ventes : payload->>'total' numérique, join sur local_id de la caisse.
        let sales: Agg = sqlx::query_as(
            "SELECT count(*)::bigint AS sales_count, \
                    COALESCE(SUM((payload->>'total')::bigint) FILTER (WHERE payload ? 'total'), 0)::bigint AS sales_total \
             FROM sync_events \
             WHERE store_id = $1 AND entity_type = 'sale' AND occurred_at >= $2::timestamptz \
               AND payload->>'register_id' = $3",
        )
        .bind(store_id)
        .bind(&since)
        .bind(&reg.local_id)
        .fetch_one(&state.pool)
        .await?;

        #[derive(sqlx::FromRow)]
        struct CashAgg {
            cash_in: Option<i64>,
            cash_out: Option<i64>,
        }
        let cash: CashAgg = sqlx::query_as(
            "SELECT \
                COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('sale','revenue','customer_payment','in')), 0)::bigint AS cash_in, \
                COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('refund','expense','supplier_payment','out')), 0)::bigint AS cash_out \
             FROM sync_events \
             WHERE store_id = $1 AND entity_type = 'cash_movement' AND occurred_at >= $2::timestamptz \
               AND payload->>'register_id' = $3",
        )
        .bind(store_id)
        .bind(&since)
        .bind(&reg.local_id)
        .fetch_one(&state.pool)
        .await?;

        #[derive(sqlx::FromRow)]
        struct SessAgg {
            opened: i64,
            closed: i64,
            variance: Option<i64>,
        }
        let sessions: SessAgg = sqlx::query_as(
            "SELECT \
                count(*) FILTER (WHERE payload->>'status' = 'open')::bigint AS opened, \
                count(*) FILTER (WHERE payload->>'status' = 'closed')::bigint AS closed, \
                COALESCE(SUM((payload->>'variance')::bigint) FILTER (WHERE payload ? 'variance'), 0)::bigint AS variance \
             FROM sync_events \
             WHERE store_id = $1 AND entity_type = 'register_session' AND occurred_at >= $2::timestamptz \
               AND payload->>'register_id' = $3",
        )
        .bind(store_id)
        .bind(&since)
        .bind(&reg.local_id)
        .fetch_one(&state.pool)
        .await?;

        let last: Option<DateTime<Utc>> = sqlx::query_scalar(
            "SELECT max(occurred_at) FROM sync_events \
             WHERE store_id = $1 AND payload->>'register_id' = $2",
        )
        .bind(store_id)
        .bind(&reg.local_id)
        .fetch_one(&state.pool)
        .await?;

        out.push(RegisterSummaryDto {
            register_id: reg.id.to_string(),
            name: reg.name.clone(),
            sales_count: sales.sales_count,
            sales_total: sales.sales_total.unwrap_or(0),
            cash_in: cash.cash_in.unwrap_or(0),
            cash_out: cash.cash_out.unwrap_or(0),
            sessions_opened: sessions.opened,
            sessions_closed: sessions.closed,
            variance_total: sessions.variance.unwrap_or(0),
            last_activity: last.map(|d| d.to_rfc3339()),
        });
    }
    Ok(Json(out))
}

/// DTO complet d'une caisse avec son affectation active.
async fn fetch_register_dto(
    pool: &sqlx::PgPool,
    store_id: Uuid,
    register_id: Uuid,
) -> AppResult<RegisterDto> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        local_id: String,
        name: String,
        location: Option<String>,
        is_active: bool,
        created_at: DateTime<Utc>,
        device_id: Option<Uuid>,
        device_name: Option<String>,
        user_id: Option<Uuid>,
        user_name: Option<String>,
    }
    let row: Row = sqlx::query_as(
        "SELECT r.id, r.local_id, r.name, r.location, r.is_active, r.created_at, \
                d.id AS device_id, d.device_name, u.id AS user_id, u.full_name AS user_name \
         FROM store_registers r \
         LEFT JOIN register_bindings b ON b.register_id = r.id AND b.status = 'active' \
         LEFT JOIN devices d ON d.id = b.device_id \
         LEFT JOIN account_users u ON u.id = b.user_id \
         WHERE r.id = $1 AND r.store_id = $2",
    )
    .bind(register_id)
    .bind(store_id)
    .fetch_one(pool)
    .await?;
    Ok(RegisterDto {
        id: row.id.to_string(),
        local_id: row.local_id,
        name: row.name,
        location: row.location,
        is_active: row.is_active,
        bound_device_id: row.device_id.map(|d| d.to_string()),
        bound_device_name: row.device_name,
        bound_user_id: row.user_id.map(|u| u.to_string()),
        bound_user_name: row.user_name,
        created_at: row.created_at.to_rfc3339(),
    })
}

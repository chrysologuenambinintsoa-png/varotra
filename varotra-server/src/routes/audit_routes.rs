//! Endpoint `/v1/stores/{id}/audit` — consultation du journal d'audit du
//! magasin par ses administrateurs (permission `platform.audit.view`, §16.2).
//! Chaque opération sensible (invitations, appareils, membres, conflits sync)
//! y est tracée par le module `audit`.

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::AppResult;
use crate::rbac;
use crate::state::AppState;

#[derive(Debug, Deserialize, IntoParams)]
#[allow(dead_code)] // champ consommé par l'extractor axum::Path, jamais lu dans le handler
pub struct StorePath {
    pub id: Uuid,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct AuditQuery {
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_limit() -> i64 {
    200
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StoreAuditEntryDto {
    pub id: String,
    pub actor_id: Option<String>,
    pub device_id: Option<String>,
    pub action: String,
    pub entity_type: Option<String>,
    pub entity_id: Option<String>,
    pub detail: serde_json::Value,
    pub occurred_at: String,
}

/// Journal d'audit du magasin (permission `platform.audit.view`).
#[utoipa::path(get, path = "/v1/stores/{id}/audit", tag = "audit",
    security(("bearerAuth" = [])),
    params(StorePath, AuditQuery),
    responses(
        (status = 200, description = "Entrées d'audit du magasin", body = [StoreAuditEntryDto]),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn store_audit(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<AuditQuery>,
) -> AppResult<Json<Vec<StoreAuditEntryDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.audit.view").await?;
    let limit = q.limit.clamp(1, 500);
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        actor: Option<Uuid>,
        device_id: Option<Uuid>,
        action: String,
        entity_type: Option<String>,
        entity_id: Option<String>,
        detail: serde_json::Value,
        occurred_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, actor, device_id, action, entity_type, entity_id, detail, occurred_at \
         FROM audit_log WHERE store_id = $1 ORDER BY occurred_at DESC LIMIT $2",
    )
    .bind(store_id)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| StoreAuditEntryDto {
                id: r.id.to_string(),
                actor_id: r.actor.map(|a| a.to_string()),
                device_id: r.device_id.map(|d| d.to_string()),
                action: r.action,
                entity_type: r.entity_type,
                entity_id: r.entity_id,
                detail: r.detail,
                occurred_at: r.occurred_at.to_rfc3339(),
            })
            .collect(),
    ))
}

/// Conflits de synchronisation en attente de résolution pour le magasin
/// (§10.4 — inventaires concurrents, versions divergentes).
#[utoipa::path(get, path = "/v1/stores/{id}/sync/conflicts", tag = "synchronisation",
    security(("bearerAuth" = [])),
    params(StorePath),
    responses((status = 200, description = "Conflits en attente"),
              (status = 404, description = "Magasin introuvable ou accès refusé")))]
pub async fn store_sync_conflicts(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.sync.view").await?;
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        event_id: Option<Uuid>,
        entity_type: String,
        entity_id: String,
        local_payload: serde_json::Value,
        remote_payload: serde_json::Value,
        rule_applied: String,
        resolution: String,
        created_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, event_id, entity_type, entity_id, local_payload, remote_payload, rule_applied, resolution, created_at \
         FROM sync_conflicts WHERE store_id = $1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    let conflicts: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|r| {
            serde_json::json!({
                "id": r.id, "event_id": r.event_id,
                "entity_type": r.entity_type, "entity_id": r.entity_id,
                "local_payload": r.local_payload, "remote_payload": r.remote_payload,
                "rule_applied": r.rule_applied, "resolution": r.resolution,
                "created_at": r.created_at.to_rfc3339(),
            })
        })
        .collect();
    Ok(Json(
        serde_json::json!({ "conflicts": conflicts, "count": conflicts.len() }),
    ))
}

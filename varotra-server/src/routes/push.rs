//! Routes notifications push (Phase 13) — gestion des jetons et visibilité
//! de la boîte d'envoi. La livraison elle-même vit dans `crate::push`
//! (adapteur périodique, jamais dans le chemin d'une requête métier).

use axum::extract::{Path, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

#[derive(Debug, Deserialize, ToSchema)]
pub struct PushTokenInput {
    /// Jeton de l'appareil délivré par la plateforme de notification
    /// (FCM/UnifiedPush). Remplace tout jeton précédent de cet appareil.
    pub token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PushTokenResult {
    pub device_id: Uuid,
    pub registered: bool,
}

/// Enregistre le jeton push d'un appareil enrôlé du compte appelant.
#[utoipa::path(post, path = "/v1/devices/{id}/push-token", tag = "notifications",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'appareil enrôlé")),
    request_body = PushTokenInput,
    responses(
        (status = 200, description = "Jeton enregistré (remplace le précédent)", body = PushTokenResult),
        (status = 404, description = "Appareil introuvable ou non autorisé")
    ))]
pub async fn set_push_token(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(device_id): Path<Uuid>,
    Json(body): Json<PushTokenInput>,
) -> AppResult<Json<PushTokenResult>> {
    crate::push::set_push_token(&state.pool, &auth.user_id, device_id, &body.token).await?;
    Ok(Json(PushTokenResult {
        device_id,
        registered: true,
    }))
}

/// Révoque le jeton push d'un appareil du compte appelant.
#[utoipa::path(delete, path = "/v1/devices/{id}/push-token", tag = "notifications",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'appareil enrôlé")),
    responses(
        (status = 200, description = "Jeton révoqué", body = PushTokenResult),
        (status = 404, description = "Appareil introuvable ou non autorisé")
    ))]
pub async fn revoke_push_token(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(device_id): Path<Uuid>,
) -> AppResult<Json<PushTokenResult>> {
    crate::push::revoke_push_token(&state.pool, &auth.user_id, device_id).await?;
    Ok(Json(PushTokenResult {
        device_id,
        registered: false,
    }))
}

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct OutboxRowDto {
    pub id: Uuid,
    pub device_id: Uuid,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub payload: serde_json::Value,
    pub status: String,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub created_at: Option<String>,
    pub sent_at: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct OutboxQuery {
    /// `pending` | `sent` | `failed` (tous si absent).
    pub status: Option<String>,
    pub limit: Option<i64>,
}

/// Boîte d'envoi push d'un magasin — permission plateforme `platform.sync.view`
/// (owner/admin) : l'exploitant voit ce qui a été notifié et pourquoi.
#[utoipa::path(get, path = "/v1/stores/{id}/push/outbox", tag = "notifications",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), OutboxQuery),
    responses(
        (status = 200, description = "Notifications les plus récentes d'abord", body = [OutboxRowDto]),
        (status = 403, description = "Permission requise")
    ))]
pub async fn store_outbox(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<OutboxQuery>,
) -> AppResult<Json<Vec<OutboxRowDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.sync.view").await?;
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let status_filter = q.status.as_deref().unwrap_or("").to_string();
    let allowed = ["", "pending", "sent", "failed"].contains(&status_filter.as_str());
    if !allowed {
        return Err(AppError::BadRequest(format!(
            "statut inconnu « {status_filter} » (pending|sent|failed)"
        )));
    }
    let rows: Vec<OutboxRowDto> = sqlx::query_as(
        "SELECT o.id, o.device_id, o.kind, o.title, o.body, o.payload, o.status, o.attempts, \
                o.last_error, \
                to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at, \
                to_char(o.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS sent_at \
         FROM push_outbox o \
         WHERE o.store_id = $1 AND ($2 = '' OR o.status = $2) \
         ORDER BY o.created_at DESC LIMIT $3",
    )
    .bind(store_id)
    .bind(&status_filter)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

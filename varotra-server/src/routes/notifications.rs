use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::middleware::{AuthUser, DeviceTokenAuth};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDto {
    pub id: Uuid,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub payload: serde_json::Value,
    pub created_at: String,
    pub read_at: Option<String>,
}

async fn list_for_user(pool: &PgPool, user_id: Uuid) -> AppResult<Vec<NotificationDto>> {
    Ok(sqlx::query_as(
        "SELECT id, kind, title, body, payload, \
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at, \
         to_char(read_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS read_at \
         FROM portal_notifications WHERE user_id = $1 \
         ORDER BY created_at DESC LIMIT 100",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?)
}

async fn mark_read(pool: &PgPool, user_id: Uuid, notification_id: Option<Uuid>) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    let result = if let Some(id) = notification_id {
        sqlx::query(
            "UPDATE portal_notifications SET read_at = COALESCE(read_at, now()) \
             WHERE id = $1 AND user_id = $2",
        )
        .bind(id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?
    } else {
        sqlx::query(
            "UPDATE portal_notifications SET read_at = now() \
             WHERE user_id = $1 AND read_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?
    };
    if notification_id.is_some() && result.rows_affected() == 0 {
        return Err(AppError::NotFound("notification introuvable".to_string()));
    }
    sqlx::query(
        "UPDATE portal_push_outbox o SET status = 'failed', attempts = attempts + 1, \
         last_error = 'notification déjà lue' \
         FROM portal_notifications n \
         WHERE n.id = o.notification_id AND n.user_id = $1 AND o.status = 'pending' \
           AND ($2::uuid IS NULL OR n.id = $2)",
    )
    .bind(user_id)
    .bind(notification_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn portal_list(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<NotificationDto>>> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    Ok(Json(list_for_user(&state.pool, user_id).await?))
}

pub async fn portal_mark_read(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(notification_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    mark_read(&state.pool, user_id, Some(notification_id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn portal_mark_all_read(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<StatusCode> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    mark_read(&state.pool, user_id, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn device_list(
    State(state): State<AppState>,
    auth: DeviceTokenAuth,
) -> AppResult<Json<Vec<NotificationDto>>> {
    Ok(Json(list_for_user(&state.pool, auth.user_id).await?))
}

pub async fn device_mark_read(
    State(state): State<AppState>,
    auth: DeviceTokenAuth,
    Path(notification_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    mark_read(&state.pool, auth.user_id, Some(notification_id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn device_mark_all_read(
    State(state): State<AppState>,
    auth: DeviceTokenAuth,
) -> AppResult<StatusCode> {
    mark_read(&state.pool, auth.user_id, None).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
pub struct PushTokenRequest {
    token: String,
}

pub async fn register_portal_push_token(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PushTokenRequest>,
) -> AppResult<StatusCode> {
    let token = req.token.trim();
    if token.is_empty() || token.len() > 4096 {
        return Err(AppError::BadRequest("jeton push invalide".to_string()));
    }
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let result = sqlx::query(
        "INSERT INTO portal_push_subscriptions (user_id, token) VALUES ($1, $2) \
         ON CONFLICT (token) DO UPDATE SET updated_at = now() \
         WHERE portal_push_subscriptions.user_id = EXCLUDED.user_id",
    )
    .bind(user_id)
    .bind(token)
    .execute(&state.pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Conflict(
            "ce navigateur est déjà associé à un autre compte".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn revoke_portal_push_token(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PushTokenRequest>,
) -> AppResult<StatusCode> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    sqlx::query("DELETE FROM portal_push_subscriptions WHERE user_id = $1 AND token = $2")
        .bind(user_id)
        .bind(req.token.trim())
        .execute(&state.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

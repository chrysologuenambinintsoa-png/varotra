//! Extraction `AuthUser` : vérifie l'en-tête `Authorization: Bearer <jwt>` et
//! injecte l'identifiant du compte. Ne touche pas la base — la vérification
//! d'appartenance au magasin reste explicite dans les handlers concernés.

use axum::async_trait;
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::tokens;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: String,
}

#[derive(Debug, Clone)]
pub struct DeviceTokenAuth {
    pub device_id: Uuid,
    pub store_id: Uuid,
    pub user_id: Uuid,
}

pub fn hash_device_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

// axum 0.7 : trait à methode async via `#[async_trait]` (axum 0.8 supprimera ce besoin).
#[async_trait]
impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let header = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .ok_or_else(|| AppError::Unauthorized("en-tête Authorization manquant".to_string()))?
            .to_str()
            .map_err(|_| AppError::Unauthorized("en-tête Authorization illisible".to_string()))?;
        let token = header
            .strip_prefix("Bearer ")
            .ok_or_else(|| AppError::Unauthorized("schéma Bearer attendu".to_string()))?;
        let claims = tokens::verify_access_token(&state.config.jwt_secret, token)?;
        let user_id = Uuid::parse_str(&claims.sub)
            .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
        let active: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM account_users WHERE id = $1 AND is_active)",
        )
        .bind(user_id)
        .fetch_one(&state.pool)
        .await?;
        if !active {
            return Err(AppError::Unauthorized("compte désactivé".to_string()));
        }
        Ok(AuthUser {
            user_id: claims.sub,
        })
    }
}

#[async_trait]
impl FromRequestParts<AppState> for DeviceTokenAuth {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let token = parts
            .headers
            .get("x-device-token")
            .ok_or_else(|| AppError::Unauthorized("en-tête x-device-token manquant".to_string()))?
            .to_str()
            .map_err(|_| AppError::Unauthorized("jeton appareil illisible".to_string()))?
            .trim();
        if token.len() < 32 || token.len() > 256 {
            return Err(AppError::Unauthorized(
                "jeton appareil invalide".to_string(),
            ));
        }

        #[derive(sqlx::FromRow)]
        struct ActiveDevice {
            id: Uuid,
            store_id: Uuid,
            user_id: Uuid,
        }

        let row: Option<ActiveDevice> = sqlx::query_as(
            "UPDATE devices SET last_seen_at = CASE \
                WHEN last_seen_at IS NULL OR last_seen_at < now() - interval '30 seconds' THEN now() \
                ELSE last_seen_at END \
             WHERE device_token_hash = $1 AND status = 'active' \
               AND EXISTS (SELECT 1 FROM account_users u WHERE u.id = devices.user_id AND u.is_active) \
               AND EXISTS (SELECT 1 FROM stores s WHERE s.id = devices.store_id AND s.status = 'active') \
               AND EXISTS (SELECT 1 FROM store_licenses l \
                   WHERE l.store_id = devices.store_id AND l.status IN ('active', 'expired') \
                     AND l.id = (SELECT latest.id FROM store_licenses latest \
                       WHERE latest.store_id = devices.store_id \
                       ORDER BY latest.created_at DESC LIMIT 1) \
                     AND (l.expires_at IS NULL OR l.expires_at > now() OR l.grace_until > now())) \
             RETURNING id, store_id, user_id",
        )
        .bind(hash_device_token(token))
        .fetch_optional(&state.pool)
        .await?;
        let Some(device) = row else {
            return Err(AppError::Unauthorized(
                "appareil inconnu ou révoqué".to_string(),
            ));
        };
        Ok(Self {
            device_id: device.id,
            store_id: device.store_id,
            user_id: device.user_id,
        })
    }
}

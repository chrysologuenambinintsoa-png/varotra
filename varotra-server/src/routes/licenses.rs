//! Endpoints `/v1/licenses` — licences hybrides par magasin (doc §9).
//! Cycle de vie : `pending → active → (expired | suspended | terminated)`,
//! période de grâce (`grace_until`) jamais destructrice de données.
//! Les jetons Ed25519 sont vérifiés côté client ; ici : consultation,
//! activation et échange des codes préenregistrés côté magasin.

use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::require_store_role;
use crate::state::AppState;

#[derive(Debug, Deserialize, IntoParams)]
pub struct LicenseQuery {
    /// Identifiant du magasin.
    pub store_id: Uuid,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ActivateLicenseRequest {
    /// Identifiant du magasin dont la licence est activée.
    pub store_id: Uuid,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LicenseStatusDto {
    /// `pending` | `active` | `expired` | `suspended` | `terminated`.
    pub status: String,
    pub plan_code: Option<String>,
    pub issued_at: Option<String>,
    pub activated_at: Option<String>,
    pub expires_at: Option<String>,
    /// Fin de période de grâce (doc §9.2).
    pub grace_until: Option<String>,
    pub max_devices: Option<i32>,
    pub max_registers: Option<i32>,
    pub max_stores: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RedeemLicenseCodeRequest {
    pub activation_code: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RedeemLicenseCodeDto {
    pub token: String,
}

#[derive(Debug, sqlx::FromRow)]
struct LicenseRow {
    id: Uuid,
    status: String,
    plan_code: Option<String>,
    issued_at: Option<DateTime<Utc>>,
    activated_at: Option<DateTime<Utc>>,
    expires_at: Option<DateTime<Utc>>,
    grace_until: Option<DateTime<Utc>>,
    max_devices: Option<i32>,
    max_registers: Option<i32>,
    max_stores: i32,
}

pub fn normalize_activation_code(value: &str) -> Option<String> {
    let code = value.trim().replace('-', "").to_ascii_uppercase();
    (code.len() == 16
        && code
            .bytes()
            .all(|character| character.is_ascii_alphanumeric()))
    .then_some(code)
}

pub fn activation_code_hash(code: &str) -> String {
    hex::encode(Sha256::digest(code.as_bytes()))
}

fn iso(dt: Option<DateTime<Utc>>) -> Option<String> {
    dt.map(|d| d.to_rfc3339())
}

impl LicenseRow {
    fn into_dto(self) -> LicenseStatusDto {
        LicenseStatusDto {
            status: self.status,
            plan_code: self.plan_code,
            issued_at: iso(self.issued_at),
            activated_at: iso(self.activated_at),
            expires_at: iso(self.expires_at),
            grace_until: iso(self.grace_until),
            max_devices: self.max_devices,
            max_registers: self.max_registers,
            max_stores: Some(self.max_stores),
        }
    }
}

/// Échange une clé d'activation de 16 caractères contre son jeton signé.
#[utoipa::path(post, path = "/v1/licenses/redeem", tag = "licences",
    request_body = RedeemLicenseCodeRequest,
    responses(
        (status = 200, description = "Jeton signé à activer localement", body = RedeemLicenseCodeDto),
        (status = 400, description = "Format de code invalide"),
        (status = 404, description = "Code inconnu")
    ))]
pub async fn redeem_license_code(
    State(state): State<AppState>,
    Json(req): Json<RedeemLicenseCodeRequest>,
) -> AppResult<Json<RedeemLicenseCodeDto>> {
    let code = normalize_activation_code(&req.activation_code)
        .ok_or_else(|| AppError::BadRequest("format de code invalide".to_string()))?;
    let hash = activation_code_hash(&code);
    let token: Option<String> = sqlx::query_scalar(
        "UPDATE license_activation_codes \
         SET redemption_count = redemption_count + 1, last_redeemed_at = now() \
         WHERE code_hash = $1 \
         RETURNING token",
    )
    .bind(hash)
    .fetch_optional(&state.pool)
    .await?;
    token
        .map(|token| Json(RedeemLicenseCodeDto { token }))
        .ok_or_else(|| AppError::NotFound("code d'activation inconnu".to_string()))
}

/// État de la licence du magasin — tout membre actif peut consulter.
#[utoipa::path(get, path = "/v1/licenses/status", tag = "licences",
    security(("bearerAuth" = [])),
    params(LicenseQuery),
    responses(
        (status = 200, description = "État de la licence", body = LicenseStatusDto),
        (status = 404, description = "Aucune licence ou accès refusé")
    ))]
pub async fn license_status(
    State(state): State<AppState>,
    auth: AuthUser,
    axum::extract::Query(q): axum::extract::Query<LicenseQuery>,
) -> AppResult<Json<LicenseStatusDto>> {
    require_store_role(
        &state.pool,
        &auth.user_id,
        q.store_id,
        &[
            "owner",
            "admin",
            "manager",
            "stock_manager",
            "accountant",
            "cashier",
        ],
    )
    .await?;
    let row: Option<LicenseRow> = sqlx::query_as(
        "SELECT l.id, l.status, l.plan_code, l.issued_at, l.activated_at, l.expires_at, l.grace_until, \
                COALESCE(l.max_devices, p.max_devices) AS max_devices, p.max_registers, p.max_stores \
         FROM store_licenses l JOIN license_plans p ON p.code = l.plan_code \
         WHERE l.store_id = $1 ORDER BY l.created_at DESC LIMIT 1",
    )
    .bind(q.store_id)
    .fetch_optional(&state.pool)
    .await?;
    row.map(|r| Json(r.into_dto()))
        .ok_or_else(|| AppError::NotFound("aucune licence pour ce magasin".to_string()))
}

/// Activation d'une licence `pending` — réservée au propriétaire ou admin du magasin.
/// Calcule la période de grâce (`expires_at + VAROTRA_LICENSE_GRACE_DAYS`)
/// et journalise l'événement dans `license_history`.
#[utoipa::path(post, path = "/v1/licenses/activate", tag = "licences",
    security(("bearerAuth" = [])),
    request_body = ActivateLicenseRequest,
    responses(
        (status = 200, description = "Licence activée", body = LicenseStatusDto),
        (status = 403, description = "Rôle insuffisant"),
        (status = 404, description = "Aucune licence émise"),
        (status = 409, description = "Licence déjà traitée")
    ))]
pub async fn activate_license(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ActivateLicenseRequest>,
) -> AppResult<Json<LicenseStatusDto>> {
    require_store_role(
        &state.pool,
        &auth.user_id,
        req.store_id,
        &["owner", "admin"],
    )
    .await?;
    let mut tx = state.pool.begin().await?;
    let row: Option<LicenseRow> = sqlx::query_as(
        "SELECT l.id, l.status, l.plan_code, l.issued_at, l.activated_at, l.expires_at, l.grace_until, \
                COALESCE(l.max_devices, p.max_devices) AS max_devices, p.max_registers, p.max_stores \
         FROM store_licenses l JOIN license_plans p ON p.code = l.plan_code \
         WHERE l.store_id = $1 ORDER BY l.created_at DESC LIMIT 1 FOR UPDATE OF l",
    )
    .bind(req.store_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(license) = row else {
        return Err(AppError::NotFound(
            "aucune licence émise pour ce magasin".to_string(),
        ));
    };
    if license.status != "pending" {
        return Err(AppError::Conflict(format!(
            "licence déjà {}",
            license.status
        )));
    }
    let now = Utc::now();
    let grace_until = license
        .expires_at
        .map(|e| e + chrono::Duration::days(state.config.license_grace_days));
    sqlx::query(
        "UPDATE store_licenses SET status = 'active', activated_at = $1, grace_until = $2, updated_at = $1 WHERE id = $3",
    )
    .bind(now)
    .bind(grace_until)
    .bind(license.id)
    .execute(&mut *tx)
    .await?;
    let actor = Uuid::parse_str(&auth.user_id).ok();
    sqlx::query(
        "INSERT INTO license_history (id, store_license_id, event, detail, actor, occurred_at) \
         VALUES ($1, $2, 'activated', '{}'::jsonb, $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(license.id)
    .bind(actor)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(LicenseStatusDto {
        status: "active".to_string(),
        plan_code: license.plan_code,
        issued_at: iso(license.issued_at),
        activated_at: iso(Some(now)),
        expires_at: iso(license.expires_at),
        grace_until: iso(grace_until),
        max_devices: license.max_devices,
        max_registers: license.max_registers,
        max_stores: Some(license.max_stores),
    }))
}

#[cfg(test)]
mod tests {
    use super::{normalize_activation_code, LicenseRow};
    use chrono::Utc;
    use uuid::Uuid;

    #[test]
    fn license_status_exposes_the_commercial_plan_quotas() {
        let response = LicenseRow {
            id: Uuid::new_v4(),
            status: "active".to_string(),
            plan_code: Some("multi-2026".to_string()),
            issued_at: Some(Utc::now()),
            activated_at: Some(Utc::now()),
            expires_at: None,
            grace_until: None,
            max_devices: Some(5),
            max_registers: Some(2),
            max_stores: 6,
        }
        .into_dto();

        assert_eq!(response.max_devices, Some(5));
        assert_eq!(response.max_registers, Some(2));
        assert_eq!(response.max_stores, Some(6));
    }

    #[test]
    fn normalizes_grouped_activation_codes() {
        assert_eq!(
            normalize_activation_code("abcd-1234-EFGH-5678"),
            Some("ABCD1234EFGH5678".to_string())
        );
    }

    #[test]
    fn rejects_codes_that_are_not_sixteen_alphanumeric_characters() {
        assert_eq!(normalize_activation_code("ABCD-EFGH-IJKL-MNO"), None);
        assert_eq!(normalize_activation_code("ABCD-EFGH-IJKL-MN!P"), None);
    }
}

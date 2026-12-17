//! Endpoints `/v1/licenses` — licences hybrides par magasin (doc §9).
//! Cycle de vie : `pending → active → (expired | suspended | terminated)`,
//! période de grâce (`grace_until`) jamais destructrice de données.
//! Les jetons Ed25519 sont vérifiés côté client ; ici : consultation,
//! activation et échange des codes préenregistrés côté magasin.

use axum::extract::State;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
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

#[derive(Debug, Deserialize, ToSchema)]
pub struct ClaimLicenseRequest {
    pub store_id: Uuid,
    /// Full signed token or the JSON contents of a `.lic` file.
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

fn normalize_signed_token(value: &str) -> Option<String> {
    let value = value.trim();
    if value.starts_with('{') {
        let file: serde_json::Value = serde_json::from_str(value).ok()?;
        let payload = file.get("payloadB64")?.as_str()?.trim();
        let signature = file.get("signature")?.as_str()?.trim();
        if payload.is_empty() || signature.is_empty() {
            return None;
        }
        return Some(format!("{payload}.{signature}"));
    }
    let (payload, signature) = value.split_once('.')?;
    (!payload.trim().is_empty() && !signature.trim().is_empty())
        .then(|| format!("{}.{}", payload.trim(), signature.trim()))
}

fn cloud_license_expiry(
    payload: &varotra_core::licensing::LicensePayload,
) -> AppResult<Option<DateTime<Utc>>> {
    match (payload.license_type.as_str(), payload.expires_at.as_deref()) {
        ("perpetual", None) => Ok(None),
        ("term" | "demo", Some(value)) => {
            let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| {
                AppError::BadRequest("date d'expiration de licence invalide".to_string())
            })?;
            if date < Utc::now().date_naive() {
                return Err(AppError::Conflict("la licence cloud a expiré".to_string()));
            }
            date.and_hms_opt(23, 59, 59)
                .map(|at| Some(at.and_utc()))
                .ok_or_else(|| {
                    AppError::BadRequest("date d'expiration de licence invalide".to_string())
                })
        }
        ("perpetual", Some(value)) => {
            let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| {
                AppError::BadRequest("date d'expiration de licence invalide".to_string())
            })?;
            if date < Utc::now().date_naive() {
                return Err(AppError::Conflict("la licence cloud a expiré".to_string()));
            }
            date.and_hms_opt(23, 59, 59)
                .map(|at| Some(at.and_utc()))
                .ok_or_else(|| {
                    AppError::BadRequest("date d'expiration de licence invalide".to_string())
                })
        }
        _ => Err(AppError::BadRequest(
            "type ou échéance de licence invalide".to_string(),
        )),
    }
}

/// Rattache au magasin les droits cloud d'un jeton signé. Les anciens jetons
/// locaux, sans forfait cloud explicite, ne peuvent pas créer d'abonnement.
#[utoipa::path(post, path = "/v1/licenses/claim", tag = "licences",
    security(("bearerAuth" = [])),
    request_body = ClaimLicenseRequest,
    responses(
        (status = 200, description = "Licence cloud rattachée", body = LicenseStatusDto),
        (status = 400, description = "Jeton invalide ou sans forfait cloud"),
        (status = 403, description = "Seul le propriétaire peut rattacher une licence"),
        (status = 409, description = "Licence déjà utilisée ou quota atteint")
    ))]
pub async fn claim_license(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ClaimLicenseRequest>,
) -> AppResult<Json<LicenseStatusDto>> {
    let role =
        crate::routes::require_store_role(&state.pool, &auth.user_id, req.store_id, &["owner"])
            .await?;
    if role != "owner" {
        return Err(AppError::Forbidden(
            "seul le propriétaire peut rattacher une licence".to_string(),
        ));
    }

    let token = normalize_signed_token(&req.token)
        .ok_or_else(|| AppError::BadRequest("format de jeton signé invalide".to_string()))?;
    let payload = varotra_core::licensing::verify_issued_token(&token)
        .map_err(|_| AppError::BadRequest("signature de licence invalide".to_string()))?;
    let plan_code = payload
        .cloud_plan
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::BadRequest(
            "ce jeton active uniquement la licence locale; fournissez un jeton de forfait cloud".to_string(),
        ))?;
    if payload
        .install_id
        .as_deref()
        .is_some_and(|id| !id.is_empty())
    {
        return Err(AppError::BadRequest(
            "un jeton lié à un appareil ne peut pas activer un forfait cloud".to_string(),
        ));
    }
    if payload.license_type != "perpetual"
        && payload.license_type != "term"
        && payload.license_type != "demo"
    {
        return Err(AppError::BadRequest("type de licence invalide".to_string()));
    }
    let expires_at = cloud_license_expiry(&payload)?;
    let owner_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let fingerprint = varotra_core::licensing::token_fingerprint(&token)
        .map_err(|_| AppError::BadRequest("empreinte de licence invalide".to_string()))?;
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    let owner_exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM account_users WHERE id = $1 FOR UPDATE")
            .bind(owner_id)
            .fetch_optional(&mut *tx)
            .await?;
    if owner_exists.is_none() {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    }

    let store_owner: Option<Uuid> = sqlx::query_scalar(
        "SELECT owner_account_id FROM stores WHERE id = $1 AND status = 'active'",
    )
    .bind(req.store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if store_owner != Some(owner_id) {
        return Err(AppError::Forbidden(
            "seul le propriétaire du magasin peut rattacher une licence".to_string(),
        ));
    }

    #[derive(sqlx::FromRow)]
    struct Plan {
        max_stores: i32,
        max_devices: Option<i32>,
        max_registers: Option<i32>,
    }
    let plan: Option<Plan> =
        sqlx::query_as("SELECT max_stores, max_devices, max_registers FROM license_plans WHERE code = $1 AND is_active")
            .bind(plan_code)
            .fetch_optional(&mut *tx)
            .await?;
    let plan =
        plan.ok_or_else(|| AppError::BadRequest("forfait cloud inconnu ou désactivé".to_string()))?;

    let entitlement: Option<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT owner_account_id, entitlement_id FROM cloud_license_claims WHERE license_fingerprint = $1 FOR UPDATE",
    )
    .bind(&fingerprint)
    .fetch_optional(&mut *tx)
    .await?;
    let entitlement_id = match entitlement {
        Some((claimed_by, entitlement_id)) if claimed_by == owner_id => entitlement_id,
        Some(_) => {
            return Err(AppError::Conflict(
                "ce jeton cloud est déjà rattaché à un autre compte".to_string(),
            ))
        }
        None => {
            let entitlement_id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO cloud_license_claims \
                 (license_fingerprint, owner_account_id, plan_code, entitlement_id, claimed_at) \
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(&fingerprint)
            .bind(owner_id)
            .bind(plan_code)
            .bind(entitlement_id)
            .bind(now)
            .execute(&mut *tx)
            .await?;
            entitlement_id
        }
    };

    let existing: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM store_licenses WHERE store_id = $1 AND account_entitlement_id = $2 \
         AND status IN ('active', 'expired') AND (expires_at IS NULL OR expires_at > now() OR grace_until > now()) \
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(req.store_id)
    .bind(entitlement_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(license_id) = existing {
        let row: LicenseRow = sqlx::query_as(
            "SELECT l.id, l.status, l.plan_code, l.issued_at, l.activated_at, l.expires_at, l.grace_until, \
                    COALESCE(l.max_devices, p.max_devices) AS max_devices, p.max_registers, p.max_stores \
             FROM store_licenses l JOIN license_plans p ON p.code = l.plan_code WHERE l.id = $1",
        )
        .bind(license_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(Json(row.into_dto()));
    }

    let other_active: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM store_licenses WHERE store_id = $1 AND status = 'active' \
         AND (expires_at IS NULL OR expires_at > now() OR grace_until > now()) LIMIT 1",
    )
    .bind(req.store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if other_active.is_some() {
        return Err(AppError::Conflict(
            "ce magasin possède déjà une autre licence active".to_string(),
        ));
    }

    let licensed_stores: i64 = sqlx::query_scalar(
        "SELECT count(DISTINCT store_id) FROM store_licenses \
         WHERE account_entitlement_id = $1 AND status IN ('active', 'expired') \
           AND (expires_at IS NULL OR expires_at > now() OR grace_until > now())",
    )
    .bind(entitlement_id)
    .fetch_one(&mut *tx)
    .await?;
    if licensed_stores >= i64::from(plan.max_stores) {
        return Err(AppError::Conflict(format!(
            "limite de magasins atteinte ({}) pour ce forfait",
            plan.max_stores
        )));
    }

    let license_id = Uuid::new_v4();
    let grace_until =
        expires_at.map(|expiry| expiry + chrono::Duration::days(state.config.license_grace_days));
    sqlx::query(
        "INSERT INTO store_licenses \
         (id, store_id, plan_code, status, issued_at, activated_at, expires_at, grace_until, max_devices, account_entitlement_id, payload) \
         VALUES ($1, $2, $3, 'active', $4, $4, $5, $6, $7, $8, $9)",
    )
    .bind(license_id)
    .bind(req.store_id)
    .bind(plan_code)
    .bind(now)
    .bind(expires_at)
    .bind(grace_until)
    .bind(plan.max_devices)
    .bind(entitlement_id)
    .bind(serde_json::to_value(&payload).map_err(|e| AppError::Internal(e.to_string()))?)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO license_history (id, store_license_id, event, detail, actor, occurred_at) \
         VALUES ($1, $2, 'issued', $3, $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(license_id)
    .bind(serde_json::json!({"plan": plan_code, "source": "signed_local_license"}))
    .bind(owner_id)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(LicenseStatusDto {
        status: "active".to_string(),
        plan_code: Some(plan_code.to_string()),
        issued_at: iso(Some(now)),
        activated_at: iso(Some(now)),
        expires_at: iso(expires_at),
        grace_until: iso(grace_until),
        max_devices: plan.max_devices,
        max_registers: plan.max_registers,
        max_stores: Some(plan.max_stores),
    }))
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
    use super::{
        cloud_license_expiry, normalize_activation_code, normalize_signed_token, LicenseRow,
    };
    use chrono::Utc;
    use uuid::Uuid;

    #[test]
    fn normalizes_signed_token_and_license_file_formats() {
        assert_eq!(
            normalize_signed_token(" payload.signature "),
            Some("payload.signature".to_string())
        );
        assert_eq!(
            normalize_signed_token(r#"{"payloadB64":"payload","signature":"signature"}"#),
            Some("payload.signature".to_string())
        );
        assert_eq!(normalize_signed_token("not-a-token"), None);
    }

    #[test]
    fn cloud_expiry_requires_valid_and_unexpired_dates() {
        let payload = |license_type: &str, expires_at: Option<&str>| {
            varotra_core::licensing::LicensePayload {
                product: "VAROTRA".into(),
                edition: "Standard".into(),
                license_type: license_type.into(),
                licensee: "Test".into(),
                install_id: None,
                issued_at: "2026-01-01".into(),
                expires_at: expires_at.map(str::to_string),
                features: vec![],
                cloud_plan: Some("standard-2026".into()),
            }
        };

        assert!(cloud_license_expiry(&payload("perpetual", None))
            .unwrap()
            .is_none());
        assert!(cloud_license_expiry(&payload("term", Some("2099-12-31")))
            .unwrap()
            .is_some());
        assert!(cloud_license_expiry(&payload("term", Some("2000-01-01"))).is_err());
        assert!(cloud_license_expiry(&payload("term", None)).is_err());
        assert!(cloud_license_expiry(&payload("perpetual", Some("bad-date"))).is_err());
    }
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

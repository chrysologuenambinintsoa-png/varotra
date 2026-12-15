//! Endpoints `/v1/admin` — console éditeur VAROTRA (doc §M/§17) : magasins,
//! émission / renouvellement / suspension / réactivation des licences,
//! consultation de l'audit central. Réservée aux comptes plateforme
//! (`is_platform_admin`), **chaque accès est journalisé** dans `audit_log`
//! (store_id NULL = événement plateforme ; accès aux données d'un magasin
//! = entrée dédiée, borné et traçable).

use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// Extracteur : compte authentifié **et** administrateur plateforme.
#[derive(Debug, Clone)]
pub struct PlatformAdmin {
    pub user_id: Uuid,
}

#[axum::async_trait]
impl FromRequestParts<AppState> for PlatformAdmin {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let auth = AuthUser::from_request_parts(parts, state).await?;
        let uid = Uuid::parse_str(&auth.user_id)
            .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
        let is_admin: Option<bool> = sqlx::query_scalar(
            "SELECT is_platform_admin FROM account_users WHERE id = $1 AND is_active",
        )
        .bind(uid)
        .fetch_optional(&state.pool)
        .await?
        .flatten();
        match is_admin {
            Some(true) => Ok(PlatformAdmin { user_id: uid }),
            Some(false) => Err(AppError::Forbidden(
                "console réservée à l'éditeur".to_string(),
            )),
            None => Err(AppError::Unauthorized(
                "compte invalide ou suspendu".to_string(),
            )),
        }
    }
}

// ---------- Magasins ----------

#[derive(Debug, Serialize, ToSchema)]
pub struct AdminStoreDto {
    pub id: String,
    pub store_code: String,
    pub name: String,
    pub owner_email: String,
    /// Statut de la dernière licence : `pending` | `active` | `expired` | `suspended` | `terminated` | aucune.
    pub license_status: Option<String>,
    pub plan_code: Option<String>,
    pub expires_at: Option<String>,
    /// Nombre d'appareils actifs.
    pub devices: i64,
    /// Nombre de membres actifs.
    pub members: i64,
    /// `active` | `suspended` | `terminated`.
    pub status: String,
    pub created_at: String,
}

/// Liste tous les magasins (vue éditeur : licences, appareils, membres).
#[utoipa::path(get, path = "/v1/admin/stores", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    responses((status = 200, description = "Magasins de la plateforme", body = [AdminStoreDto])))]
pub async fn list_stores(
    State(state): State<AppState>,
    admin: PlatformAdmin,
) -> AppResult<Json<Vec<AdminStoreDto>>> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        store_code: String,
        name: String,
        owner_email: String,
        license_status: Option<String>,
        plan_code: Option<String>,
        expires_at: Option<DateTime<Utc>>,
        devices: i64,
        members: i64,
        status: String,
        created_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT s.id, s.store_code, s.name, u.email AS owner_email, \
                l.status AS license_status, l.plan_code, l.expires_at, \
                (SELECT count(*) FROM devices d WHERE d.store_id = s.id AND d.status = 'active') AS devices, \
                (SELECT count(*) FROM user_store_memberships m WHERE m.store_id = s.id AND m.status = 'active') AS members, \
                s.status, s.created_at \
         FROM stores s \
         JOIN account_users u ON u.id = s.owner_account_id \
         LEFT JOIN LATERAL (SELECT status, plan_code, expires_at FROM store_licenses \
                            WHERE store_id = s.id ORDER BY created_at DESC LIMIT 1) l ON TRUE \
         ORDER BY s.created_at DESC LIMIT 1000",
    )
    .fetch_all(&state.pool)
    .await?;
    crate::audit::record(
        &state.pool,
        None,
        Some(admin.user_id),
        None,
        "admin.console.list_stores",
        None,
        None,
        serde_json::json!({ "count": rows.len() }),
    )
    .await;
    Ok(Json(
        rows.into_iter()
            .map(|r| AdminStoreDto {
                id: r.id.to_string(),
                store_code: r.store_code,
                name: r.name,
                owner_email: r.owner_email,
                license_status: r.license_status,
                plan_code: r.plan_code,
                expires_at: r.expires_at.map(|d| d.to_rfc3339()),
                devices: r.devices,
                members: r.members,
                status: r.status,
                created_at: r.created_at.to_rfc3339(),
            })
            .collect(),
    ))
}

// ---------- Licences (cycle de vie côté éditeur) ----------

#[derive(Debug, Deserialize, ToSchema)]
pub struct IssueLicenseRequest {
    pub store_id: Uuid,
    /// Code du forfait (`standard-2026`, `pro-2026`, …).
    pub plan_code: String,
    /// Omettre pour une licence à vie ; une date future conserve le mode durée limitée.
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
    /// Omettre pour autoriser tous les appareils du magasin.
    #[serde(default)]
    pub max_devices: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RenewLicenseRequest {
    /// Nouvelle expiration ISO-8601.
    pub expires_at: DateTime<Utc>,
    #[serde(default)]
    pub max_devices: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SuspendLicenseRequest {
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AdminLicenseDto {
    pub id: String,
    pub store_id: String,
    pub plan_code: String,
    pub status: String,
    pub issued_at: String,
    pub activated_at: Option<String>,
    pub expires_at: Option<String>,
    pub grace_until: Option<String>,
    pub max_devices: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RegisterLicenseActivationCodeRequest {
    pub activation_code: String,
    pub token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RegisterLicenseActivationCodeDto {
    pub id: String,
}

/// Enregistre un code court et son jeton signé correspondant.
#[utoipa::path(post, path = "/v1/admin/license-activation-codes", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    request_body = RegisterLicenseActivationCodeRequest,
    responses(
        (status = 201, description = "Code d'activation enregistré", body = RegisterLicenseActivationCodeDto),
        (status = 400, description = "Code ou jeton invalide"),
        (status = 403, description = "Console réservée à l'éditeur")
    ))]
pub async fn register_license_activation_code(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Json(req): Json<RegisterLicenseActivationCodeRequest>,
) -> AppResult<(StatusCode, Json<RegisterLicenseActivationCodeDto>)> {
    let code = crate::routes::licenses::normalize_activation_code(&req.activation_code)
        .ok_or_else(|| AppError::BadRequest("format de code invalide".to_string()))?;
    let token = req.token.trim();
    let Some((payload, signature)) = token.split_once('.') else {
        return Err(AppError::BadRequest("jeton signé invalide".to_string()));
    };
    if payload.is_empty() || signature.is_empty() || signature.contains('.') || token.len() > 16_384
    {
        return Err(AppError::BadRequest("jeton signé invalide".to_string()));
    }

    let id = Uuid::new_v4();
    let code_hash = crate::routes::licenses::activation_code_hash(&code);
    sqlx::query(
        "INSERT INTO license_activation_codes (id, code_hash, token, created_by) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(id)
    .bind(code_hash)
    .bind(token)
    .bind(admin.user_id)
    .execute(&state.pool)
    .await?;
    crate::audit::record(
        &state.pool,
        None,
        Some(admin.user_id),
        None,
        "admin.license.activation_code_registered",
        Some("license_activation_code"),
        Some(&id.to_string()),
        serde_json::json!({}),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(RegisterLicenseActivationCodeDto { id: id.to_string() }),
    ))
}

#[derive(Debug, sqlx::FromRow)]
struct LicenseFullRow {
    id: Uuid,
    store_id: Uuid,
    plan_code: String,
    status: String,
    issued_at: DateTime<Utc>,
    activated_at: Option<DateTime<Utc>>,
    expires_at: Option<DateTime<Utc>>,
    grace_until: Option<DateTime<Utc>>,
    max_devices: Option<i32>,
}

impl LicenseFullRow {
    fn into_dto(self) -> AdminLicenseDto {
        AdminLicenseDto {
            id: self.id.to_string(),
            store_id: self.store_id.to_string(),
            plan_code: self.plan_code,
            status: self.status,
            issued_at: self.issued_at.to_rfc3339(),
            activated_at: self.activated_at.map(|d| d.to_rfc3339()),
            expires_at: self.expires_at.map(|d| d.to_rfc3339()),
            grace_until: self.grace_until.map(|d| d.to_rfc3339()),
            max_devices: self.max_devices,
        }
    }
}

/// Émission d'une licence `pending` pour un magasin (l'activation côté magasin
/// reste faite par le propriétaire via `/v1/licenses/activate`).
#[utoipa::path(post, path = "/v1/admin/licenses", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    request_body = IssueLicenseRequest,
    responses(
        (status = 201, description = "Licence émise (pending)", body = AdminLicenseDto),
        (status = 400, description = "Forfait inconnu"),
        (status = 409, description = "Une licence non terminée existe déjà pour ce magasin"),
        (status = 403, description = "Console réservée à l'éditeur")
    ))]
pub async fn issue_license(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Json(req): Json<IssueLicenseRequest>,
) -> AppResult<(StatusCode, Json<AdminLicenseDto>)> {
    if req.max_devices.as_ref().is_some_and(|max| *max < 1) {
        return Err(AppError::BadRequest(
            "max_devices doit être ≥ 1".to_string(),
        ));
    }
    if req
        .expires_at
        .as_ref()
        .is_some_and(|expires_at| expires_at <= &Utc::now())
    {
        return Err(AppError::BadRequest(
            "l'expiration doit être future".to_string(),
        ));
    }
    if req.expires_at.is_none() && req.max_devices.is_some() {
        return Err(AppError::BadRequest(
            "une licence à vie ne peut pas limiter le nombre d'appareils".to_string(),
        ));
    }
    let plan: Option<(String, Option<i32>)> =
        sqlx::query_as("SELECT code, max_devices FROM license_plans WHERE code = $1 AND is_active")
            .bind(&req.plan_code)
            .fetch_optional(&state.pool)
            .await?;
    let Some((_, plan_device_limit)) = plan else {
        return Err(AppError::BadRequest(format!(
            "forfait inconnu : {}",
            req.plan_code
        )));
    };
    if req.plan_code != "lifetime" && req.expires_at.is_none() {
        return Err(AppError::BadRequest(
            "les forfaits commerciaux doivent avoir une échéance annuelle".to_string(),
        ));
    }
    if let (Some(requested), Some(limit)) = (req.max_devices, plan_device_limit) {
        if requested > limit {
            return Err(AppError::BadRequest(format!(
                "le forfait autorise au maximum {limit} appareils par magasin"
            )));
        }
    }
    let max_devices = req.max_devices.or_else(|| {
        if req.expires_at.is_some() {
            plan_device_limit
        } else {
            None
        }
    });
    let id = Uuid::new_v4();
    let mut tx = state.pool.begin().await?;
    let store_status: Option<String> =
        sqlx::query_scalar("SELECT status FROM stores WHERE id = $1 FOR UPDATE")
            .bind(req.store_id)
            .fetch_optional(&mut *tx)
            .await?;
    match store_status.as_deref() {
        None => return Err(AppError::NotFound("magasin introuvable".to_string())),
        Some("active") => {}
        Some(_) => {
            return Err(AppError::Conflict(
                "impossible d'émettre une licence pour un magasin inactif".to_string(),
            ))
        }
    }
    let existing: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM store_licenses WHERE store_id = $1 \
         AND status IN ('pending', 'active', 'suspended') \
         AND (expires_at IS NULL OR expires_at > now() OR grace_until > now()) LIMIT 1",
    )
    .bind(req.store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if existing.is_some() {
        return Err(AppError::Conflict(
            "ce magasin possède déjà une licence non terminée".to_string(),
        ));
    }
    let row: LicenseFullRow = sqlx::query_as(
        "INSERT INTO store_licenses \
         (id, store_id, plan_code, status, expires_at, max_devices, account_entitlement_id) \
         VALUES ($1, $2, $3, 'pending', $4, $5, CASE WHEN $3 = 'lifetime' THEN NULL ELSE $1 END) RETURNING \
         id, store_id, plan_code, status, issued_at, activated_at, expires_at, grace_until, max_devices",
    )
    .bind(id)
    .bind(req.store_id)
    .bind(&req.plan_code)
    .bind(req.expires_at.clone())
    .bind(max_devices)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO license_history (id, store_license_id, event, detail, actor) \
         VALUES ($1, $2, 'issued', $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(id)
    .bind(serde_json::json!({
        "plan": req.plan_code,
        "license_type": if req.expires_at.is_some() { "term" } else { "perpetual" },
        "expires_at": req.expires_at.as_ref().map(|d| d.to_rfc3339()),
        "max_devices": max_devices,
    }))
    .bind(admin.user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        None,
        Some(admin.user_id),
        None,
        "admin.license.issued",
        Some("license"),
        Some(&id.to_string()),
        serde_json::json!({ "store_id": req.store_id, "plan": req.plan_code }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(row.into_dto())))
}

#[derive(Debug, Deserialize, IntoParams)]
#[allow(dead_code)] // champ consommé par l'extractor axum::Path, jamais lu dans le handler
pub struct LicensePath {
    pub id: Uuid,
}

async fn load_license(state: &AppState, id: Uuid) -> AppResult<LicenseFullRow> {
    sqlx::query_as(
        "SELECT id, store_id, plan_code, status, issued_at, activated_at, expires_at, grace_until, max_devices \
         FROM store_licenses WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("licence introuvable".to_string()))
}

#[allow(clippy::too_many_arguments)] // mutation optionnelle de 4 champs + traçabilité
async fn transition_license(
    state: &AppState,
    admin: &PlatformAdmin,
    id: Uuid,
    event: &str,
    new_status: &str,
    new_expires_at: Option<DateTime<Utc>>,
    new_max_devices: Option<i32>,
    detail: serde_json::Value,
) -> AppResult<Json<AdminLicenseDto>> {
    let mut tx = state.pool.begin().await?;
    let current: Option<(String, Option<Uuid>)> = sqlx::query_as(
        "SELECT status, account_entitlement_id FROM store_licenses WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((old_status, entitlement_id)) = current else {
        return Err(AppError::NotFound("licence introuvable".to_string()));
    };
    let updated = sqlx::query(
        "UPDATE store_licenses SET \
           status = $1, \
           expires_at = COALESCE($2, expires_at), \
           max_devices = COALESCE($3, max_devices), \
           grace_until = CASE WHEN $1 = 'active' AND grace_until IS NULL AND expires_at < now() \
                         THEN now() + make_interval(days => $4::int) ELSE grace_until END, \
           updated_at = now() \
         WHERE id = $5 OR account_entitlement_id = COALESCE($6, $5)",
    )
    .bind(new_status)
    .bind(new_expires_at)
    .bind(new_max_devices)
    .bind(state.config.license_grace_days)
    .bind(id)
    .bind(entitlement_id)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::NotFound("licence introuvable".to_string()));
    }
    sqlx::query(
        "INSERT INTO license_history (id, store_license_id, event, detail, actor) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(id)
    .bind(event)
    .bind(detail.clone())
    .bind(admin.user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        None,
        Some(admin.user_id),
        None,
        &format!("admin.license.{event}"),
        Some("license"),
        Some(&id.to_string()),
        serde_json::json!({ "avant": old_status, "apres": new_status, "detail": detail }),
    )
    .await;

    let row = load_license(state, id).await?;
    Ok(Json(row.into_dto()))
}

/// Renouvellement réservé aux anciennes licences à durée limitée.
#[utoipa::path(post, path = "/v1/admin/licenses/{id}/renew", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    request_body = RenewLicenseRequest,
    params(LicensePath),
    responses((status = 200, description = "Licence renouvelée", body = AdminLicenseDto),
              (status = 409, description = "Une licence à vie ne peut pas être renouvelée"),
              (status = 404, description = "Licence introuvable")))]
pub async fn renew_license(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Path(id): Path<Uuid>,
    Json(req): Json<RenewLicenseRequest>,
) -> AppResult<Json<AdminLicenseDto>> {
    let license = load_license(&state, id).await?;
    if license.expires_at.is_none() {
        return Err(AppError::Conflict(
            "une licence à vie ne peut pas être renouvelée".to_string(),
        ));
    }
    if req.expires_at <= Utc::now() {
        return Err(AppError::BadRequest(
            "la nouvelle expiration doit être future".to_string(),
        ));
    }
    transition_license(
        &state,
        &admin,
        id,
        "renewed",
        "active",
        Some(req.expires_at),
        req.max_devices,
        serde_json::json!({ "expires_at": req.expires_at.to_rfc3339() }),
    )
    .await
}

/// Suspension (impayé, fraude, demande du propriétaire) — jamais destructrice.
#[utoipa::path(post, path = "/v1/admin/licenses/{id}/suspend", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    request_body = SuspendLicenseRequest,
    params(LicensePath),
    responses((status = 200, description = "Licence suspendue", body = AdminLicenseDto),
              (status = 404, description = "Licence introuvable")))]
pub async fn suspend_license(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Path(id): Path<Uuid>,
    Json(req): Json<SuspendLicenseRequest>,
) -> AppResult<Json<AdminLicenseDto>> {
    transition_license(
        &state,
        &admin,
        id,
        "suspended",
        "suspended",
        None,
        None,
        serde_json::json!({ "motif": req.reason.unwrap_or_default() }),
    )
    .await
}

/// Réactivation après suspension.
#[utoipa::path(post, path = "/v1/admin/licenses/{id}/reactivate", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    params(LicensePath),
    responses((status = 200, description = "Licence réactivée", body = AdminLicenseDto),
              (status = 404, description = "Licence introuvable")))]
pub async fn reactivate_license(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Path(id): Path<Uuid>,
) -> AppResult<Json<AdminLicenseDto>> {
    transition_license(
        &state,
        &admin,
        id,
        "reactivated",
        "active",
        None,
        None,
        serde_json::json!({}),
    )
    .await
}

// ---------- Audit central ----------

#[derive(Debug, Deserialize, IntoParams)]
pub struct AdminAuditQuery {
    /// Filtre par magasin (optionnel).
    pub store_id: Option<Uuid>,
    #[serde(default = "default_audit_limit")]
    pub limit: i64,
}

fn default_audit_limit() -> i64 {
    100
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuditEntryDto {
    pub id: String,
    pub store_id: Option<String>,
    pub actor_id: Option<String>,
    pub device_id: Option<String>,
    pub action: String,
    pub entity_type: Option<String>,
    pub entity_id: Option<String>,
    pub detail: serde_json::Value,
    pub occurred_at: String,
}

/// Consultation du journal d'audit central (accès éditeur journalisé).
#[utoipa::path(get, path = "/v1/admin/audit", tag = "console-éditeur",
    security(("bearerAuth" = [])),
    params(AdminAuditQuery),
    responses((status = 200, description = "Entrées d'audit", body = [AuditEntryDto])))]
pub async fn read_audit(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Query(q): Query<AdminAuditQuery>,
) -> AppResult<Json<Vec<AuditEntryDto>>> {
    let limit = q.limit.clamp(1, 500);
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        store_id: Option<Uuid>,
        actor: Option<Uuid>,
        device_id: Option<Uuid>,
        action: String,
        entity_type: Option<String>,
        entity_id: Option<String>,
        detail: serde_json::Value,
        occurred_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, store_id, actor, device_id, action, entity_type, entity_id, detail, occurred_at \
         FROM audit_log WHERE ($1::uuid IS NULL OR store_id = $1) \
         ORDER BY occurred_at DESC LIMIT $2",
    )
    .bind(q.store_id)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;
    crate::audit::record(
        &state.pool,
        q.store_id,
        Some(admin.user_id),
        None,
        "admin.console.read_audit",
        None,
        None,
        serde_json::json!({ "limit": limit }),
    )
    .await;
    Ok(Json(
        rows.into_iter()
            .map(|r| AuditEntryDto {
                id: r.id.to_string(),
                store_id: r.store_id.map(|s| s.to_string()),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issue_license_defaults_to_lifetime_and_unlimited_devices() {
        let request: IssueLicenseRequest = serde_json::from_value(serde_json::json!({
            "store_id": Uuid::new_v4(),
            "plan_code": "standard-2026"
        }))
        .expect("une licence perpétuelle peut être émise sans date d'expiration");

        assert!(request.expires_at.is_none());
        assert!(request.max_devices.is_none());
    }
}

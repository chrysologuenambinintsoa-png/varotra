//! Endpoints `/v1/devices` — enrôlement, listing et révocation des appareils
//! (doc §9.5). La révocation invalide immédiatement toutes les sessions
//! (refresh tokens) de l'appareil : déconnexion à distance effective, un
//! employé suspendu perd ses autorisations même si l'app reste installée.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use rand::{Rng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::middleware::{AuthUser, DeviceTokenAuth};
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

const PAIRING_CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PAIRING_CODE_TTL_MINUTES: i64 = 15;
const MAX_ACTIVE_PAIRING_CODES: i64 = 100;

#[derive(Debug, Deserialize, ToSchema)]
pub struct EnrollDeviceRequest {
    pub store_id: Uuid,
    /// `windows` | `android` | `web`.
    pub platform: String,
    pub device_name: String,
    /// Identifiant matériel fourni par le client (empreinte machine / ANDROID_ID).
    pub hardware_id: String,
    #[serde(default)]
    pub push_token: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeviceDto {
    pub id: String,
    pub user_id: String,
    pub store_id: String,
    pub platform: String,
    pub device_name: String,
    pub role_id: Option<String>,
    pub role_code: Option<String>,
    pub role_name: Option<String>,
    /// `active` | `revoked`.
    pub status: String,
    pub enrolled_at: String,
    pub last_seen_at: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct DeviceRow {
    id: Uuid,
    user_id: Uuid,
    store_id: Uuid,
    platform: String,
    device_name: String,
    status: String,
    enrolled_at: DateTime<Utc>,
    last_seen_at: Option<DateTime<Utc>>,
    role_id: Option<String>,
    role_code: Option<String>,
    role_name: Option<String>,
}

impl DeviceRow {
    fn into_dto(self) -> DeviceDto {
        DeviceDto {
            id: self.id.to_string(),
            user_id: self.user_id.to_string(),
            store_id: self.store_id.to_string(),
            platform: self.platform,
            device_name: self.device_name,
            role_id: self.role_id,
            role_code: self.role_code,
            role_name: self.role_name,
            status: self.status,
            enrolled_at: self.enrolled_at.to_rfc3339(),
            last_seen_at: self.last_seen_at.map(|d| d.to_rfc3339()),
        }
    }
}

fn valid_platform(p: &str) -> bool {
    matches!(p, "windows" | "android" | "web")
}

/// Enrôlement par le membre authentifié (chaque utilisateur enrôle son propre
/// appareil). Ré-enrôlement possible après révocation : le matériel repasse
/// `active` (index unique partiel sur les actifs). Limite `max_devices` du
/// forfait appliquée côté serveur.
#[utoipa::path(post, path = "/v1/devices/enroll", tag = "appareils",
    security(("bearerAuth" = [])),
    request_body = EnrollDeviceRequest,
    responses(
        (status = 201, description = "Appareil enrôlé (ou réactivé)", body = DeviceDto),
        (status = 400, description = "Plateforme invalide"),
        (status = 403, description = "Licence inactive ou membre suspendu"),
        (status = 404, description = "Magasin introuvable ou accès refusé"),
        (status = 409, description = "Limite d'appareils du forfait atteinte")
    ))]
pub async fn enroll_device(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<EnrollDeviceRequest>,
) -> AppResult<(StatusCode, Json<DeviceDto>)> {
    rbac::require_active_member(&state.pool, &auth.user_id, req.store_id).await?;
    if !valid_platform(&req.platform) {
        return Err(AppError::BadRequest(
            "plateforme attendue : windows, android ou web".to_string(),
        ));
    }
    let hardware = req.hardware_id.trim();
    if hardware.is_empty() {
        return Err(AppError::BadRequest("hardware_id requis".to_string()));
    }
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;

    let mut tx = state.pool.begin().await?;
    let license =
        crate::routes::license_guard::ensure_store_operational(&mut tx, req.store_id).await?;
    let owner_id: Uuid = sqlx::query_scalar(
        "SELECT s.owner_account_id FROM stores s \
         JOIN account_users u ON u.id = s.owner_account_id \
         WHERE s.id = $1 FOR UPDATE OF u",
    )
    .bind(req.store_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("magasin introuvable".to_string()))?;

    // Ré-enrôlement : matériel connu (même magasin) → réactivation.
    let existing: Option<(Uuid, String)> =
        sqlx::query_as("SELECT id, status FROM devices WHERE store_id = $1 AND hardware_id = $2")
            .bind(req.store_id)
            .bind(hardware)
            .fetch_optional(&mut *tx)
            .await?;

    if existing
        .as_ref()
        .map_or(true, |(_, status)| status != "active")
    {
        let active_count: i64 = sqlx::query_scalar(
            "SELECT count(DISTINCT d.id) FROM devices d \
             JOIN stores s ON s.id = d.store_id \
             JOIN store_licenses l ON l.store_id = s.id \
             WHERE s.owner_account_id = $1 AND d.status = 'active' \
               AND COALESCE(l.account_entitlement_id, l.id) = $2",
        )
        .bind(owner_id)
        .bind(license.account_entitlement_id)
        .fetch_one(&mut *tx)
        .await?;
        ensure_device_quota(active_count, license.max_devices)?;
    }

    let now = Utc::now();
    let device_id = if let Some((id, _)) = existing {
        sqlx::query(
            "UPDATE devices SET user_id = $1, platform = $2, device_name = $3, push_token = $4, \
             status = 'active', enrolled_at = $5, last_seen_at = $5 WHERE id = $6",
        )
        .bind(uid)
        .bind(&req.platform)
        .bind(req.device_name.trim())
        .bind(&req.push_token)
        .bind(now)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        id
    } else {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO devices (id, user_id, store_id, platform, device_name, hardware_id, push_token, status, enrolled_at, last_seen_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $8)",
        )
        .bind(id)
        .bind(uid)
        .bind(req.store_id)
        .bind(&req.platform)
        .bind(req.device_name.trim())
        .bind(hardware)
        .bind(&req.push_token)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        id
    };
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(req.store_id),
        Some(uid),
        Some(device_id),
        "device.enrolled",
        Some("device"),
        Some(&device_id.to_string()),
        serde_json::json!({ "platform": req.platform, "hardware_id": hardware }),
    )
    .await;

    let row: DeviceRow = sqlx::query_as(
        "SELECT d.id, d.user_id, d.store_id, d.platform, d.device_name, d.status, d.enrolled_at, d.last_seen_at, \
                r.local_role_id AS role_id, r.role_code, r.name AS role_name \
         FROM devices d LEFT JOIN store_device_roles r ON r.id = d.role_id WHERE d.id = $1",
    )
    .bind(device_id)
    .fetch_one(&state.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(row.into_dto())))
}

fn ensure_device_quota(active_count: i64, max_devices: Option<i32>) -> AppResult<()> {
    if let Some(max) = max_devices {
        if active_count >= i64::from(max) {
            return Err(AppError::Conflict(format!(
                "limite d'appareils du forfait atteinte ({max})"
            )));
        }
    }
    Ok(())
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[allow(dead_code)] // champ consommé par l'extractor axum::Path, jamais lu dans le handler
pub struct StorePath {
    pub id: Uuid,
}

/// Liste des appareils du magasin (permission `platform.devices.manage`).
#[utoipa::path(get, path = "/v1/stores/{id}/devices", tag = "appareils",
    security(("bearerAuth" = [])),
    params(StorePath),
    responses(
        (status = 200, description = "Appareils du magasin", body = [DeviceDto]),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_devices(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<DeviceDto>>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "platform.devices.manage",
    )
    .await?;
    let rows: Vec<DeviceRow> = sqlx::query_as(
        "SELECT d.id, d.user_id, d.store_id, d.platform, d.device_name, d.status, d.enrolled_at, d.last_seen_at, \
                r.local_role_id AS role_id, r.role_code, r.name AS role_name \
         FROM devices d LEFT JOIN store_device_roles r ON r.id = d.role_id \
         WHERE d.store_id = $1 ORDER BY d.enrolled_at DESC LIMIT 500",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(|r| r.into_dto()).collect()))
}

/// Révocation à distance : l'appareil passe `revoked` et toutes ses sessions
/// (refresh tokens) sont invalidées immédiatement (§9.5).
#[utoipa::path(post, path = "/v1/devices/{id}/revoke", tag = "appareils",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'appareil")),
    responses(
        (status = 204, description = "Appareil révoqué, sessions invalidées"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Appareil introuvable ou accès refusé")
    ))]
pub async fn revoke_device(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let row: Option<(Uuid, Uuid)> =
        sqlx::query_as("SELECT id, store_id FROM devices WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some((device_id, store_id)) = row else {
        return Err(AppError::NotFound("appareil introuvable".to_string()));
    };
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "platform.devices.manage",
    )
    .await?;

    let mut tx = state.pool.begin().await?;
    sqlx::query("UPDATE devices SET status = 'revoked' WHERE id = $1")
        .bind(device_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'révocation à distance' \
         WHERE device_id = $1 AND revoked_at IS NULL",
    )
    .bind(device_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        Some(device_id),
        "device.revoked",
        Some("device"),
        Some(&device_id.to_string()),
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// « Ping » de l'appareil : met à jour `last_seen_at` (monitoring §4).
#[utoipa::path(post, path = "/v1/devices/{id}/heartbeat", tag = "appareils",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'appareil")),
    responses((status = 204, description = "Présence enregistrée")))]
pub async fn device_heartbeat(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let updated = sqlx::query(
        "UPDATE devices SET last_seen_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active'",
    )
    .bind(id)
    .bind(uid)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::NotFound(
            "appareil introuvable, révoqué ou non propriétaire".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
pub struct DeviceRoleSnapshot {
    pub local_role_id: String,
    pub role_code: String,
    pub name: String,
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreatePairingCodeRequest {
    pub device_name: String,
    pub role: DeviceRoleSnapshot,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PairingCodeCreatedDto {
    pub id: String,
    /// Affiché une seule fois ; seule son empreinte est persistée.
    pub code: String,
    pub device_name: String,
    pub store_id: String,
    pub role: DeviceRoleSnapshot,
    pub expires_at: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct PairDeviceRequest {
    pub code: String,
    pub platform: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PairDeviceStoreDto {
    pub id: String,
    pub store_code: String,
    pub name: String,
    pub main_currency: String,
    pub timezone: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PairDeviceResponse {
    pub device_id: String,
    /// Secret de 256 bits renvoyé uniquement lors de l'appairage.
    pub device_token: String,
    pub device_name: String,
    pub platform: String,
    pub store: PairDeviceStoreDto,
    pub role: DeviceRoleSnapshot,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeviceProfileDto {
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub status: String,
    pub store: PairDeviceStoreDto,
    pub role: Option<DeviceRoleSnapshot>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateDeviceRequest {
    pub store_id: Uuid,
    pub device_name: String,
    pub role: DeviceRoleSnapshot,
}

fn normalize_pairing_code(value: &str) -> AppResult<String> {
    let normalized = value
        .chars()
        .filter(|character| *character != '-' && !character.is_whitespace())
        .map(|character| character.to_ascii_uppercase())
        .collect::<String>();
    if normalized.len() != 9
        || !normalized
            .bytes()
            .all(|character| PAIRING_CODE_ALPHABET.contains(&character))
    {
        return Err(AppError::BadRequest(
            "code d'appairage invalide".to_string(),
        ));
    }
    Ok(normalized)
}

fn generate_pairing_code() -> String {
    let mut random = rand::thread_rng();
    let characters = (0..9)
        .map(|_| PAIRING_CODE_ALPHABET[random.gen_range(0..PAIRING_CODE_ALPHABET.len())] as char)
        .collect::<String>();
    format_pairing_code(&characters)
}

fn hash_pairing_code(secret: &str, value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"varotra-device-pairing-v1:");
    hasher.update(secret.as_bytes());
    hasher.update(b":");
    hasher.update(value.as_bytes());
    hex::encode(hasher.finalize())
}

fn generate_device_token() -> String {
    let mut random = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut random);
    hex::encode(random)
}

fn normalize_role(role: DeviceRoleSnapshot) -> AppResult<DeviceRoleSnapshot> {
    let local_role_id = role.local_role_id.trim();
    let role_code = role.role_code.trim();
    let name = role.name.trim();
    if local_role_id.is_empty() || local_role_id.len() > 128 {
        return Err(AppError::BadRequest(
            "identifiant de rôle invalide".to_string(),
        ));
    }
    if role_code.is_empty() || role_code.len() > 64 || name.is_empty() || name.len() > 120 {
        return Err(AppError::BadRequest(
            "nom ou code de rôle invalide".to_string(),
        ));
    }
    if role.permissions.len() > 128 {
        return Err(AppError::BadRequest(
            "trop de permissions pour ce rôle".to_string(),
        ));
    }
    let mut permissions = std::collections::BTreeSet::new();
    for permission in role.permissions {
        let permission = permission.trim();
        if permission.is_empty() || permission.len() > 128 {
            return Err(AppError::BadRequest(
                "permission de rôle invalide".to_string(),
            ));
        }
        permissions.insert(permission.to_string());
    }
    Ok(DeviceRoleSnapshot {
        local_role_id: local_role_id.to_string(),
        role_code: role_code.to_string(),
        name: name.to_string(),
        permissions: permissions.into_iter().collect(),
    })
}

async fn upsert_device_role(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    role: &DeviceRoleSnapshot,
) -> AppResult<Uuid> {
    let id: Uuid =
        sqlx::query_scalar(
            "INSERT INTO store_device_roles \
         (id, store_id, local_role_id, role_code, name, permissions, created_at, updated_at) \
         VALUES ($1, $2, $3, $4, $5, $6, now(), now()) \
         ON CONFLICT (store_id, local_role_id) DO UPDATE \
         SET role_code = EXCLUDED.role_code, name = EXCLUDED.name, \
             permissions = EXCLUDED.permissions, updated_at = now() \
         RETURNING id",
        )
        .bind(Uuid::new_v4())
        .bind(store_id)
        .bind(&role.local_role_id)
        .bind(&role.role_code)
        .bind(&role.name)
        .bind(serde_json::to_value(&role.permissions).map_err(|error| {
            AppError::Internal(format!("permissions de rôle invalides : {error}"))
        })?)
        .fetch_one(&mut **tx)
        .await?;
    Ok(id)
}

fn format_pairing_code(code: &str) -> String {
    format!("{}-{}-{}", &code[0..3], &code[3..6], &code[6..9])
}

/// Crée un code à usage unique, valide 15 minutes.
#[utoipa::path(post, path = "/v1/stores/{id}/pairing-codes", tag = "appareils",
    security(("bearerAuth" = [])),
    params(StorePath),
    request_body = CreatePairingCodeRequest,
    responses(
        (status = 201, description = "Code d'appairage créé, affiché une seule fois", body = PairingCodeCreatedDto),
        (status = 400, description = "Nom ou rôle invalide"),
        (status = 403, description = "Permission requise ou licence inactive"),
        (status = 404, description = "Magasin introuvable")
    ))]
pub async fn create_pairing_code(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<CreatePairingCodeRequest>,
) -> AppResult<(StatusCode, Json<PairingCodeCreatedDto>)> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "platform.devices.manage",
    )
    .await?;
    let device_name = req.device_name.trim();
    if device_name.is_empty() || device_name.len() > 120 {
        return Err(AppError::BadRequest("nom d'appareil invalide".to_string()));
    }
    let role = normalize_role(req.role)?;
    let actor = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let mut tx = state.pool.begin().await?;
    crate::routes::license_guard::ensure_store_operational(&mut tx, store_id).await?;
    let role_id = upsert_device_role(&mut tx, store_id, &role).await?;

    sqlx::query(
        "DELETE FROM device_pairing_codes \
         WHERE store_id = $1 AND created_at < now() - interval '30 days'",
    )
    .bind(store_id)
    .execute(&mut *tx)
    .await?;
    let active_codes: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM device_pairing_codes \
         WHERE store_id = $1 AND used_at IS NULL AND expires_at > now()",
    )
    .bind(store_id)
    .fetch_one(&mut *tx)
    .await?;
    if active_codes >= MAX_ACTIVE_PAIRING_CODES {
        return Err(AppError::Conflict(
            "trop de codes d'appairage actifs".to_string(),
        ));
    }

    let mut generated = None;
    let expires_at = Utc::now() + Duration::minutes(PAIRING_CODE_TTL_MINUTES);
    for _ in 0..5 {
        let code = generate_pairing_code();
        let normalized = normalize_pairing_code(&code)?;
        let id: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO device_pairing_codes \
             (id, code_hash, device_name, store_id, role_id, expires_at, created_by) \
             VALUES ($1, $2, $3, $4, $5, $6, $7) \
             ON CONFLICT (code_hash) DO NOTHING RETURNING id",
        )
        .bind(Uuid::new_v4())
        .bind(hash_pairing_code(&state.config.jwt_secret, &normalized))
        .bind(device_name)
        .bind(store_id)
        .bind(role_id)
        .bind(expires_at)
        .bind(actor)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(id) = id {
            generated = Some((id, code));
            break;
        }
    }
    let Some((id, code)) = generated else {
        return Err(AppError::Internal(
            "impossible de générer un code unique".to_string(),
        ));
    };
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        Some(actor),
        None,
        "device.pairing_code.created",
        Some("pairing_code"),
        Some(&id.to_string()),
        serde_json::json!({ "device_name": device_name, "role_code": role.role_code }),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(PairingCodeCreatedDto {
            id: id.to_string(),
            code,
            device_name: device_name.to_string(),
            store_id: store_id.to_string(),
            role,
            expires_at: expires_at.to_rfc3339(),
        }),
    ))
}

/// Consomme un code une seule fois et renvoie le secret d'appareil une seule fois.
#[utoipa::path(post, path = "/v1/devices/pair", tag = "appareils",
    request_body = PairDeviceRequest,
    responses(
        (status = 201, description = "Terminal rattaché au magasin", body = PairDeviceResponse),
        (status = 400, description = "Code ou plateforme invalide"),
        (status = 404, description = "Code inconnu, expiré ou déjà utilisé"),
        (status = 409, description = "Quota appareils atteint")
    ))]
pub async fn pair_device(
    State(state): State<AppState>,
    Json(req): Json<PairDeviceRequest>,
) -> AppResult<(StatusCode, Json<PairDeviceResponse>)> {
    if !valid_platform(&req.platform) {
        return Err(AppError::BadRequest(
            "plateforme attendue : windows, android ou web".to_string(),
        ));
    }
    let code = normalize_pairing_code(&req.code)?;
    let code_hash = hash_pairing_code(&state.config.jwt_secret, &code);
    let device_token = generate_device_token();
    let device_token_hash = crate::auth::middleware::hash_device_token(&device_token);

    #[derive(sqlx::FromRow)]
    struct PairingRow {
        id: Uuid,
        store_id: Uuid,
        role_id: Uuid,
        device_name: String,
        created_by: Uuid,
        expires_at: DateTime<Utc>,
        used_at: Option<DateTime<Utc>>,
    }
    #[derive(sqlx::FromRow)]
    struct PairingDetails {
        store_code: String,
        store_name: String,
        main_currency: String,
        timezone: String,
        local_role_id: String,
        role_code: String,
        role_name: String,
        permissions: serde_json::Value,
    }

    let mut tx = state.pool.begin().await?;
    let pairing: Option<PairingRow> = sqlx::query_as(
        "SELECT id, store_id, role_id, device_name, created_by, expires_at, used_at \
         FROM device_pairing_codes WHERE code_hash = $1 FOR UPDATE",
    )
    .bind(&code_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(pairing) = pairing else {
        return Err(AppError::NotFound(
            "code d'appairage inconnu, expiré ou déjà utilisé".to_string(),
        ));
    };
    if pairing.used_at.is_some() || pairing.expires_at <= Utc::now() {
        return Err(AppError::NotFound(
            "code d'appairage inconnu, expiré ou déjà utilisé".to_string(),
        ));
    }
    rbac::require_permission(
        &state.pool,
        &pairing.created_by.to_string(),
        pairing.store_id,
        "platform.devices.manage",
    )
    .await?;
    let license =
        crate::routes::license_guard::ensure_store_operational(&mut tx, pairing.store_id).await?;
    let active_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM devices WHERE store_id = $1 AND status = 'active'",
    )
    .bind(pairing.store_id)
    .fetch_one(&mut *tx)
    .await?;
    if license
        .max_devices
        .is_some_and(|max| active_count >= i64::from(max))
    {
        return Err(AppError::Conflict(
            "limite d'appareils du forfait atteinte".to_string(),
        ));
    }

    let details: PairingDetails = sqlx::query_as(
        "SELECT s.store_code, s.name AS store_name, s.main_currency, s.timezone, \
                r.local_role_id, r.role_code, r.name AS role_name, r.permissions \
         FROM stores s JOIN store_device_roles r ON r.store_id = s.id \
         WHERE s.id = $1 AND r.id = $2 AND s.status = 'active'",
    )
    .bind(pairing.store_id)
    .bind(pairing.role_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("magasin ou rôle introuvable".to_string()))?;

    let device_id = Uuid::new_v4();
    let hardware_id = format!("pair:{device_id}");
    let now = Utc::now();
    sqlx::query(
        "INSERT INTO devices \
         (id, user_id, store_id, platform, device_name, hardware_id, status, enrolled_at, last_seen_at, role_id, device_token_hash) \
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $7, $8, $9)",
    )
    .bind(device_id)
    .bind(pairing.created_by)
    .bind(pairing.store_id)
    .bind(&req.platform)
    .bind(&pairing.device_name)
    .bind(hardware_id)
    .bind(now)
    .bind(pairing.role_id)
    .bind(&device_token_hash)
    .execute(&mut *tx)
    .await?;
    let consumed = sqlx::query(
        "UPDATE device_pairing_codes SET used_at = $1 \
         WHERE id = $2 AND used_at IS NULL AND expires_at > $1",
    )
    .bind(now)
    .bind(pairing.id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if consumed != 1 {
        return Err(AppError::NotFound(
            "code d'appairage inconnu, expiré ou déjà utilisé".to_string(),
        ));
    }
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(pairing.store_id),
        Some(pairing.created_by),
        Some(device_id),
        "device.paired",
        Some("device"),
        Some(&device_id.to_string()),
        serde_json::json!({ "platform": req.platform, "device_name": pairing.device_name }),
    )
    .await;

    let permissions = serde_json::from_value(details.permissions)
        .map_err(|error| AppError::Internal(format!("permissions de rôle invalides : {error}")))?;
    Ok((
        StatusCode::CREATED,
        Json(PairDeviceResponse {
            device_id: device_id.to_string(),
            device_token,
            device_name: pairing.device_name,
            platform: req.platform,
            store: PairDeviceStoreDto {
                id: pairing.store_id.to_string(),
                store_code: details.store_code,
                name: details.store_name,
                main_currency: details.main_currency,
                timezone: details.timezone,
            },
            role: DeviceRoleSnapshot {
                local_role_id: details.local_role_id,
                role_code: details.role_code,
                name: details.role_name,
                permissions,
            },
        }),
    ))
}

/// Profil courant du terminal : heartbeat et prise en compte d'une réaffectation.
#[utoipa::path(get, path = "/v1/devices/me", tag = "appareils",
    security(("deviceToken" = [])),
    responses(
        (status = 200, description = "Profil et rattachement courant du terminal", body = DeviceProfileDto),
        (status = 401, description = "Jeton appareil invalide ou révoqué")
    ))]
pub async fn device_profile(
    State(state): State<AppState>,
    device: DeviceTokenAuth,
) -> AppResult<Json<DeviceProfileDto>> {
    #[derive(sqlx::FromRow)]
    struct Row {
        device_name: String,
        platform: String,
        status: String,
        store_code: String,
        store_name: String,
        main_currency: String,
        timezone: String,
        local_role_id: Option<String>,
        role_code: Option<String>,
        role_name: Option<String>,
        permissions: Option<serde_json::Value>,
    }
    let row: Row = sqlx::query_as(
        "SELECT d.device_name, d.platform, d.status, s.store_code, s.name AS store_name, \
                s.main_currency, s.timezone, r.local_role_id, r.role_code, r.name AS role_name, r.permissions \
         FROM devices d JOIN stores s ON s.id = d.store_id \
         LEFT JOIN store_device_roles r ON r.id = d.role_id \
         WHERE d.id = $1 AND d.store_id = $2 AND d.status = 'active'",
    )
    .bind(device.device_id)
    .bind(device.store_id)
    .fetch_one(&state.pool)
    .await?;
    let role = match (
        row.local_role_id,
        row.role_code,
        row.role_name,
        row.permissions,
    ) {
        (Some(local_role_id), Some(role_code), Some(name), Some(permissions)) => {
            Some(DeviceRoleSnapshot {
                local_role_id,
                role_code,
                name,
                permissions: serde_json::from_value(permissions).map_err(|error| {
                    AppError::Internal(format!("permissions de rôle invalides : {error}"))
                })?,
            })
        }
        _ => None,
    };
    Ok(Json(DeviceProfileDto {
        device_id: device.device_id.to_string(),
        device_name: row.device_name,
        platform: row.platform,
        status: row.status,
        store: PairDeviceStoreDto {
            id: device.store_id.to_string(),
            store_code: row.store_code,
            name: row.store_name,
            main_currency: row.main_currency,
            timezone: row.timezone,
        },
        role,
    }))
}

/// Renomme, change le rôle ou rattache un terminal à un autre magasin administré.
#[utoipa::path(patch, path = "/v1/devices/{id}", tag = "appareils",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'appareil")),
    request_body = UpdateDeviceRequest,
    responses(
        (status = 200, description = "Appareil mis à jour", body = DeviceDto),
        (status = 403, description = "Permission requise sur le magasin source et cible"),
        (status = 404, description = "Appareil ou magasin introuvable")
    ))]
pub async fn update_device(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(device_id): Path<Uuid>,
    Json(req): Json<UpdateDeviceRequest>,
) -> AppResult<Json<DeviceDto>> {
    let device_name = req.device_name.trim();
    if device_name.is_empty() || device_name.len() > 120 {
        return Err(AppError::BadRequest("nom d'appareil invalide".to_string()));
    }
    let role = normalize_role(req.role)?;
    #[derive(sqlx::FromRow)]
    struct Existing {
        store_id: Uuid,
        status: String,
    }
    let existing: Existing = sqlx::query_as("SELECT store_id, status FROM devices WHERE id = $1")
        .bind(device_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::NotFound("appareil introuvable".to_string()))?;
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        existing.store_id,
        "platform.devices.manage",
    )
    .await?;
    if req.store_id != existing.store_id {
        rbac::require_permission(
            &state.pool,
            &auth.user_id,
            req.store_id,
            "platform.devices.manage",
        )
        .await?;
    }

    let mut tx = state.pool.begin().await?;
    let license =
        crate::routes::license_guard::ensure_store_operational(&mut tx, req.store_id).await?;
    if existing.status == "active" && req.store_id != existing.store_id {
        let active_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM devices WHERE store_id = $1 AND status = 'active'",
        )
        .bind(req.store_id)
        .fetch_one(&mut *tx)
        .await?;
        if license
            .max_devices
            .is_some_and(|max| active_count >= i64::from(max))
        {
            return Err(AppError::Conflict(
                "limite d'appareils du forfait atteinte".to_string(),
            ));
        }
    }
    let role_id = upsert_device_role(&mut tx, req.store_id, &role).await?;
    sqlx::query(
        "UPDATE devices SET device_name = $1, store_id = $2, role_id = $3, user_id = $4 \
         WHERE id = $5",
    )
    .bind(device_name)
    .bind(req.store_id)
    .bind(role_id)
    .bind(
        Uuid::parse_str(&auth.user_id)
            .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?,
    )
    .bind(device_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(req.store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        Some(device_id),
        "device.updated",
        Some("device"),
        Some(&device_id.to_string()),
        serde_json::json!({ "previous_store_id": existing.store_id, "role_code": role.role_code }),
    )
    .await;

    let row: DeviceRow = sqlx::query_as(
        "SELECT d.id, d.user_id, d.store_id, d.platform, d.device_name, d.status, d.enrolled_at, d.last_seen_at, \
                r.local_role_id AS role_id, r.role_code, r.name AS role_name \
         FROM devices d LEFT JOIN store_device_roles r ON r.id = d.role_id WHERE d.id = $1",
    )
    .bind(device_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(row.into_dto()))
}

#[cfg(test)]
mod pairing_tests {
    use super::*;

    #[test]
    fn device_quota_counts_account_wide_plan_slots() {
        assert!(ensure_device_quota(0, Some(1)).is_ok());
        assert!(ensure_device_quota(2, Some(3)).is_ok());
        assert!(ensure_device_quota(1, Some(1)).is_err());
        assert!(ensure_device_quota(6, Some(6)).is_err());
        assert!(ensure_device_quota(100, None).is_ok());
    }

    #[test]
    fn generated_pairing_codes_are_formatted_and_unambiguous() {
        for _ in 0..100 {
            let code = generate_pairing_code();
            assert_eq!(code.len(), 11);
            assert_eq!(&code[3..4], "-");
            assert_eq!(&code[7..8], "-");
            let normalized = normalize_pairing_code(&code).unwrap();
            assert_eq!(normalized.len(), 9);
            assert!(normalized
                .bytes()
                .all(|character| PAIRING_CODE_ALPHABET.contains(&character)));
        }
    }

    #[test]
    fn pairing_code_normalization_accepts_spacing_but_rejects_ambiguous_symbols() {
        assert_eq!(normalize_pairing_code("abc def ghk").unwrap(), "ABCDEFGHK");
        assert!(normalize_pairing_code("ABC-0EF-GHI").is_err());
        assert!(normalize_pairing_code("ABC-1EF-GHI").is_err());
        assert!(normalize_pairing_code("ABC-OEF-GHI").is_err());
    }
}

//! Endpoints `/v1/stores` — création par le futur propriétaire et listing
//! des magasins dont l'utilisateur est membre actif (doc §6.4, §7.1).
//! La création génère un `store_code` lisible (`VTR-XXXXX`) qui identifie
//! sans jamais authentifier (règle absolue 16).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// Alphabet sans caractères ambigus (I, L, O, 0, 1).
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 5;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateStoreRequest {
    pub name: String,
    #[serde(default)]
    pub legal_name: Option<String>,
    #[serde(default)]
    pub shop_type: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub nif: Option<String>,
    #[serde(default)]
    pub stat: Option<String>,
    /// Devise principale — MGA par défaut.
    #[serde(default = "default_currency")]
    pub main_currency: String,
    /// Fuseau — Antananarivo par défaut.
    #[serde(default = "default_timezone")]
    pub timezone: String,
}

fn default_currency() -> String {
    "MGA".to_string()
}

fn default_timezone() -> String {
    "Indian/Antananarivo".to_string()
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StoreDto {
    pub id: String,
    pub store_code: String,
    pub name: String,
    pub main_currency: String,
    pub timezone: String,
    pub status: String,
    pub role_code: String,
    /// Horodatage ISO-8601 UTC.
    pub created_at: String,
}

#[derive(Debug, sqlx::FromRow)]
struct StoreRow {
    id: Uuid,
    store_code: String,
    name: String,
    main_currency: String,
    timezone: String,
    status: String,
    role_code: String,
    created_at: DateTime<Utc>,
}

impl StoreRow {
    fn into_dto(self) -> StoreDto {
        StoreDto {
            id: self.id.to_string(),
            store_code: self.store_code,
            name: self.name,
            main_currency: self.main_currency,
            timezone: self.timezone,
            status: self.status,
            role_code: self.role_code,
            created_at: self.created_at.to_rfc3339(),
        }
    }
}

/// Crée le magasin : l'utilisateur authentifié en devient propriétaire
/// (membership `owner` créé dans la même transaction).
#[utoipa::path(post, path = "/v1/stores", tag = "magasins",
    security(("bearerAuth" = [])),
    request_body = CreateStoreRequest,
    responses(
        (status = 201, description = "Magasin créé", body = StoreDto),
        (status = 400, description = "Champ invalide"),
        (status = 401, description = "Non authentifié")
    ))]
pub async fn create_store(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreateStoreRequest>,
) -> AppResult<(StatusCode, Json<StoreDto>)> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::BadRequest("nom du magasin requis".to_string()));
    }
    let owner_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let duplicate_name: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM stores WHERE owner_account_id = $1 AND status = 'active' AND lower(btrim(name)) = lower(btrim($2)))",
    )
    .bind(owner_id)
    .bind(&name)
    .fetch_one(&state.pool)
    .await?;
    if duplicate_name {
        return Err(AppError::Conflict(
            "un établissement portant ce nom existe déjà pour ce compte".to_string(),
        ));
    }
    let store_id = Uuid::new_v4();
    let store_code = generate_store_code();
    let now = Utc::now();

    let mut tx = state.pool.begin().await?;
    // Serialise store creation for this owner so concurrent requests cannot
    // both pass the same plan quota.
    let owner_exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM account_users WHERE id = $1 FOR UPDATE")
            .bind(owner_id)
            .fetch_optional(&mut *tx)
            .await?;
    if owner_exists.is_none() {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    }

    let active_stores: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM stores WHERE owner_account_id = $1 AND status = 'active'",
    )
    .bind(owner_id)
    .fetch_one(&mut *tx)
    .await?;

    #[derive(sqlx::FromRow)]
    struct Entitlement {
        license_id: Uuid,
        plan_code: String,
        license_status: String,
        activated_at: Option<DateTime<Utc>>,
        expires_at: Option<DateTime<Utc>>,
        grace_until: Option<DateTime<Utc>>,
        max_stores: i32,
        max_devices: Option<i32>,
        account_entitlement_id: Option<Uuid>,
    }
    let entitlement: Option<Entitlement> = sqlx::query_as(
        "SELECT l.id AS license_id, l.plan_code, l.status AS license_status, \
                l.activated_at, l.expires_at, l.grace_until, p.max_stores, \
                COALESCE(l.max_devices, p.max_devices) AS max_devices, l.account_entitlement_id \
         FROM store_licenses l \
         JOIN stores s ON s.id = l.store_id \
         JOIN license_plans p ON p.code = l.plan_code AND p.is_active \
         WHERE s.owner_account_id = $1 AND s.status = 'active' \
           AND l.status IN ('active', 'expired') \
           AND (l.expires_at IS NULL OR l.expires_at > now() OR l.grace_until > now()) \
         ORDER BY l.created_at DESC LIMIT 1",
    )
    .bind(owner_id)
    .fetch_optional(&mut *tx)
    .await?;

    // An unlicensed account may create its first store, then must activate a
    // plan before creating any additional stores.
    let store_limit = entitlement.as_ref().map_or(1, |plan| plan.max_stores);
    if active_stores >= i64::from(store_limit) {
        return Err(AppError::Conflict(format!(
            "limite de magasins atteinte ({store_limit}); choisissez un forfait supérieur"
        )));
    }

    sqlx::query(
        "INSERT INTO stores \
         (id, owner_account_id, store_code, name, legal_name, shop_type, address, city, region, country, \
          phone, email, nif, stat, main_currency, timezone, created_at, updated_at, status) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17, 'active')",
    )
    .bind(store_id)
    .bind(owner_id)
    .bind(&store_code)
    .bind(&name)
    .bind(opt_trim(req.legal_name))
    .bind(opt_trim(req.shop_type))
    .bind(opt_trim(req.address))
    .bind(opt_trim(req.city))
    .bind(opt_trim(req.region))
    .bind(opt_trim(req.country))
    .bind(opt_trim(req.phone))
    .bind(opt_trim(req.email))
    .bind(opt_trim(req.nif))
    .bind(opt_trim(req.stat))
    .bind(req.main_currency.trim().to_uppercase())
    .bind(req.timezone.trim().to_string())
    .bind(now)
    .execute(&mut *tx)
    .await?;
    if let Some(plan) = entitlement {
        let license_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO store_licenses \
             (id, store_id, plan_code, status, activated_at, expires_at, grace_until, max_devices, account_entitlement_id) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(license_id)
        .bind(store_id)
        .bind(&plan.plan_code)
        .bind(&plan.license_status)
        .bind(plan.activated_at)
        .bind(plan.expires_at)
        .bind(plan.grace_until)
        .bind(plan.max_devices)
        .bind(plan.account_entitlement_id.or(Some(plan.license_id)))
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO license_history (id, store_license_id, event, detail, occurred_at) \
             VALUES ($1, $2, 'issued', $3, $4)",
        )
        .bind(Uuid::new_v4())
        .bind(license_id)
        .bind(serde_json::json!({
            "plan": plan.plan_code,
            "copied_from_store_license": plan.license_id,
            "account_entitlement": true
        }))
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT INTO user_store_memberships (id, user_id, store_id, role_code, permission_overrides, status, created_at, updated_at) \
         VALUES ($1, $2, $3, 'owner', '{}'::jsonb, 'active', $4, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(owner_id)
    .bind(store_id)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(StoreDto {
            id: store_id.to_string(),
            store_code,
            name,
            main_currency: req.main_currency.trim().to_uppercase(),
            timezone: req.timezone.trim().to_string(),
            status: "active".to_string(),
            role_code: "owner".to_string(),
            created_at: now.to_rfc3339(),
        }),
    ))
}

/// Magasins dont l'utilisateur est membre actif.
#[utoipa::path(get, path = "/v1/stores", tag = "magasins",
    security(("bearerAuth" = [])),
    responses((status = 200, description = "Magasins accessibles", body = [StoreDto])))]
pub async fn list_stores(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<StoreDto>>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let rows: Vec<StoreRow> = sqlx::query_as(
        "SELECT s.id, s.store_code, s.name, s.main_currency, s.timezone, s.status, m.role_code, s.created_at \
         FROM stores s JOIN user_store_memberships m ON m.store_id = s.id \
         WHERE m.user_id = $1 AND m.status = 'active' \
         ORDER BY s.created_at DESC",
    )
    .bind(uid)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(StoreRow::into_dto).collect()))
}

/// Détail d'un magasin — réservé aux membres actifs (404 sinon).
#[utoipa::path(get, path = "/v1/stores/{id}", tag = "magasins",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    responses(
        (status = 200, description = "Magasin", body = StoreDto),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn get_store(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<StoreDto>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<StoreRow> = sqlx::query_as(
        "SELECT s.id, s.store_code, s.name, s.main_currency, s.timezone, s.status, m.role_code, s.created_at \
         FROM stores s JOIN user_store_memberships m ON m.store_id = s.id \
         WHERE s.id = $1 AND m.user_id = $2 AND m.status = 'active'",
    )
    .bind(store_id)
    .bind(uid)
    .fetch_optional(&state.pool)
    .await?;
    row.map(|r| Json(r.into_dto()))
        .ok_or_else(|| AppError::NotFound("magasin introuvable ou accès refusé".to_string()))
}

/// Code magasin lisible : `VTR-` + 5 caractères non ambigus (identifiant,
/// jamais un secret — l'adhésion passe toujours par invitation, doc §9.4).
fn generate_store_code() -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    let suffix: String = (0..CODE_LEN)
        .map(|_| CODE_ALPHABET[rng.gen_range(0..CODE_ALPHABET.len())] as char)
        .collect();
    format!("VTR-{suffix}")
}

fn opt_trim(v: Option<String>) -> Option<String> {
    v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_magasin_conformes() {
        for _ in 0..200 {
            let code = generate_store_code();
            assert_eq!(code.len(), 9);
            assert!(code.starts_with("VTR-"));
            assert!(code[4..]
                .chars()
                .all(|c| CODE_ALPHABET.contains(&(c as u8))));
        }
    }

    #[test]
    fn opt_trim_vide_devient_none() {
        assert_eq!(opt_trim(Some("  ".into())), None);
        assert_eq!(opt_trim(Some(" x ".into())), Some("x".into()));
        assert_eq!(opt_trim(None), None);
    }
}

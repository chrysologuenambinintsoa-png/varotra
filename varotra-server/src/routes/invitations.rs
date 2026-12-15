//! Endpoints `/v1/invitations` — invitation sécurisée des employés (doc §9.4).
//! Le serveur génère un jeton d'invitation (usage unique, expiration 7 jours),
//! n'en conserve **que le SHA-256** ; le jeton brut est renvoyé une seule fois.
//! Acceptation : compte authentifié + jeton valide + **licence du magasin
//! active** (ou en grâce) → membership créé. Connaître le code magasin ne
//! suffit jamais ; aucune licence individuelle n'est demandée à l'employé.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::routes::license_guard;
use crate::state::AppState;

const INVITATION_TTL_DAYS: i64 = 7;
/// Rôles attribuables par invitation — jamais `owner` (transfert de propriété
/// hors périmètre v1) ni `custom` (résolu côté client local).
const INVITABLE_ROLES: &[&str] = &["admin", "manager", "stock_manager", "accountant", "cashier"];

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateInvitationRequest {
    /// Email ou téléphone de l'employé invité.
    pub email_or_phone: String,
    /// `admin` | `manager` | `stock_manager` | `accountant` | `cashier`.
    pub role_code: String,
    /// Overrides de permissions `{"pos.discount": "deny"}` (optionnel).
    #[serde(default)]
    pub permission_overrides: Option<serde_json::Value>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct InvitationDto {
    pub id: String,
    pub email_or_phone: String,
    pub role_code: String,
    /// `pending` | `accepted` | `expired` | `revoked`.
    pub status: String,
    pub expires_at: String,
    pub created_at: String,
}

/// Réponse de création : le jeton brut n'est affiché **qu'ici**, jamais réaffiché.
#[derive(Debug, Serialize, ToSchema)]
pub struct InvitationCreatedDto {
    pub invitation: InvitationDto,
    /// Jeton brut à transmettre à l'employé (lien + code) — usage unique.
    pub token: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AcceptInvitationRequest {
    /// Jeton brut reçu du propriétaire.
    pub token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AcceptedInvitationDto {
    pub store_id: String,
    pub store_code: String,
    pub store_name: String,
    pub role_code: String,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct StorePath {
    pub id: Uuid,
}

fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn normalize_contact(value: &str) -> String {
    value.trim().to_lowercase()
}

#[derive(Debug, sqlx::FromRow)]
struct InvitationRow {
    id: Uuid,
    email_or_phone: String,
    role_code: String,
    status: String,
    expires_at: DateTime<Utc>,
    created_at: DateTime<Utc>,
}

impl InvitationRow {
    fn into_dto(self) -> InvitationDto {
        InvitationDto {
            id: self.id.to_string(),
            email_or_phone: self.email_or_phone,
            role_code: self.role_code,
            status: self.status,
            expires_at: self.expires_at.to_rfc3339(),
            created_at: self.created_at.to_rfc3339(),
        }
    }
}

/// Crée une invitation (permission `platform.invite` vérifiée côté serveur).
#[utoipa::path(post, path = "/v1/stores/{id}/invitations", tag = "invitations",
    security(("bearerAuth" = [])),
    request_body = CreateInvitationRequest,
    params(StorePath),
    responses(
        (status = 201, description = "Invitation créée (jeton brut renvoyé une seule fois)", body = InvitationCreatedDto),
        (status = 400, description = "Rôle invalide"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn create_invitation(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<CreateInvitationRequest>,
) -> AppResult<(StatusCode, Json<InvitationCreatedDto>)> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.invite").await?;
    let role = req.role_code.trim().to_lowercase();
    if !INVITABLE_ROLES.contains(&role.as_str()) {
        return Err(AppError::BadRequest(format!(
            "rôle non invitable : {role} (attendus : {})",
            INVITABLE_ROLES.join(", ")
        )));
    }
    let contact = normalize_contact(&req.email_or_phone);
    if contact.is_empty() {
        return Err(AppError::BadRequest(
            "email ou téléphone requis".to_string(),
        ));
    }
    // Overrides : seuls les verdicts allow/deny connus sont conservés.
    let overrides = match req.permission_overrides {
        Some(v @ serde_json::Value::Object(_)) => {
            let mut clean = serde_json::Map::new();
            if let Some(map) = v.as_object() {
                for (code, verdict) in map {
                    if matches!(verdict.as_str(), Some("allow") | Some("deny")) {
                        clean.insert(code.clone(), verdict.clone());
                    }
                }
            }
            serde_json::Value::Object(clean)
        }
        _ => serde_json::Value::Object(serde_json::Map::new()),
    };

    let token = {
        use rand::RngCore;
        let mut bytes = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut bytes);
        hex::encode(bytes)
    };
    let now = Utc::now();
    let expires_at = now + Duration::days(INVITATION_TTL_DAYS);
    let id = Uuid::new_v4();
    let actor = Uuid::parse_str(&auth.user_id).ok();

    let row: InvitationRow = sqlx::query_as(
        "INSERT INTO store_invitations \
         (id, store_id, email_or_phone, role_code, permission_overrides, token_hash, expires_at, created_by, created_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING \
         id, email_or_phone, role_code, status, expires_at, created_at",
    )
    .bind(id)
    .bind(store_id)
    .bind(&contact)
    .bind(&role)
    .bind(&overrides)
    .bind(hash_token(&token))
    .bind(expires_at)
    .bind(actor)
    .bind(now)
    .fetch_one(&state.pool)
    .await?;

    crate::audit::record(
        &state.pool,
        Some(store_id),
        actor,
        None,
        "invitation.created",
        Some("invitation"),
        Some(&id.to_string()),
        serde_json::json!({ "role": role, "contact": contact }),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(InvitationCreatedDto {
            invitation: row.into_dto(),
            token,
        }),
    ))
}

/// Liste des invitations du magasin (permission `platform.invite`).
#[utoipa::path(get, path = "/v1/stores/{id}/invitations", tag = "invitations",
    security(("bearerAuth" = [])),
    params(StorePath),
    responses(
        (status = 200, description = "Invitations du magasin", body = [InvitationDto]),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_invitations(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<InvitationDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.invite").await?;
    let rows: Vec<InvitationRow> = sqlx::query_as(
        "SELECT id, email_or_phone, role_code, status, expires_at, created_at \
         FROM store_invitations WHERE store_id = $1 ORDER BY created_at DESC LIMIT 200",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(|r| r.into_dto()).collect()))
}

/// Invitations en attente adressées au compte courant (par email normalisé).
#[utoipa::path(get, path = "/v1/invitations/mine", tag = "invitations",
    security(("bearerAuth" = [])),
    responses((status = 200, description = "Invitations en attente pour ce compte", body = [InvitationDto])))]
pub async fn my_invitations(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<InvitationDto>>> {
    let email: Option<String> = sqlx::query_scalar("SELECT email FROM account_users WHERE id = $1")
        .bind(
            Uuid::parse_str(&auth.user_id)
                .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?,
        )
        .fetch_optional(&state.pool)
        .await?
        .flatten();
    let Some(email) = email else {
        return Ok(Json(vec![]));
    };
    // Expire automatiquement les invitations dépassées avant listing.
    sqlx::query(
        "UPDATE store_invitations SET status = 'expired' \
         WHERE status = 'pending' AND expires_at < now()",
    )
    .execute(&state.pool)
    .await?;
    let rows: Vec<InvitationRow> = sqlx::query_as(
        "SELECT id, email_or_phone, role_code, status, expires_at, created_at \
         FROM store_invitations \
         WHERE status = 'pending' AND lower(email_or_phone) = $1 ORDER BY created_at DESC",
    )
    .bind(normalize_contact(&email))
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(|r| r.into_dto()).collect()))
}

/// Acceptation d'une invitation par le compte authentifié : vérifie le jeton
/// (hash, usage unique, expiration) **et** la licence du magasin, puis crée
/// le membership dans la même transaction (§9.4).
#[utoipa::path(post, path = "/v1/invitations/accept", tag = "invitations",
    security(("bearerAuth" = [])),
    request_body = AcceptInvitationRequest,
    responses(
        (status = 200, description = "Invitation acceptée, membership créé", body = AcceptedInvitationDto),
        (status = 400, description = "Jeton invalide"),
        (status = 403, description = "Licence du magasin inactive ou compte suspendu"),
        (status = 409, description = "Déjà membre ou invitation déjà traitée")
    ))]
pub async fn accept_invitation(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AcceptInvitationRequest>,
) -> AppResult<Json<AcceptedInvitationDto>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let active: bool = sqlx::query_scalar("SELECT is_active FROM account_users WHERE id = $1")
        .bind(uid)
        .fetch_optional(&state.pool)
        .await?
        .flatten()
        .unwrap_or(false);
    if !active {
        return Err(AppError::Forbidden("compte suspendu".to_string()));
    }

    let mut tx = state.pool.begin().await?;
    #[derive(Debug, sqlx::FromRow)]
    struct Full {
        id: Uuid,
        store_id: Uuid,
        role_code: String,
    }
    let inv: Option<Full> = sqlx::query_as(
        "SELECT id, store_id, role_code FROM store_invitations \
         WHERE token_hash = $1 AND status = 'pending' AND expires_at > now() FOR UPDATE",
    )
    .bind(hash_token(req.token.trim()))
    .fetch_optional(&mut *tx)
    .await?;
    let Some(inv) = inv else {
        return Err(AppError::BadRequest(
            "jeton d'invitation invalide, expiré ou déjà utilisé".to_string(),
        ));
    };

    // Licence : active, ou expirée dans la période de grâce (§9.2).
    license_guard::ensure_store_operational(&mut tx, inv.store_id).await?;

    let already: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM user_store_memberships WHERE user_id = $1 AND store_id = $2",
    )
    .bind(uid)
    .bind(inv.store_id)
    .fetch_optional(&mut *tx)
    .await?;
    if already.is_some() {
        return Err(AppError::Conflict(
            "ce compte est déjà membre du magasin".to_string(),
        ));
    }

    sqlx::query(
        "INSERT INTO user_store_memberships (id, user_id, store_id, role_code, permission_overrides, status) \
         VALUES ($1, $2, $3, $4, '{}'::jsonb, 'active')",
    )
    .bind(Uuid::new_v4())
    .bind(uid)
    .bind(inv.store_id)
    .bind(&inv.role_code)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE store_invitations SET status = 'accepted', accepted_at = now(), accepted_by = $1 WHERE id = $2",
    )
    .bind(uid)
    .bind(inv.id)
    .execute(&mut *tx)
    .await?;
    let store: (String, String, String) =
        sqlx::query_as("SELECT id::text, store_code, name FROM stores WHERE id = $1")
            .bind(inv.store_id)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;

    crate::audit::record(
        &state.pool,
        Some(inv.store_id),
        Some(uid),
        None,
        "invitation.accepted",
        Some("membership"),
        Some(&store.0),
        serde_json::json!({ "role": inv.role_code }),
    )
    .await;

    Ok(Json(AcceptedInvitationDto {
        store_id: store.0,
        store_code: store.1,
        store_name: store.2,
        role_code: inv.role_code,
    }))
}

/// Révocation d'une invitation en attente (permission `platform.invite`).
#[utoipa::path(post, path = "/v1/invitations/{id}/revoke", tag = "invitations",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'invitation")),
    responses(
        (status = 204, description = "Invitation révoquée"),
        (status = 404, description = "Invitation introuvable ou accès refusé")
    ))]
pub async fn revoke_invitation(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let store_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT store_id FROM store_invitations WHERE id = $1 AND status = 'pending'",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .flatten();
    let Some(store_id) = store_id else {
        return Err(AppError::NotFound(
            "invitation introuvable ou déjà traitée".to_string(),
        ));
    };
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "platform.invite").await?;
    sqlx::query("UPDATE store_invitations SET status = 'revoked' WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "invitation.revoked",
        Some("invitation"),
        Some(&id.to_string()),
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

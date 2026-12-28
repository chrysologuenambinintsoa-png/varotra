//! Endpoints `/v1/auth/*` — comptes globaux (doc d'architecture §6.4, §7.1).
//! Argon2id + verrouillage anti-force brute (5 tentatives / 15 min, même
//! politique que le client), JWT d'accès court + refresh révocable avec
//! rotation, sessions persistées dans `device_sessions`.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::auth::{password, tokens};
use crate::email::BrevoMailer;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

const MAX_ATTEMPTS: i32 = 5;
const LOCK_MINUTES: i64 = 15;
const TWO_FACTOR_CODE_MINUTES: i64 = 5;
const TWO_FACTOR_RESEND_SECONDS: i64 = 60;
const TWO_FACTOR_MAX_ATTEMPTS: i32 = 5;
const TWO_FACTOR_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// ---------- DTO ----------

#[derive(Debug, Deserialize, ToSchema)]
pub struct RegisterRequest {
    /// Adresse email (identifiant global, normalisée en minuscules).
    pub email: String,
    /// 8 caractères minimum (même règle que le client).
    pub password: String,
    pub full_name: String,
    #[serde(default)]
    pub phone: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct EmailAvailabilityRequest {
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct EmailAvailabilityDto {
    pub available: bool,
}

pub async fn email_availability(
    State(state): State<AppState>,
    Query(req): Query<EmailAvailabilityRequest>,
) -> AppResult<Json<EmailAvailabilityDto>> {
    let email = normalize_email(&req.email)?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM account_users WHERE email = $1)")
            .bind(email)
            .fetch_one(&state.pool)
            .await?;
    Ok(Json(EmailAvailabilityDto { available: !exists }))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct GoogleLoginRequest {
    pub id_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirebaseIdentityLookup {
    users: Vec<FirebaseIdentityUser>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirebaseIdentityUser {
    email: String,
    email_verified: bool,
    display_name: Option<String>,
    #[serde(default)]
    provider_user_info: Vec<FirebaseProviderInfo>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirebaseProviderInfo {
    provider_id: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct VerifyTwoFactorRequest {
    pub challenge_id: String,
    pub challenge_token: String,
    pub code: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ResendTwoFactorRequest {
    pub challenge_id: String,
    pub challenge_token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LoginChallengeDto {
    pub challenge_id: String,
    pub challenge_token: String,
    pub expires_at: String,
    pub resend_after_seconds: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RefreshRequest {
    /// Refresh token opaque reçu lors du login/refresh précédent.
    pub refresh_token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TokenPair {
    pub access_token: String,
    pub refresh_token: String,
    /// Toujours `Bearer`.
    pub token_type: String,
    /// Durée de validité du jeton d'accès, en secondes.
    pub expires_in: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UserDto {
    pub id: String,
    pub email: String,
    pub full_name: String,
    /// `user` | `supplier` | `customer`.
    pub account_type: String,
    pub is_active: bool,
}

#[derive(Debug, sqlx::FromRow)]
struct AccountRow {
    id: Uuid,
    is_active: bool,
    password_hash: String,
    failed_attempts: i32,
    locked_until: Option<DateTime<Utc>>,
}

#[derive(Debug, sqlx::FromRow)]
struct SessionRow {
    id: Uuid,
    user_id: Uuid,
    expires_at: DateTime<Utc>,
    revoked_at: Option<DateTime<Utc>>,
    is_active: bool,
}

// ---------- Handlers ----------

/// Création d'un compte propriétaire. La connexion et sa vérification 2FA
/// sont effectuées séparément via `/login`.
#[utoipa::path(post, path = "/v1/auth/register", tag = "auth",
    request_body = RegisterRequest,
    responses(
        (status = 201, description = "Compte créé", body = UserDto),
        (status = 400, description = "Champ invalide"),
        (status = 409, description = "Email déjà utilisé")
    ))]
pub async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> AppResult<(StatusCode, Json<UserDto>)> {
    let email = normalize_email(&req.email)?;
    let full_name = req.full_name.trim().to_string();
    if full_name.is_empty() {
        return Err(AppError::BadRequest("nom complet requis".to_string()));
    }

    let password_is_strong = req.password.len() >= 8
        && req
            .password
            .chars()
            .any(|character| character.is_ascii_lowercase())
        && req
            .password
            .chars()
            .any(|character| character.is_ascii_uppercase())
        && req
            .password
            .chars()
            .any(|character| character.is_ascii_digit());
    if !password_is_strong {
        return Err(AppError::BadRequest(
            "mot de passe : 8 caractères minimum avec majuscule, minuscule et chiffre".to_string(),
        ));
    }
    let hash = password::hash_password(&req.password)
        .map_err(|e| AppError::Internal(format!("hachage : {e}")))?;
    let phone = opt_trim(req.phone);
    let user_id = Uuid::new_v4();
    let now = Utc::now();
    let result = sqlx::query(
        "INSERT INTO account_users \
         (id, email, phone, password_hash, full_name, account_type, is_active, failed_attempts, created_at, updated_at) \
         VALUES ($1, $2, $3, $4, $5, 'user', TRUE, 0, $6, $6) \
         ON CONFLICT (email) DO NOTHING",
    )
    .bind(user_id)
    .bind(&email)
    .bind(phone)
    .bind(hash)
    .bind(&full_name)
    .bind(now)
    .execute(&state.pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Conflict("email déjà utilisé".to_string()));
    }
    Ok((
        StatusCode::CREATED,
        Json(UserDto {
            id: user_id.to_string(),
            email,
            full_name,
            account_type: "user".to_string(),
            is_active: true,
        }),
    ))
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0_u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

#[cfg(test)]
mod two_factor_tests {
    use super::{
        constant_time_equal, generate_verification_code, normalize_verification_code,
        TWO_FACTOR_ALPHABET,
    };

    #[test]
    fn comparaison_constante_et_strictement_egalitaire() {
        assert!(constant_time_equal(b"secret", b"secret"));
        assert!(!constant_time_equal(b"secret", b"Secret"));
        assert!(!constant_time_equal(b"short", b"longer"));
    }

    #[test]
    fn code_2fa_est_formate_sans_ambiguite() {
        let code = generate_verification_code();
        assert_eq!(code.len(), 11);
        assert_eq!(code.as_bytes()[3], b'-');
        assert_eq!(code.as_bytes()[7], b'-');
        assert!(code
            .chars()
            .filter(|character| character != &'-')
            .all(|character| TWO_FACTOR_ALPHABET.contains(&(character as u8))));
        assert_eq!(normalize_verification_code(&code).unwrap(), code);
    }

    #[test]
    fn code_2fa_rejete_les_symboles_ambigus() {
        assert!(normalize_verification_code("ABC-DEF-G0I").is_err());
        assert!(normalize_verification_code("ABC-DEF").is_err());
    }
}

/// Connexion : email + mot de passe → paire de jetons.
/// Message d'échec identique pour email inconnu et mot de passe faux
/// (pas d'énumération de comptes).
#[utoipa::path(post, path = "/v1/auth/login", tag = "auth",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Challenge 2FA créé", body = LoginChallengeDto),
        (status = 401, description = "Identifiants invalides ou compte verrouillé"),
        (status = 403, description = "Compte désactivé"),
        (status = 429, description = "Un challenge récent existe déjà"),
        (status = 503, description = "Service email indisponible")
    ))]
pub async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> AppResult<Json<LoginChallengeDto>> {
    let email = normalize_email(&req.email)?;
    let account: Option<AccountRow> = sqlx::query_as(
        "SELECT id, is_active, password_hash, failed_attempts, locked_until \
         FROM account_users WHERE email = $1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;
    let Some(account) = account else {
        return Err(AppError::Unauthorized("identifiants invalides".to_string()));
    };
    if !account.is_active {
        return Err(AppError::Forbidden("compte désactivé".to_string()));
    }
    if let Some(locked_until) = account.locked_until {
        if locked_until > Utc::now() {
            return Err(AppError::Unauthorized(
                "compte temporairement verrouillé".to_string(),
            ));
        }
    }
    if !password::verify_password(&req.password, &account.password_hash) {
        let attempts = account.failed_attempts + 1;
        if attempts >= MAX_ATTEMPTS {
            sqlx::query("UPDATE account_users SET failed_attempts = $1, locked_until = $2, updated_at = $3 WHERE id = $4")
                .bind(attempts)
                .bind(Utc::now() + chrono::Duration::minutes(LOCK_MINUTES))
                .bind(Utc::now())
                .bind(account.id)
                .execute(&state.pool)
                .await?;
        } else {
            sqlx::query(
                "UPDATE account_users SET failed_attempts = $1, updated_at = $2 WHERE id = $3",
            )
            .bind(attempts)
            .bind(Utc::now())
            .bind(account.id)
            .execute(&state.pool)
            .await?;
        }
        return Err(AppError::Unauthorized("identifiants invalides".to_string()));
    }
    sqlx::query("UPDATE account_users SET failed_attempts = 0, locked_until = NULL, updated_at = $1 WHERE id = $2")
        .bind(Utc::now())
        .bind(account.id)
        .execute(&state.pool)
        .await?;
    Ok(Json(
        create_login_challenge(&state, account.id, &email).await?,
    ))
}

pub async fn google_login(
    State(state): State<AppState>,
    Json(req): Json<GoogleLoginRequest>,
) -> AppResult<Json<LoginChallengeDto>> {
    let id_token = req.id_token.trim();
    if id_token.is_empty() || id_token.len() > 8192 {
        return Err(AppError::Unauthorized(
            "identité Google invalide".to_string(),
        ));
    }
    let api_key = state
        .config
        .firebase_web_api_key
        .as_deref()
        .ok_or_else(|| {
            AppError::Unavailable("authentification Google non configurée".to_string())
        })?;
    let response = reqwest::Client::new()
        .post(format!(
            "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={api_key}"
        ))
        .json(&serde_json::json!({ "idToken": id_token }))
        .send()
        .await
        .map_err(|error| AppError::Unavailable(format!("Firebase Auth indisponible : {error}")))?;
    if !response.status().is_success() {
        return Err(AppError::Unauthorized(
            "identité Google invalide".to_string(),
        ));
    }
    let identity: FirebaseIdentityLookup = response.json().await.map_err(|error| {
        AppError::Unavailable(format!("réponse Firebase Auth invalide : {error}"))
    })?;
    let user = identity
        .users
        .into_iter()
        .next()
        .filter(|user| {
            user.email_verified
                && user
                    .provider_user_info
                    .iter()
                    .any(|provider| provider.provider_id == "google.com")
        })
        .ok_or_else(|| AppError::Unauthorized("connexion Google vérifiée requise".to_string()))?;
    let email = normalize_email(&user.email)?;
    let existing: Option<(Uuid, bool)> =
        sqlx::query_as("SELECT id, is_active FROM account_users WHERE email = $1")
            .bind(&email)
            .fetch_optional(&state.pool)
            .await?;
    let account_id = if let Some((id, is_active)) = existing {
        if !is_active {
            return Err(AppError::Forbidden("compte désactivé".to_string()));
        }
        id
    } else {
        let unusable_password = generate_secret(32);
        let password_hash = password::hash_password(&unusable_password)
            .map_err(|error| AppError::Internal(format!("hachage du compte Google : {error}")))?;
        let id = Uuid::new_v4();
        let name = user
            .display_name
            .as_deref()
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| email.split('@').next().unwrap_or("Client Varotra"))
            .trim()
            .to_string();
        sqlx::query(
            "INSERT INTO account_users \
             (id, email, password_hash, full_name, account_type, is_active, failed_attempts, created_at, updated_at) \
             VALUES ($1, $2, $3, $4, 'user', TRUE, 0, now(), now()) \
             ON CONFLICT (email) DO NOTHING",
        )
        .bind(id)
        .bind(&email)
        .bind(password_hash)
        .bind(name)
        .execute(&state.pool)
        .await?;
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM account_users WHERE email = $1 AND is_active")
            .bind(&email)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::Conflict("impossible de créer le compte Google".to_string()))?
    };
    Ok(Json(
        create_login_challenge(&state, account_id, &email).await?,
    ))
}

async fn create_login_challenge(
    state: &AppState,
    user_id: Uuid,
    email: &str,
) -> AppResult<LoginChallengeDto> {
    let mailer = BrevoMailer::from_config(&state.config)
        .ok_or_else(|| AppError::Unavailable("service email indisponible".to_string()))?;
    let challenge_id = Uuid::new_v4();
    let challenge_token = generate_secret(32);
    let code = generate_verification_code();
    let now = Utc::now();
    let expires_at = now + chrono::Duration::minutes(TWO_FACTOR_CODE_MINUTES);
    let resend_available_at = now + chrono::Duration::seconds(TWO_FACTOR_RESEND_SECONDS);
    let mut transaction = state.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1::text))")
        .bind(user_id)
        .execute(&mut *transaction)
        .await?;
    let active_resend_at: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT resend_available_at FROM central_login_challenges \
         WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()",
    )
    .bind(user_id)
    .fetch_optional(&mut *transaction)
    .await?;
    if active_resend_at.is_some_and(|available_at| available_at > now) {
        return Err(AppError::TooManyRequests(
            "un code récent est déjà actif".to_string(),
        ));
    }
    sqlx::query(
        "INSERT INTO central_login_challenges \
         (id, user_id, challenge_token_hash, code_hash, attempts, expires_at, resend_available_at, created_at, updated_at) \
         VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $7) \
         ON CONFLICT (user_id) DO UPDATE SET \
         id = EXCLUDED.id, challenge_token_hash = EXCLUDED.challenge_token_hash, \
         code_hash = EXCLUDED.code_hash, attempts = 0, expires_at = EXCLUDED.expires_at, \
         resend_available_at = EXCLUDED.resend_available_at, used_at = NULL, updated_at = EXCLUDED.updated_at",
    )
    .bind(challenge_id)
    .bind(user_id)
    .bind(hash_secret(&challenge_token))
    .bind(hash_secret(&code))
    .bind(expires_at)
    .bind(resend_available_at)
    .bind(now)
    .execute(&mut *transaction)
    .await?;
    mailer
        .send_verification_code(email, &code, TWO_FACTOR_CODE_MINUTES)
        .await?;
    transaction.commit().await?;
    if let Err(error) = sqlx::query(
        "INSERT INTO audit_log (id, actor, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, 'auth.two_factor_issued', 'login_challenge', $3, '{}'::jsonb)",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(challenge_id)
    .execute(&state.pool)
    .await
    {
        tracing::error!(
            ?error,
            "impossible d'enregistrer l'émission du challenge 2FA"
        );
    }
    Ok(LoginChallengeDto {
        challenge_id: challenge_id.to_string(),
        challenge_token,
        expires_at: expires_at.to_rfc3339(),
        resend_after_seconds: TWO_FACTOR_RESEND_SECONDS,
    })
}

#[utoipa::path(post, path = "/v1/auth/two-factor/resend", tag = "auth",
    request_body = ResendTwoFactorRequest,
    responses(
        (status = 200, description = "Nouveau code envoyé", body = LoginChallengeDto),
        (status = 401, description = "Challenge invalide"),
        (status = 429, description = "Renvoi demandé trop tôt"),
        (status = 503, description = "Service email indisponible")
    ))]
pub async fn resend_two_factor(
    State(state): State<AppState>,
    Json(req): Json<ResendTwoFactorRequest>,
) -> AppResult<Json<LoginChallengeDto>> {
    let challenge_id = parse_challenge_id(&req.challenge_id)?;
    let challenge_token_hash = hash_secret(&req.challenge_token);
    let mailer = BrevoMailer::from_config(&state.config)
        .ok_or_else(|| AppError::Unavailable("service email indisponible".to_string()))?;
    let mut transaction = state.pool.begin().await?;
    let challenge: Option<ChallengeRow> = sqlx::query_as(
        "SELECT id, user_id, challenge_token_hash, expires_at, resend_available_at, used_at \
         FROM central_login_challenges WHERE id = $1 FOR UPDATE",
    )
    .bind(challenge_id)
    .fetch_optional(&mut *transaction)
    .await?;
    let Some(challenge) = challenge else {
        return Err(AppError::Unauthorized("challenge invalide".to_string()));
    };
    if !constant_time_equal(
        challenge.challenge_token_hash.as_bytes(),
        challenge_token_hash.as_bytes(),
    ) || challenge.used_at.is_some()
        || challenge.expires_at <= Utc::now()
    {
        return Err(AppError::Unauthorized("challenge invalide".to_string()));
    }
    let now = Utc::now();
    if challenge.resend_available_at > now {
        return Err(AppError::TooManyRequests(
            "attendez avant de redemander un code".to_string(),
        ));
    }
    let code = generate_verification_code();
    let expires_at = now + chrono::Duration::minutes(TWO_FACTOR_CODE_MINUTES);
    let resend_available_at = now + chrono::Duration::seconds(TWO_FACTOR_RESEND_SECONDS);
    sqlx::query(
        "UPDATE central_login_challenges SET code_hash = $1, attempts = 0, \
         expires_at = $2, resend_available_at = $3, updated_at = $4 WHERE id = $5",
    )
    .bind(hash_secret(&code))
    .bind(expires_at)
    .bind(resend_available_at)
    .bind(now)
    .bind(challenge.id)
    .execute(&mut *transaction)
    .await?;
    let email: String =
        sqlx::query_scalar("SELECT email FROM account_users WHERE id = $1 AND is_active")
            .bind(challenge.user_id)
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or_else(|| AppError::Unauthorized("compte invalide".to_string()))?;
    mailer
        .send_verification_code(&email, &code, TWO_FACTOR_CODE_MINUTES)
        .await?;
    transaction.commit().await?;
    Ok(Json(LoginChallengeDto {
        challenge_id: challenge.id.to_string(),
        challenge_token: req.challenge_token,
        expires_at: expires_at.to_rfc3339(),
        resend_after_seconds: TWO_FACTOR_RESEND_SECONDS,
    }))
}

#[utoipa::path(post, path = "/v1/auth/two-factor/verify", tag = "auth",
    request_body = VerifyTwoFactorRequest,
    responses(
        (status = 200, description = "Connexion confirmée", body = TokenPair),
        (status = 401, description = "Challenge ou code invalide"),
        (status = 429, description = "Nombre maximal de tentatives atteint")
    ))]
pub async fn verify_two_factor(
    State(state): State<AppState>,
    Json(req): Json<VerifyTwoFactorRequest>,
) -> AppResult<Json<TokenPair>> {
    let challenge_id = parse_challenge_id(&req.challenge_id)?;
    let challenge_token_hash = hash_secret(&req.challenge_token);
    let normalized_code = normalize_verification_code(&req.code)?;
    let mut transaction = state.pool.begin().await?;
    let challenge: Option<ChallengeRow> = sqlx::query_as(
        "SELECT id, user_id, challenge_token_hash, code_hash, attempts, expires_at, \
         resend_available_at, used_at FROM central_login_challenges WHERE id = $1 FOR UPDATE",
    )
    .bind(challenge_id)
    .fetch_optional(&mut *transaction)
    .await?;
    let Some(challenge) = challenge else {
        return Err(AppError::Unauthorized("challenge invalide".to_string()));
    };
    let now = Utc::now();
    if !constant_time_equal(
        challenge.challenge_token_hash.as_bytes(),
        challenge_token_hash.as_bytes(),
    ) || challenge.used_at.is_some()
        || challenge.expires_at <= now
    {
        return Err(AppError::Unauthorized("challenge invalide".to_string()));
    }
    if challenge.attempts >= TWO_FACTOR_MAX_ATTEMPTS {
        return Err(AppError::TooManyRequests(
            "nombre maximal de tentatives atteint".to_string(),
        ));
    }
    if !constant_time_equal(
        challenge.code_hash.as_bytes(),
        hash_secret(&normalized_code).as_bytes(),
    ) {
        let attempts = challenge.attempts + 1;
        sqlx::query(
            "UPDATE central_login_challenges SET attempts = $1, \
             used_at = CASE WHEN $1 >= $2 THEN now() ELSE used_at END, updated_at = now() \
             WHERE id = $3",
        )
        .bind(attempts)
        .bind(TWO_FACTOR_MAX_ATTEMPTS)
        .bind(challenge.id)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        if attempts >= TWO_FACTOR_MAX_ATTEMPTS {
            return Err(AppError::TooManyRequests(
                "nombre maximal de tentatives atteint".to_string(),
            ));
        }
        return Err(AppError::Unauthorized("code invalide".to_string()));
    }
    sqlx::query(
        "UPDATE central_login_challenges SET used_at = now(), updated_at = now() WHERE id = $1",
    )
    .bind(challenge.id)
    .execute(&mut *transaction)
    .await?;
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM account_users WHERE id = $1 AND is_active)",
    )
    .bind(challenge.user_id)
    .fetch_one(&mut *transaction)
    .await?;
    if !active {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    }
    transaction.commit().await?;
    let pair = issue_token_pair(&state, challenge.user_id).await?;
    if let Err(error) = sqlx::query(
        "INSERT INTO audit_log (id, actor, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, 'auth.two_factor_verified', 'login_challenge', $3, '{}'::jsonb)",
    )
    .bind(Uuid::new_v4())
    .bind(challenge.user_id)
    .bind(challenge.id)
    .execute(&state.pool)
    .await
    {
        tracing::error!(?error, "impossible d'enregistrer la vérification 2FA");
    }
    Ok(Json(pair))
}

#[derive(Debug, sqlx::FromRow)]
struct ChallengeRow {
    id: Uuid,
    user_id: Uuid,
    challenge_token_hash: String,
    code_hash: String,
    attempts: i32,
    expires_at: DateTime<Utc>,
    resend_available_at: DateTime<Utc>,
    used_at: Option<DateTime<Utc>>,
}

fn parse_challenge_id(value: &str) -> AppResult<Uuid> {
    Uuid::parse_str(value).map_err(|_| AppError::Unauthorized("challenge invalide".to_string()))
}

fn hash_secret(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}

fn generate_secret(byte_count: usize) -> String {
    let mut bytes = vec![0_u8; byte_count];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn generate_verification_code() -> String {
    let mut bytes = [0_u8; 9];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let code = bytes
        .iter()
        .map(|byte| TWO_FACTOR_ALPHABET[(*byte as usize) % TWO_FACTOR_ALPHABET.len()] as char)
        .collect::<String>();
    format!("{}-{}-{}", &code[..3], &code[3..6], &code[6..])
}

fn normalize_verification_code(value: &str) -> AppResult<String> {
    let normalized = value
        .trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .collect::<String>();
    if normalized.len() != 9
        || normalized
            .chars()
            .any(|character| !TWO_FACTOR_ALPHABET.contains(&(character as u8)))
    {
        return Err(AppError::Unauthorized("code invalide".to_string()));
    }
    Ok(format!(
        "{}-{}-{}",
        &normalized[..3],
        &normalized[3..6],
        &normalized[6..]
    ))
}

/// Rotation du refresh token : l'ancienne session est révoquée
/// (`revoked_reason = 'rotation'`), une nouvelle est créée, un nouvel
/// accès est émis. Transaction — pas d'intervalle sans session valide.
#[utoipa::path(post, path = "/v1/auth/refresh", tag = "auth",
    request_body = RefreshRequest,
    responses(
        (status = 200, description = "Nouvelle paire de jetons", body = TokenPair),
        (status = 401, description = "Refresh invalide, expiré ou révoqué")
    ))]
pub async fn refresh(
    State(state): State<AppState>,
    Json(req): Json<RefreshRequest>,
) -> AppResult<Json<TokenPair>> {
    let hash = tokens::hash_refresh_token(&req.refresh_token);
    let mut tx = state.pool.begin().await?;
    let session: Option<SessionRow> = sqlx::query_as(
        "SELECT s.id, s.user_id, s.expires_at, s.revoked_at, u.is_active \
         FROM device_sessions s JOIN account_users u ON u.id = s.user_id \
         WHERE s.refresh_token_hash = $1 FOR UPDATE OF s",
    )
    .bind(&hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(session) = session else {
        return Err(AppError::Unauthorized("refresh token invalide".to_string()));
    };
    if session.revoked_at.is_some() || session.expires_at <= Utc::now() || !session.is_active {
        return Err(AppError::Unauthorized(
            "refresh token invalide ou expiré".to_string(),
        ));
    }
    let new_refresh = tokens::generate_refresh_token();
    let expires_at = Utc::now() + chrono::Duration::seconds(state.config.refresh_ttl_secs);
    sqlx::query(
        "UPDATE device_sessions SET revoked_at = $1, revoked_reason = 'rotation' WHERE id = $2",
    )
    .bind(Utc::now())
    .bind(session.id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO device_sessions (id, device_id, user_id, refresh_token_hash, expires_at) \
         VALUES ($1, NULL, $2, $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(session.user_id)
    .bind(tokens::hash_refresh_token(&new_refresh))
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let access = tokens::new_access_token(
        &state.config.jwt_secret,
        &session.user_id.to_string(),
        None,
        state.config.access_ttl_secs,
    )?;
    Ok(Json(TokenPair {
        access_token: access,
        refresh_token: new_refresh,
        token_type: "Bearer".to_string(),
        expires_in: state.config.access_ttl_secs,
    }))
}

/// Déconnexion : révoque la session associée au refresh token. Idempotent.
#[utoipa::path(post, path = "/v1/auth/logout", tag = "auth",
    request_body = RefreshRequest,
    responses((status = 204, description = "Session révoquée (ou déjà inactive)")))]
pub async fn logout(
    State(state): State<AppState>,
    Json(req): Json<RefreshRequest>,
) -> AppResult<StatusCode> {
    let hash = tokens::hash_refresh_token(&req.refresh_token);
    sqlx::query(
        "UPDATE device_sessions SET revoked_at = $1, revoked_reason = 'déconnexion' \
         WHERE refresh_token_hash = $2 AND revoked_at IS NULL",
    )
    .bind(Utc::now())
    .bind(hash)
    .execute(&state.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Profil du compte authentifié.
#[utoipa::path(get, path = "/v1/auth/me", tag = "auth",
    security(("bearerAuth" = [])),
    responses(
        (status = 200, description = "Profil du compte", body = UserDto),
        (status = 401, description = "Non authentifié")
    ))]
pub async fn me(State(state): State<AppState>, auth: AuthUser) -> AppResult<Json<UserDto>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<(Uuid, String, String, String, bool)> = sqlx::query_as(
        "SELECT id, email, full_name, account_type, is_active \
         FROM account_users WHERE id = $1",
    )
    .bind(uid)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::Unauthorized("compte introuvable".to_string()));
    };
    if !row.4 {
        return Err(AppError::Forbidden("compte désactivé".to_string()));
    }
    Ok(Json(UserDto {
        id: row.0.to_string(),
        email: row.1,
        full_name: row.2,
        account_type: row.3,
        is_active: row.4,
    }))
}

// ---------- Aides ----------

/// Émet la paire access + refresh et persiste la session (hash du refresh).
async fn issue_token_pair(state: &AppState, user_id: Uuid) -> AppResult<TokenPair> {
    let access = tokens::new_access_token(
        &state.config.jwt_secret,
        &user_id.to_string(),
        None,
        state.config.access_ttl_secs,
    )?;
    let refresh = tokens::generate_refresh_token();
    let expires_at = Utc::now() + chrono::Duration::seconds(state.config.refresh_ttl_secs);
    sqlx::query(
        "INSERT INTO device_sessions (id, device_id, user_id, refresh_token_hash, expires_at) \
         VALUES ($1, NULL, $2, $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(tokens::hash_refresh_token(&refresh))
    .bind(expires_at)
    .execute(&state.pool)
    .await?;
    Ok(TokenPair {
        access_token: access,
        refresh_token: refresh,
        token_type: "Bearer".to_string(),
        expires_in: state.config.access_ttl_secs,
    })
}

/// Normalise l'email : trim + minuscules ; validation minimale de forme.
fn normalize_email(raw: &str) -> AppResult<String> {
    let email = raw.trim().to_lowercase();
    if email.len() < 3 || email.len() > 255 || !email.contains('@') {
        return Err(AppError::BadRequest("adresse email invalide".to_string()));
    }
    Ok(email)
}

fn opt_trim(v: Option<String>) -> Option<String> {
    v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

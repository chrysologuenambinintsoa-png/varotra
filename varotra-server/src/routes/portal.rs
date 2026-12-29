use axum::extract::{Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use ed25519_dalek::{Signer, SigningKey};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;
use zeroize::Zeroize;

use crate::auth::middleware::AuthUser;
use crate::auth::password;
use crate::auth::tokens::{self, Claims};
use crate::email::html_escape;
use crate::error::{AppError, AppResult};
use crate::mail_outbox;
use crate::routes::auth_routes;
use crate::state::AppState;

const CAPTCHA_TTL_MINUTES: i64 = 5;
const CAPTCHA_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PORTAL_GATE_TTL_SECONDS: i64 = 30 * 60;
const TURNSTILE_TEST_SECRET: &str = "1x0000000000000000000000000000000AA";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnstileVerifyRequest {
    token: String,
}

#[derive(Debug, Deserialize)]
struct TurnstileSiteVerifyResponse {
    success: bool,
    action: Option<String>,
    hostname: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnstileGateDto {
    gate_token: String,
    expires_in_seconds: i64,
}

pub async fn verify_turnstile(
    State(state): State<AppState>,
    Json(req): Json<TurnstileVerifyRequest>,
) -> AppResult<Json<TurnstileGateDto>> {
    let token = req.token.trim();
    if token.is_empty() || token.len() > 2048 {
        return Err(AppError::BadRequest("jeton Turnstile invalide".to_string()));
    }
    let secret = state
        .config
        .cloudflare_turnstile_secret_key
        .as_ref()
        .ok_or_else(|| {
            AppError::Unavailable("Cloudflare Turnstile n'est pas configuré".to_string())
        })?;
    let response = reqwest::Client::new()
        .post("https://challenges.cloudflare.com/turnstile/v0/siteverify")
        .form(&[("secret", secret.expose()), ("response", token)])
        .send()
        .await
        .map_err(|error| {
            AppError::Unavailable(format!("Cloudflare Turnstile indisponible : {error}"))
        })?;
    if !response.status().is_success() {
        return Err(AppError::Unavailable(
            "Cloudflare Turnstile a refusé la vérification".to_string(),
        ));
    }
    let result: TurnstileSiteVerifyResponse = response
        .json()
        .await
        .map_err(|error| AppError::Unavailable(format!("réponse Cloudflare invalide : {error}")))?;
    let allow_test_response = cfg!(debug_assertions) && secret.expose() == TURNSTILE_TEST_SECRET;
    if !turnstile_response_is_valid(&result, &state.config.allowed_origins, allow_test_response) {
        return Err(AppError::Forbidden(
            "vérification Cloudflare invalide".to_string(),
        ));
    }
    let now = Utc::now().timestamp();
    let gate_token = tokens::encode_token(
        &state.config.jwt_secret,
        &Claims {
            sub: "portal".to_string(),
            typ: "portal_gate".to_string(),
            iat: now,
            exp: now + PORTAL_GATE_TTL_SECONDS,
            store_id: None,
        },
    )
    .map_err(|error| AppError::Internal(format!("signature du jeton portail : {error}")))?;
    Ok(Json(TurnstileGateDto {
        gate_token,
        expires_in_seconds: PORTAL_GATE_TTL_SECONDS,
    }))
}

fn turnstile_response_is_valid(
    result: &TurnstileSiteVerifyResponse,
    allowed_origins: &[String],
    allow_test_response: bool,
) -> bool {
    if !result.success {
        return false;
    }
    if allow_test_response {
        return true;
    }
    let valid_hostname = result.hostname.as_deref().is_some_and(|hostname| {
        allowed_origins.iter().any(|origin| {
            reqwest::Url::parse(origin)
                .ok()
                .and_then(|url| url.host_str().map(str::to_string))
                .is_some_and(|allowed| allowed.eq_ignore_ascii_case(hostname))
        })
    });
    result.action.as_deref() == Some("portal_access") && valid_hostname
}

#[derive(Debug, Deserialize)]
pub struct WebRegisterRequest {
    #[serde(flatten)]
    account: auth_routes::RegisterRequest,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebLoginRequest {
    email: String,
    password: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CaptchaDto {
    challenge_id: String,
    image: String,
    expires_at: String,
}

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlanDto {
    code: String,
    name: String,
    price: i64,
    currency: String,
    max_stores: i32,
    max_devices: Option<i32>,
    max_registers: i32,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateLicenseRequest {
    plan_code: String,
    contact_name: String,
    email: String,
    #[serde(default)]
    phone: Option<String>,
    address: String,
    store_name: String,
    #[serde(default)]
    business_activity: String,
    #[serde(default)]
    nif: String,
    #[serde(default)]
    stat: String,
    #[serde(default = "default_requested_devices")]
    requested_devices: i32,
    #[serde(default)]
    device_info: String,
    #[serde(default)]
    payment_method: String,
    #[serde(default)]
    payment_reference: String,
    #[serde(default)]
    declared_stores: Vec<DeclaredStore>,
    #[serde(default)]
    accepted_terms: bool,
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredStore {
    name: String,
    address: String,
    phone: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LicenseRequestDto {
    id: String,
    reference: String,
    plan_code: String,
    contact_name: String,
    email: String,
    phone: Option<String>,
    address: String,
    store_name: String,
    business_activity: String,
    nif: String,
    stat: String,
    requested_devices: i32,
    device_info: String,
    payment_method: String,
    payment_reference: String,
    payment_status: String,
    declared_stores: Value,
    status: String,
    decision_note: Option<String>,
    store_id: Option<String>,
    created_at: String,
    download_expires_at: Option<String>,
    download_available: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DecisionRequest {
    decision: String,
    #[serde(default)]
    note: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserDto {
    id: String,
    full_name: String,
    email: String,
    account_type: String,
    is_active: bool,
    created_at: String,
    store_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AdminStoreDto {
    id: String,
    store_code: String,
    name: String,
    owner_name: String,
    owner_email: String,
    status: String,
    plan_code: Option<String>,
    license_status: Option<String>,
    active_devices: i64,
    max_devices: Option<i32>,
    created_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AdminDeviceDto {
    id: String,
    store_id: String,
    store_name: String,
    owner_name: String,
    owner_email: String,
    platform: String,
    device_name: String,
    status: String,
    enrolled_at: String,
    last_seen_at: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AdminAlertDto {
    owner_email: String,
    plan_name: String,
    quota: String,
    observed: i64,
    allowed: i32,
    detected_at: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserStatusRequest {
    is_active: bool,
    #[serde(default)]
    note: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProfileUpdateRequest {
    full_name: String,
    #[serde(default)]
    phone: String,
    #[serde(default)]
    company_name: String,
    #[serde(default)]
    tax_identifier: String,
    #[serde(default)]
    statistical_identifier: String,
    preferred_language: String,
    two_factor_preference: bool,
    #[serde(default = "default_true")]
    license_notifications: bool,
    #[serde(default = "default_true")]
    support_notifications: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileAvatarRequest {
    #[serde(default)]
    avatar_file_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordRequest {
    current_password: String,
    new_password: String,
    current_refresh_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordResetRequest {
    email: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordResetConfirmRequest {
    token: String,
    #[serde(default)]
    new_password: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeactivateAccountRequest {
    confirm_email: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateTicketRequest {
    subject: String,
    category: String,
    message: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TicketReplyRequest {
    reply: String,
    close: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FaqRequest {
    question_fr: String,
    answer_fr: String,
    #[serde(default)]
    question_en: String,
    #[serde(default)]
    answer_en: String,
    #[serde(default)]
    question_mg: String,
    #[serde(default)]
    answer_mg: String,
    #[serde(default = "default_faq_category")]
    category: String,
    #[serde(default)]
    sort_order: i32,
}

fn default_faq_category() -> String {
    "Licences".to_string()
}

#[derive(Debug, sqlx::FromRow)]
struct RequestRow {
    id: Uuid,
    plan_code: String,
    contact_name: String,
    email: String,
    phone: Option<String>,
    address: String,
    store_name: String,
    business_activity: String,
    nif: String,
    stat: String,
    requested_devices: i32,
    device_info: String,
    payment_method: String,
    payment_reference: String,
    payment_status: String,
    declared_stores: Value,
    status: String,
    decision_note: Option<String>,
    store_id: Option<Uuid>,
    created_at: DateTime<Utc>,
    download_expires_at: Option<DateTime<Utc>>,
}

impl RequestRow {
    fn into_dto(self) -> LicenseRequestDto {
        let available = self.status == "approved";
        LicenseRequestDto {
            id: self.id.to_string(),
            reference: request_reference(self.id),
            plan_code: self.plan_code,
            contact_name: self.contact_name,
            email: self.email,
            phone: self.phone,
            address: self.address,
            store_name: self.store_name,
            business_activity: self.business_activity,
            nif: self.nif,
            stat: self.stat,
            requested_devices: self.requested_devices,
            device_info: self.device_info,
            payment_method: self.payment_method,
            payment_reference: self.payment_reference,
            payment_status: self.payment_status,
            declared_stores: self.declared_stores,
            status: self.status,
            decision_note: self.decision_note,
            store_id: self.store_id.map(|id| id.to_string()),
            created_at: self.created_at.to_rfc3339(),
            download_expires_at: self.download_expires_at.map(|at| at.to_rfc3339()),
            download_available: available,
        }
    }
}

fn default_requested_devices() -> i32 {
    1
}

fn request_reference(id: Uuid) -> String {
    format!(
        "VTR-LIC-{}",
        &id.simple().to_string()[..8].to_ascii_uppercase()
    )
}

pub async fn create_captcha(State(state): State<AppState>) -> AppResult<Json<CaptchaDto>> {
    let id = Uuid::new_v4();
    let answer = generate_captcha_answer();
    let expires_at = Utc::now() + Duration::minutes(CAPTCHA_TTL_MINUTES);
    sqlx::query(
        "INSERT INTO portal_captcha_challenges (id, answer_hash, expires_at) VALUES ($1, $2, $3)",
    )
    .bind(id)
    .bind(hash_captcha(id, &answer))
    .bind(expires_at)
    .execute(&state.pool)
    .await?;
    let svg = captcha_svg(&answer);
    Ok(Json(CaptchaDto {
        challenge_id: id.to_string(),
        image: format!(
            "data:image/svg+xml;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(svg)
        ),
        expires_at: expires_at.to_rfc3339(),
    }))
}

pub async fn web_register(
    State(state): State<AppState>,
    Json(req): Json<WebRegisterRequest>,
) -> AppResult<(StatusCode, Json<auth_routes::UserDto>)> {
    auth_routes::register(State(state), Json(req.account)).await
}

pub async fn web_login(
    State(state): State<AppState>,
    Json(req): Json<WebLoginRequest>,
) -> AppResult<Json<auth_routes::LoginChallengeDto>> {
    auth_routes::login(
        State(state),
        Json(auth_routes::LoginRequest {
            email: req.email,
            password: req.password,
        }),
    )
    .await
}

fn hash_captcha(id: Uuid, answer: &str) -> String {
    hex::encode(Sha256::digest(format!("{id}:{answer}").as_bytes()))
}

fn generate_captcha_answer() -> String {
    let mut rng = rand::rngs::OsRng;
    let mut characters = vec![
        b"ABCDEFGHJKMNPQRSTUVWXYZ"[rng.gen_range(0..23)] as char,
        b"23456789"[rng.gen_range(0..8)] as char,
    ];
    while characters.len() < 9 {
        characters.push(CAPTCHA_ALPHABET[rng.gen_range(0..CAPTCHA_ALPHABET.len())] as char);
    }
    for index in (1..characters.len()).rev() {
        let other = rng.gen_range(0..=index);
        characters.swap(index, other);
    }
    characters.into_iter().collect()
}

fn captcha_svg(answer: &str) -> String {
    let mut rng = rand::rngs::OsRng;
    let mut svg = String::from(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"360\" height=\"84\" viewBox=\"0 0 360 84\">\
         <rect width=\"360\" height=\"84\" rx=\"8\" fill=\"#eef2f8\"/>",
    );
    for _ in 0..7 {
        let x1 = rng.gen_range(0..360);
        let y1 = rng.gen_range(0..84);
        let x2 = rng.gen_range(0..360);
        let y2 = rng.gen_range(0..84);
        svg.push_str(&format!(
            "<path d=\"M{x1} {y1} L{x2} {y2}\" stroke=\"#b6c1d0\" stroke-width=\"2\"/>"
        ));
    }
    for (index, character) in answer.chars().enumerate() {
        let rows = glyph_rows(character);
        let offset_x = 12 + index as i32 * 38;
        let offset_y = 16 + rng.gen_range(0..12);
        let angle = rng.gen_range(-12..13);
        svg.push_str(&format!(
            "<g transform=\"translate({offset_x} {offset_y}) rotate({angle} 13 25)\" fill=\"#17263c\">"
        ));
        for (row, bits) in rows.iter().enumerate() {
            for col in 0..5 {
                if bits & (1 << (4 - col)) != 0 {
                    svg.push_str(&format!(
                        "<rect x=\"{}\" y=\"{}\" width=\"4\" height=\"5\" rx=\"1\"/>",
                        col * 5,
                        row * 7
                    ));
                }
            }
        }
        svg.push_str("</g>");
    }
    svg.push_str("</svg>");
    svg
}

fn glyph_rows(character: char) -> [u8; 7] {
    match character {
        'A' => [14, 17, 17, 31, 17, 17, 17],
        'B' => [30, 17, 17, 30, 17, 17, 30],
        'C' => [14, 17, 16, 16, 16, 17, 14],
        'D' => [30, 17, 17, 17, 17, 17, 30],
        'E' => [31, 16, 16, 30, 16, 16, 31],
        'F' => [31, 16, 16, 30, 16, 16, 16],
        'G' => [14, 17, 16, 23, 17, 17, 15],
        'H' => [17, 17, 17, 31, 17, 17, 17],
        'J' => [7, 2, 2, 2, 2, 18, 12],
        'K' => [17, 18, 20, 24, 20, 18, 17],
        'M' => [17, 27, 21, 21, 17, 17, 17],
        'N' => [17, 25, 21, 19, 17, 17, 17],
        'P' => [30, 17, 17, 30, 16, 16, 16],
        'Q' => [14, 17, 17, 17, 21, 18, 13],
        'R' => [30, 17, 17, 30, 20, 18, 17],
        'S' => [15, 16, 16, 14, 1, 1, 30],
        'T' => [31, 4, 4, 4, 4, 4, 4],
        'U' => [17, 17, 17, 17, 17, 17, 14],
        'V' => [17, 17, 17, 17, 17, 10, 4],
        'W' => [17, 17, 17, 21, 21, 21, 10],
        'X' => [17, 17, 10, 4, 10, 17, 17],
        'Y' => [17, 17, 10, 4, 4, 4, 4],
        'Z' => [31, 1, 2, 4, 8, 16, 31],
        '2' => [14, 17, 1, 2, 4, 8, 31],
        '3' => [30, 1, 1, 14, 1, 1, 30],
        '4' => [2, 6, 10, 18, 31, 2, 2],
        '5' => [31, 16, 16, 30, 1, 1, 30],
        '6' => [14, 16, 16, 30, 17, 17, 14],
        '7' => [31, 1, 2, 4, 8, 8, 8],
        '8' => [14, 17, 17, 14, 17, 17, 14],
        '9' => [14, 17, 17, 15, 1, 1, 14],
        _ => [0; 7],
    }
}

fn authenticated_user_id(auth: &AuthUser) -> AppResult<Uuid> {
    Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))
}

pub async fn get_profile(State(state): State<AppState>, auth: AuthUser) -> AppResult<Json<Value>> {
    let user_id = authenticated_user_id(&auth)?;
    let profile: Option<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object( \
           'fullName', full_name, 'email', email, 'phone', COALESCE(phone, ''), \
           'companyName', company_name, 'taxIdentifier', tax_identifier, \
           'statisticalIdentifier', statistical_identifier, \
           'preferredLanguage', preferred_language, 'twoFactorPreference', two_factor_preference, \
           'avatarFileId', avatar_file_id, 'licenseNotifications', license_notifications, \
           'supportNotifications', support_notifications \
         ) FROM account_users WHERE id = $1 AND is_active",
    )
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;
    profile
        .map(Json)
        .ok_or_else(|| AppError::Unauthorized("compte invalide".to_string()))
}

pub async fn update_profile(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ProfileUpdateRequest>,
) -> AppResult<Json<Value>> {
    let user_id = authenticated_user_id(&auth)?;
    let full_name = req.full_name.trim();
    if full_name.is_empty()
        || full_name.len() > 160
        || req.phone.len() > 40
        || req.company_name.len() > 160
        || req.tax_identifier.len() > 64
        || req.statistical_identifier.len() > 64
        || !matches!(req.preferred_language.as_str(), "fr" | "mg" | "en")
    {
        return Err(AppError::BadRequest(
            "informations de profil invalides".to_string(),
        ));
    }
    let profile: Option<Value> = sqlx::query_scalar(
        "UPDATE account_users SET full_name = $1, phone = NULLIF($2, ''), company_name = $3, \
         tax_identifier = $4, statistical_identifier = $5, preferred_language = $6, \
         two_factor_preference = $7, license_notifications = $8, \
         support_notifications = $9, updated_at = now() \
         WHERE id = $10 AND is_active \
         RETURNING jsonb_build_object('fullName', full_name, 'email', email, \
           'phone', COALESCE(phone, ''), 'companyName', company_name, \
           'taxIdentifier', tax_identifier, 'statisticalIdentifier', statistical_identifier, \
           'preferredLanguage', preferred_language, 'twoFactorPreference', two_factor_preference, \
           'avatarFileId', avatar_file_id, 'licenseNotifications', license_notifications, \
           'supportNotifications', support_notifications)",
    )
    .bind(full_name)
    .bind(req.phone.trim())
    .bind(req.company_name.trim())
    .bind(req.tax_identifier.trim())
    .bind(req.statistical_identifier.trim())
    .bind(req.preferred_language)
    .bind(req.two_factor_preference)
    .bind(req.license_notifications)
    .bind(req.support_notifications)
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;
    profile
        .map(Json)
        .ok_or_else(|| AppError::Unauthorized("compte invalide".to_string()))
}

pub async fn update_profile_avatar(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ProfileAvatarRequest>,
) -> AppResult<Json<Value>> {
    let user_id = authenticated_user_id(&auth)?;
    if let Some(file_id) = req.avatar_file_id {
        let owned_image: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM object_storage_files \
             WHERE id = $1 AND owner_id = $2 AND size_bytes <= 2097152 \
               AND content_type IN ('image/jpeg', 'image/png', 'image/webp'))",
        )
        .bind(file_id)
        .bind(user_id)
        .fetch_one(&state.pool)
        .await?;
        if !owned_image {
            return Err(AppError::BadRequest(
                "photo invalide : utilisez une image JPEG, PNG ou WebP de 2 Mo maximum".to_string(),
            ));
        }
    }

    let profile: Option<Value> = sqlx::query_scalar(
        "UPDATE account_users SET avatar_file_id = $1, updated_at = now() \
         WHERE id = $2 AND is_active \
         RETURNING jsonb_build_object('fullName', full_name, 'email', email, \
           'phone', COALESCE(phone, ''), 'companyName', company_name, \
           'taxIdentifier', tax_identifier, 'statisticalIdentifier', statistical_identifier, \
           'preferredLanguage', preferred_language, 'twoFactorPreference', two_factor_preference, \
           'avatarFileId', avatar_file_id, 'licenseNotifications', license_notifications, \
           'supportNotifications', support_notifications)",
    )
    .bind(req.avatar_file_id)
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;
    profile
        .map(Json)
        .ok_or_else(|| AppError::Unauthorized("compte invalide".to_string()))
}

pub async fn change_password(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ChangePasswordRequest>,
) -> AppResult<StatusCode> {
    let user_id = authenticated_user_id(&auth)?;
    if req.new_password.len() < 8 || req.new_password.len() > 128 {
        return Err(AppError::BadRequest(
            "le nouveau mot de passe doit contenir entre 8 et 128 caractères".to_string(),
        ));
    }
    let mut tx = state.pool.begin().await?;
    let refresh_hash = tokens::hash_refresh_token(&req.current_refresh_token);
    let current_session_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM device_sessions WHERE user_id = $1 AND refresh_token_hash = $2 \
         AND revoked_at IS NULL AND expires_at > now() FOR UPDATE",
    )
    .bind(user_id)
    .bind(refresh_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(_current_session_id) = current_session_id else {
        return Err(AppError::Unauthorized(
            "session active requise pour modifier le mot de passe".to_string(),
        ));
    };
    let current_hash: Option<String> = sqlx::query_scalar(
        "SELECT password_hash FROM account_users WHERE id = $1 AND is_active FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(current_hash) = current_hash else {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    };
    if !password::verify_password(&req.current_password, &current_hash) {
        return Err(AppError::Unauthorized(
            "mot de passe actuel incorrect".to_string(),
        ));
    }
    let new_hash = password::hash_password(&req.new_password)
        .map_err(|error| AppError::Internal(format!("hachage du mot de passe : {error}")))?;
    let email: String = sqlx::query_scalar("SELECT email FROM account_users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await?;
    let token: String = (0..32)
        .map(|_| format!("{:02x}", rand::rngs::OsRng.gen::<u8>()))
        .collect();
    let token_hash = hex::encode(Sha256::digest(token.as_bytes()));
    let expires_at = Utc::now() + Duration::minutes(30);
    sqlx::query(
        "UPDATE password_reset_tokens SET used_at = now() \
         WHERE user_id = $1 AND purpose = 'change_password' AND used_at IS NULL",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, purpose, pending_password_hash) \
         VALUES ($1, $2, $3, $4, 'change_password', $5)",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(token_hash)
    .bind(expires_at)
    .bind(new_hash)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    if let Some(mailer) = crate::email::BrevoMailer::from_config(&state.config) {
        let link = format!("https://varotra.site/?portal=password-change&token={token}");
        mailer
            .send_password_change_confirmation(&email, &link)
            .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn request_password_reset(
    State(state): State<AppState>,
    Json(req): Json<PasswordResetRequest>,
) -> AppResult<StatusCode> {
    let email = req.email.trim().to_lowercase();
    if let Some(user_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM account_users WHERE lower(email) = $1 AND is_active",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?
    {
        let token: String = (0..32)
            .map(|_| format!("{:02x}", rand::rngs::OsRng.gen::<u8>()))
            .collect();
        let token_hash = hex::encode(Sha256::digest(token.as_bytes()));
        let expires_at = Utc::now() + Duration::minutes(30);
        sqlx::query(
            "UPDATE password_reset_tokens SET used_at = now() \
             WHERE user_id = $1 AND purpose = 'password_reset' AND used_at IS NULL",
        )
        .bind(user_id)
        .execute(&state.pool)
        .await?;
        sqlx::query(
            "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, purpose) \
             VALUES ($1, $2, $3, $4, 'password_reset')",
        )
        .bind(Uuid::new_v4())
        .bind(user_id)
        .bind(token_hash)
        .bind(expires_at)
        .execute(&state.pool)
        .await?;

        if let Some(mailer) = crate::email::BrevoMailer::from_config(&state.config) {
            let reset_link = format!("https://varotra.site/?portal=password-reset&token={token}");
            mailer.send_password_reset(&email, &reset_link).await?;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn confirm_password_reset(
    State(state): State<AppState>,
    Json(req): Json<PasswordResetConfirmRequest>,
) -> AppResult<StatusCode> {
    let token_hash = hex::encode(Sha256::digest(req.token.as_bytes()));
    let mut tx = state.pool.begin().await?;
    let reset: Option<(Uuid, Uuid, String, Option<String>)> = sqlx::query_as(
        "SELECT id, user_id, purpose, pending_password_hash FROM password_reset_tokens \
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE",
    )
    .bind(token_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((reset_id, user_id, purpose, pending_password_hash)) = reset else {
        return Err(AppError::BadRequest(
            "lien de confirmation invalide ou expiré".to_string(),
        ));
    };

    let new_hash = if purpose == "change_password" {
        pending_password_hash.ok_or_else(|| {
            AppError::BadRequest("confirmation de changement invalide".to_string())
        })?
    } else {
        let Some(new_password) = req.new_password else {
            return Err(AppError::BadRequest(
                "nouveau mot de passe requis".to_string(),
            ));
        };
        if new_password.len() < 8 || new_password.len() > 128 {
            return Err(AppError::BadRequest(
                "le nouveau mot de passe doit contenir entre 8 et 128 caractères".to_string(),
            ));
        }
        password::hash_password(&new_password)
            .map_err(|error| AppError::Internal(format!("hachage du mot de passe : {error}")))?
    };
    if req.token.len() < 32 {
        return Err(AppError::BadRequest(
            "lien de réinitialisation invalide".to_string(),
        ));
    }
    sqlx::query("UPDATE account_users SET password_hash = $1, updated_at = now() WHERE id = $2")
        .bind(new_hash)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1")
        .bind(reset_id)
        .execute(&mut *tx)
        .await?;
    let revoke_reason = if purpose == "change_password" {
        "mot de passe modifié après confirmation"
    } else {
        "mot de passe réinitialisé"
    };
    sqlx::query(
        "UPDATE device_sessions SET revoked_at = now(), revoked_reason = $1 \
         WHERE user_id = $2 AND revoked_at IS NULL",
    )
    .bind(revoke_reason)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn revoke_profile_sessions(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Value>> {
    let user_id = authenticated_user_id(&auth)?;
    let result = sqlx::query(
        "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'révocation par le compte' \
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(user_id)
    .execute(&state.pool)
    .await?;
    Ok(Json(
        serde_json::json!({ "revokedCount": result.rows_affected() }),
    ))
}

pub async fn deactivate_account(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<DeactivateAccountRequest>,
) -> AppResult<StatusCode> {
    let user_id = authenticated_user_id(&auth)?;
    let mut tx = state.pool.begin().await?;
    let email: Option<String> = sqlx::query_scalar(
        "SELECT email FROM account_users WHERE id = $1 AND is_active FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(email) = email else {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    };
    if !email.eq_ignore_ascii_case(req.confirm_email.trim()) {
        return Err(AppError::BadRequest(
            "l’adresse e-mail de confirmation ne correspond pas".to_string(),
        ));
    }
    sqlx::query("UPDATE account_users SET is_active = FALSE, updated_at = now() WHERE id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'compte désactivé' \
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn my_tickets(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<Value>>> {
    let user_id = authenticated_user_id(&auth)?;
    let tickets: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'subject', subject, 'category', category, \
         'message', message, 'status', status, 'adminReply', admin_reply, \
         'createdAt', created_at, 'updatedAt', updated_at) \
         FROM portal_support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(tickets))
}

pub async fn create_ticket(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreateTicketRequest>,
) -> AppResult<(StatusCode, Json<Value>)> {
    let user_id = authenticated_user_id(&auth)?;
    let subject = req.subject.trim();
    let category = req.category.trim();
    let message = req.message.trim();
    if subject.is_empty() || category.is_empty() || message.is_empty() {
        return Err(AppError::BadRequest(
            "sujet, catégorie et message obligatoires".to_string(),
        ));
    }
    if subject.len() > 160 || category.len() > 80 || message.len() > 5000 {
        return Err(AppError::BadRequest(
            "un des champs dépasse la longueur autorisée".to_string(),
        ));
    }
    let id = Uuid::new_v4();
    let mut tx = state.pool.begin().await?;
    let ticket: Value = sqlx::query_scalar(
        "INSERT INTO portal_support_tickets (id, user_id, subject, category, message) \
         VALUES ($1, $2, $3, $4, $5) \
         RETURNING jsonb_build_object('id', id, 'subject', subject, 'category', category, \
           'message', message, 'status', status, 'adminReply', admin_reply, \
           'createdAt', created_at, 'updatedAt', updated_at)",
    )
    .bind(id)
    .bind(user_id)
    .bind(subject)
    .bind(category)
    .bind(message)
    .fetch_one(&mut *tx)
    .await?;
    crate::notifications::enqueue_admins(
        &mut tx,
        &state.config.platform_admin_emails,
        "support_ticket",
        "Nouveau message du support",
        subject,
        &serde_json::json!({ "tab": "messages", "ticketId": id }),
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(ticket)))
}

pub async fn admin_tickets(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<Value>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let tickets: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', t.id, 'userId', t.user_id, \
         'ownerName', u.full_name, 'ownerEmail', u.email, 'subject', t.subject, \
         'category', t.category, 'message', t.message, 'status', t.status, \
         'adminReply', t.admin_reply, 'createdAt', t.created_at, 'updatedAt', t.updated_at) \
         FROM portal_support_tickets t JOIN account_users u ON u.id = t.user_id \
         ORDER BY t.created_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(tickets))
}

pub async fn reply_ticket(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(ticket_id): Path<Uuid>,
    Json(req): Json<TicketReplyRequest>,
) -> AppResult<Json<Value>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let admin_id = authenticated_user_id(&auth)?;
    let reply = req.reply.trim();
    if reply.is_empty() || reply.len() > 5000 {
        return Err(AppError::BadRequest(
            "réponse obligatoire (5000 caractères maximum)".to_string(),
        ));
    }
    let mut tx = state.pool.begin().await?;
    let owner_id: Option<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM portal_support_tickets WHERE id = $1 FOR UPDATE")
            .bind(ticket_id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some(owner_id) = owner_id else {
        return Err(AppError::NotFound("ticket introuvable".to_string()));
    };
    let ticket: Option<Value> = sqlx::query_scalar(
        "UPDATE portal_support_tickets SET admin_reply = $1, replied_by = $2, \
         replied_at = now(), status = CASE WHEN $3 THEN 'closed' ELSE 'answered' END, \
         updated_at = now() WHERE id = $4 \
         RETURNING jsonb_build_object('id', id, 'subject', subject, 'status', status, \
           'adminReply', admin_reply, 'updatedAt', updated_at)",
    )
    .bind(reply)
    .bind(admin_id)
    .bind(req.close)
    .bind(ticket_id)
    .fetch_optional(&mut *tx)
    .await?;
    let ticket = ticket.ok_or_else(|| AppError::NotFound("ticket introuvable".to_string()))?;
    crate::notifications::enqueue(
        &mut tx,
        owner_id,
        "support_reply",
        "Réponse du support Varotra",
        "Votre demande d’assistance a reçu une réponse.",
        &serde_json::json!({ "tab": "support", "ticketId": ticket_id }),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(ticket))
}

pub async fn admin_audit_logs(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<Value>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let logs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', a.id, 'actorEmail', u.email, 'action', a.action, \
         'entityType', a.entity_type, 'entityId', a.entity_id, 'detail', a.detail, \
         'occurredAt', a.occurred_at) FROM audit_log a \
         LEFT JOIN account_users u ON u.id = a.actor \
         WHERE a.store_id IS NULL ORDER BY a.occurred_at DESC LIMIT 2000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(logs))
}

pub async fn get_site_settings(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Value>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let settings: Option<Value> =
        sqlx::query_scalar("SELECT jsonb_object_agg(key, value) FROM portal_site_settings")
            .fetch_one(&state.pool)
            .await?;
    Ok(Json(settings.unwrap_or_else(|| serde_json::json!({}))))
}

pub async fn save_site_settings(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(settings): Json<Value>,
) -> AppResult<StatusCode> {
    require_platform_admin(&state, &auth.user_id).await?;
    let admin_id = authenticated_user_id(&auth)?;
    let Some(entries) = settings.as_object() else {
        return Err(AppError::BadRequest(
            "les paramètres doivent être un objet JSON".to_string(),
        ));
    };
    if entries.len() > 100 || entries.keys().any(|key| key.len() > 120) {
        return Err(AppError::BadRequest("paramètres invalides".to_string()));
    }
    let mut tx = state.pool.begin().await?;
    for (key, value) in entries {
        sqlx::query(
            "INSERT INTO portal_site_settings (key, value, updated_by, updated_at) \
             VALUES ($1, $2, $3, now()) ON CONFLICT (key) DO UPDATE \
             SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()",
        )
        .bind(key)
        .bind(value)
        .bind(admin_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_faqs(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<Value>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let faqs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'questionFr', question_fr, 'answerFr', answer_fr, \
         'questionEn', question_en, 'answerEn', answer_en, 'questionMg', question_mg, \
         'answerMg', answer_mg, 'category', category, 'sortOrder', sort_order) \
         FROM portal_faq ORDER BY sort_order, created_at",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(faqs))
}

pub async fn client_faqs(
    State(state): State<AppState>,
    _auth: AuthUser,
) -> AppResult<Json<Vec<Value>>> {
    let faqs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'questionFr', question_fr, 'answerFr', answer_fr, \
         'questionEn', question_en, 'answerEn', answer_en, 'questionMg', question_mg, \
         'answerMg', answer_mg, 'category', category, 'sortOrder', sort_order) \
         FROM portal_faq ORDER BY sort_order, created_at",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(faqs))
}

pub async fn create_faq(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<FaqRequest>,
) -> AppResult<(StatusCode, Json<Value>)> {
    require_platform_admin(&state, &auth.user_id).await?;
    if req.question_fr.trim().is_empty()
        || req.answer_fr.trim().is_empty()
        || req.question_fr.len() > 500
        || req.answer_fr.len() > 5000
    {
        return Err(AppError::BadRequest(
            "question et réponse en français obligatoires".to_string(),
        ));
    }
    let id = Uuid::new_v4();
    let faq: Value = sqlx::query_scalar(
        "INSERT INTO portal_faq (id, question_fr, answer_fr, question_en, answer_en, \
         question_mg, answer_mg, category, sort_order) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
         RETURNING jsonb_build_object('id', id, 'questionFr', question_fr, 'answerFr', answer_fr, \
         'questionEn', question_en, 'answerEn', answer_en, 'questionMg', question_mg, \
         'answerMg', answer_mg, 'category', category, 'sortOrder', sort_order)",
    )
    .bind(id)
    .bind(req.question_fr.trim())
    .bind(req.answer_fr.trim())
    .bind(req.question_en.trim())
    .bind(req.answer_en.trim())
    .bind(req.question_mg.trim())
    .bind(req.answer_mg.trim())
    .bind(req.category.trim())
    .bind(req.sort_order)
    .fetch_one(&state.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(faq)))
}

pub async fn delete_faq(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(faq_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    require_platform_admin(&state, &auth.user_id).await?;
    let deleted = sqlx::query("DELETE FROM portal_faq WHERE id = $1")
        .bind(faq_id)
        .execute(&state.pool)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "question fréquente introuvable".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_plans(State(state): State<AppState>) -> AppResult<Json<Vec<PlanDto>>> {
    let rows: Vec<PlanDto> = sqlx::query_as(
        "SELECT code, name, price, currency, max_stores, max_devices, max_registers \
         FROM license_plans WHERE is_active AND code IN ('standard-2026', 'pro-2026', 'multi-2026') \
         ORDER BY price",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn public_catalog_plans(State(state): State<AppState>) -> AppResult<Json<Vec<PlanDto>>> {
    list_plans(State(state)).await
}

pub async fn public_catalog_faqs(State(state): State<AppState>) -> AppResult<Json<Vec<Value>>> {
    let faqs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'questionFr', question_fr, 'answerFr', answer_fr, \
         'questionEn', question_en, 'answerEn', answer_en, 'questionMg', question_mg, \
         'answerMg', answer_mg, 'category', category, 'sortOrder', sort_order, 'order', sort_order, 'active', true) \
         FROM portal_faq ORDER BY sort_order, created_at",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(faqs))
}

pub async fn public_catalog_settings(State(state): State<AppState>) -> AppResult<Json<Value>> {
    let settings: Option<Value> =
        sqlx::query_scalar("SELECT jsonb_object_agg(key, value) FROM portal_site_settings")
            .fetch_one(&state.pool)
            .await?;
    Ok(Json(settings.unwrap_or_else(|| serde_json::json!({}))))
}

pub async fn public_catalog_releases(State(state): State<AppState>) -> AppResult<Json<Vec<Value>>> {
    let releases: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'platform', platform, 'version', version, \
         'fileName', file_name, 'fileSize', file_size, 'releaseDate', release_date, \
         'downloadUrl', download_url, 'sha256', sha256, 'notesFr', notes_fr, 'notesMg', notes_mg, \
         'notesEn', notes_en, 'isLatest', is_latest, 'active', active) \
         FROM portal_releases WHERE active ORDER BY release_date DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(releases))
}

pub async fn create_license_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreateLicenseRequest>,
) -> AppResult<(StatusCode, Json<LicenseRequestDto>)> {
    if crate::email::BrevoMailer::from_config(&state.config).is_none() {
        return Err(AppError::Unavailable(
            "le service email des demandes de licence n'est pas configuré".to_string(),
        ));
    }
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let contact_name = req.contact_name.trim();
    let email = req.email.trim().to_ascii_lowercase();
    let address = req.address.trim();
    let store_name = req.store_name.trim();
    if contact_name.is_empty() || address.is_empty() || store_name.is_empty() {
        return Err(AppError::BadRequest(
            "nom du contact, adresse et établissement sont obligatoires".to_string(),
        ));
    }
    if contact_name.len() > 160 || address.len() > 500 || store_name.len() > 160 {
        return Err(AppError::BadRequest(
            "un des champs dépasse la longueur autorisée".to_string(),
        ));
    }
    if req.phone.as_ref().is_some_and(|phone| phone.len() > 40) {
        return Err(AppError::BadRequest(
            "numéro de téléphone invalide".to_string(),
        ));
    }
    let account_email: String =
        sqlx::query_scalar("SELECT email FROM account_users WHERE id = $1 AND is_active")
            .bind(user_id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::Unauthorized("compte invalide".to_string()))?;
    if account_email.to_ascii_lowercase() != email {
        return Err(AppError::BadRequest(
            "utilisez l'adresse email de votre compte connecté".to_string(),
        ));
    }
    let plan: Option<(String, i64, String, i32, i32)> = sqlx::query_as(
        "SELECT name, price, currency, max_stores, max_devices FROM license_plans \
         WHERE code = $1 AND is_active AND code IN ('standard-2026', 'pro-2026', 'multi-2026')",
    )
    .bind(&req.plan_code)
    .fetch_optional(&state.pool)
    .await?;
    let Some((plan_name, price, currency, max_stores, max_devices)) = plan else {
        return Err(AppError::BadRequest(
            "offre de licence inconnue".to_string(),
        ));
    };

    if !req.accepted_terms {
        return Err(AppError::BadRequest(
            "les conditions de licence doivent être acceptées".to_string(),
        ));
    }
    if !(1..=max_devices).contains(&req.requested_devices) {
        return Err(AppError::BadRequest(
            "le nombre d'appareils dépasse le quota de l'offre".to_string(),
        ));
    }
    if req.declared_stores.len() > max_stores as usize {
        return Err(AppError::BadRequest(
            "le nombre d'établissements dépasse le quota de l'offre".to_string(),
        ));
    }
    if req.business_activity.len() > 120
        || req.nif.len() > 64
        || req.stat.len() > 64
        || req.device_info.len() > 300
        || req.payment_method.len() > 80
        || req.payment_reference.len() > 120
        || req.declared_stores.iter().any(|store| {
            store.name.len() > 160 || store.address.len() > 300 || store.phone.len() > 40
        })
    {
        return Err(AppError::BadRequest(
            "un des champs dépasse la longueur autorisée".to_string(),
        ));
    }
    let declared_stores = serde_json::to_value(&req.declared_stores)
        .map_err(|error| AppError::Internal(format!("établissements invalides : {error}")))?;
    let payment_status = if req.payment_reference.trim().is_empty() {
        "unpaid"
    } else {
        "pending_verification"
    };

    let id = Uuid::new_v4();
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO portal_license_requests \
         (id, user_id, plan_code, contact_name, email, phone, address, store_name, \
         business_activity, nif, stat, requested_devices, device_info, payment_method, \
         payment_reference, payment_status, declared_stores, accepted_terms, created_at, updated_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)",
    )
    .bind(id)
    .bind(user_id)
    .bind(&req.plan_code)
    .bind(contact_name)
    .bind(&email)
    .bind(req.phone.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(address)
    .bind(store_name)
    .bind(req.business_activity.trim())
    .bind(req.nif.trim())
    .bind(req.stat.trim())
    .bind(req.requested_devices)
    .bind(req.device_info.trim())
    .bind(req.payment_method.trim())
    .bind(req.payment_reference.trim())
    .bind(payment_status)
    .bind(&declared_stores)
    .bind(req.accepted_terms)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    let reference = request_reference(id);
    let subject = format!("Demande de licence VAROTRA — {reference}");
    let html = format!(
        "<p>Nous avons reçu votre demande de licence VAROTRA.</p>\
         <p><strong>Référence :</strong> {}</p>\
         <p><strong>Offre :</strong> {} — {} {}</p>\
         <p>Suivez son état dans votre espace sur \
         <a href=\"https://varotra.site\">varotra.site</a>.</p>",
        html_escape(&reference),
        html_escape(&plan_name),
        price,
        html_escape(&currency)
    );
    mail_outbox::enqueue(&mut tx, &email, &subject, &html).await?;
    let admin_subject = format!("Nouvelle demande de licence — {reference}");
    let admin_html = format!(
        "<p>Nouvelle demande VAROTRA à examiner.</p>\
         <p>Référence : {}</p><p>Client : {}</p><p>Email : {}</p>\
         <p>Établissement : {}</p><p>Offre : {} — {} {}</p>",
        html_escape(&reference),
        html_escape(contact_name),
        html_escape(&email),
        html_escape(store_name),
        html_escape(&plan_name),
        price,
        html_escape(&currency)
    );
    mail_outbox::enqueue(
        &mut tx,
        &state.config.support_email,
        &admin_subject,
        &admin_html,
    )
    .await?;
    crate::notifications::enqueue_admins(
        &mut tx,
        &state.config.platform_admin_emails,
        "license_request",
        "Nouvelle demande de licence",
        &format!("{} — {}", request_reference(id), store_name),
        &serde_json::json!({ "tab": "requests", "requestId": id }),
    )
    .await?;
    crate::notifications::enqueue(
        &mut tx,
        user_id,
        "license_request_received",
        "Demande de licence envoyée",
        &format!(
            "Votre demande {} a bien été enregistrée.",
            request_reference(id)
        ),
        &serde_json::json!({ "tab": "requests", "requestId": id }),
    )
    .await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(LicenseRequestDto {
            id: id.to_string(),
            reference,
            plan_code: req.plan_code,
            contact_name: contact_name.to_string(),
            email,
            phone: req.phone,
            address: address.to_string(),
            store_name: store_name.to_string(),
            business_activity: req.business_activity,
            nif: req.nif,
            stat: req.stat,
            requested_devices: req.requested_devices,
            device_info: req.device_info,
            payment_method: req.payment_method,
            payment_reference: req.payment_reference,
            payment_status: payment_status.to_string(),
            declared_stores,
            status: "pending".to_string(),
            decision_note: None,
            store_id: None,
            created_at: now.to_rfc3339(),
            download_expires_at: None,
            download_available: false,
        }),
    ))
}

pub async fn my_license_requests(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<LicenseRequestDto>>> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let rows: Vec<RequestRow> = sqlx::query_as(
        "SELECT id, plan_code, contact_name, email, phone, address, store_name, \
         business_activity, nif, stat, requested_devices, device_info, payment_method, \
         payment_reference, payment_status, declared_stores, status, decision_note, \
         store_id, created_at, download_expires_at FROM portal_license_requests \
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(RequestRow::into_dto).collect()))
}

pub async fn download_license(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(request_id): Path<Uuid>,
) -> AppResult<impl IntoResponse> {
    let user_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<Option<Value>> = sqlx::query_scalar(
        "SELECT license_file FROM portal_license_requests \
         WHERE id = $1 AND user_id = $2 AND status = 'approved'",
    )
    .bind(request_id)
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some(Some(license_file)) = row else {
        return Err(AppError::NotFound(
            "licence introuvable pour cette demande".to_string(),
        ));
    };
    let mut response = Json(license_file).into_response();
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"VAROTRA-{}.lic\"",
            request_reference(request_id)
        ))
        .map_err(|_| AppError::Internal("nom de fichier invalide".to_string()))?,
    );
    Ok(response)
}

async fn require_platform_admin(state: &AppState, user_id: &str) -> AppResult<()> {
    let id = Uuid::parse_str(user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let email: Option<String> =
        sqlx::query_scalar("SELECT email FROM account_users WHERE id = $1 AND is_active")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let Some(email) = email else {
        return Err(AppError::Unauthorized("compte invalide".to_string()));
    };
    if state
        .config
        .platform_admin_emails
        .iter()
        .any(|allowed| allowed == &email.to_ascii_lowercase())
    {
        return Ok(());
    }
    Err(AppError::Forbidden(
        "accès réservé à l'administration VAROTRA".to_string(),
    ))
}

pub async fn admin_license_requests(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<LicenseRequestDto>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    let rows: Vec<RequestRow> = sqlx::query_as(
        "SELECT id, plan_code, contact_name, email, phone, address, store_name, \
         business_activity, nif, stat, requested_devices, device_info, payment_method, \
         payment_reference, payment_status, declared_stores, status, decision_note, \
         store_id, created_at, download_expires_at FROM portal_license_requests \
         ORDER BY created_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows.into_iter().map(RequestRow::into_dto).collect()))
}

pub async fn decide_license_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(request_id): Path<Uuid>,
    Json(req): Json<DecisionRequest>,
) -> AppResult<Json<LicenseRequestDto>> {
    require_platform_admin(&state, &auth.user_id).await?;
    if crate::email::BrevoMailer::from_config(&state.config).is_none() {
        return Err(AppError::Unavailable(
            "le service email des décisions de licence n'est pas configuré".to_string(),
        ));
    }
    if !matches!(req.decision.as_str(), "approve" | "reject") {
        return Err(AppError::BadRequest(
            "décision attendue : approve ou reject".to_string(),
        ));
    }
    if req.note.len() > 1000 {
        return Err(AppError::BadRequest(
            "note de décision trop longue".to_string(),
        ));
    }
    let admin_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let now = Utc::now();
    let mut tx = state.pool.begin().await?;
    let row: Option<RequestRow> = sqlx::query_as(
        "SELECT id, plan_code, contact_name, email, phone, address, store_name, \
         business_activity, nif, stat, requested_devices, device_info, payment_method, \
         payment_reference, payment_status, declared_stores, status, decision_note, \
         store_id, created_at, download_expires_at FROM portal_license_requests \
         WHERE id = $1 FOR UPDATE",
    )
    .bind(request_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(request) = row else {
        return Err(AppError::NotFound("demande introuvable".to_string()));
    };
    if request.status != "pending" {
        return Err(AppError::Conflict(
            "cette demande a déjà été traitée".to_string(),
        ));
    }
    let owner_id: Uuid =
        sqlx::query_scalar("SELECT user_id FROM portal_license_requests WHERE id = $1")
            .bind(request_id)
            .fetch_one(&mut *tx)
            .await?;

    let mut store_id = None;
    if req.decision == "approve" {
        sqlx::query(
            "UPDATE portal_license_requests SET payment_status = 'verified' \
             WHERE id = $1 AND payment_reference <> ''",
        )
        .bind(request_id)
        .execute(&mut *tx)
        .await?;
        let encoded = state
            .config
            .license_signing_key_b64
            .as_ref()
            .ok_or_else(|| {
                AppError::Unavailable(
                    "émission automatique non configurée : clé de signature absente".to_string(),
                )
            })?;
        let secret_vec = base64::engine::general_purpose::STANDARD
            .decode(encoded.expose())
            .map_err(|_| AppError::Internal("clé d'émission invalide".to_string()))?;
        let mut secret: [u8; 32] = secret_vec
            .try_into()
            .map_err(|_| AppError::Internal("clé d'émission invalide".to_string()))?;
        let signing = SigningKey::from_bytes(&secret);
        secret.zeroize();
        let owner_id: Uuid = sqlx::query_scalar(
            "SELECT id FROM account_users WHERE id = (SELECT user_id FROM portal_license_requests WHERE id = $1) \
             AND is_active FOR UPDATE",
        )
        .bind(request_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::Conflict("le compte client est désactivé".to_string()))?;
        #[derive(sqlx::FromRow)]
        struct Plan {
            name: String,
            max_devices: Option<i32>,
        }
        let plan: Option<Plan> = sqlx::query_as(
            "SELECT name, max_devices FROM license_plans \
             WHERE code = $1 AND is_active AND code IN ('standard-2026', 'pro-2026', 'multi-2026')",
        )
        .bind(&request.plan_code)
        .fetch_optional(&mut *tx)
        .await?;
        let plan =
            plan.ok_or_else(|| AppError::Conflict("offre de licence désactivée".to_string()))?;

        let new_store_id = Uuid::new_v4();
        let store_code = generate_store_code();
        sqlx::query(
            "INSERT INTO stores \
             (id, owner_account_id, store_code, name, legal_name, address, country, email, \
               phone, main_currency, timezone, created_at, updated_at, status) \
             VALUES ($1, $2, $3, $4, $4, $5, 'Madagascar', \
               (SELECT email FROM account_users WHERE id = $2), $6, 'MGA', 'Indian/Antananarivo', \
               $7, $7, 'active')",
        )
        .bind(new_store_id)
        .bind(owner_id)
        .bind(&store_code)
        .bind(&request.store_name)
        .bind(&request.address)
        .bind(
            request
                .phone
                .as_deref()
                .map(str::trim)
                .filter(|phone| !phone.is_empty()),
        )
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO user_store_memberships \
             (id, user_id, store_id, role_code, permission_overrides, status, created_at, updated_at) \
             VALUES ($1, $2, $3, 'owner', '{}'::jsonb, 'active', $4, $4)",
        )
        .bind(Uuid::new_v4())
        .bind(owner_id)
        .bind(new_store_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let issued_date = now.date_naive();
        let expires_date = issued_date + Duration::days(365);
        let payload = varotra_core::licensing::LicensePayload {
            product: "VAROTRA".to_string(),
            edition: plan.name,
            license_type: "term".to_string(),
            licensee: request.store_name.clone(),
            install_id: None,
            issued_at: issued_date.format("%Y-%m-%d").to_string(),
            expires_at: Some(expires_date.format("%Y-%m-%d").to_string()),
            features: vec![
                "pos".to_string(),
                "inventory".to_string(),
                "accounting".to_string(),
                "reports".to_string(),
                "sync".to_string(),
            ],
            cloud_plan: Some(request.plan_code.clone()),
        };
        let payload_bytes = serde_json::to_vec(&payload)
            .map_err(|error| AppError::Internal(format!("payload de licence : {error}")))?;
        let signature = signing.sign(&payload_bytes);
        let payload_b64 = base64::engine::general_purpose::STANDARD.encode(&payload_bytes);
        let signature_b64 = base64::engine::general_purpose::STANDARD.encode(signature.to_bytes());
        let token = format!("{payload_b64}.{signature_b64}");
        let file = serde_json::json!({
            "product": "VAROTRA",
            "payloadB64": payload_b64,
            "signature": signature_b64,
            "payload": payload,
        });
        let fingerprint = varotra_core::licensing::token_fingerprint(&token)
            .map_err(|error| AppError::Internal(format!("empreinte de licence : {error}")))?;
        let entitlement_id = Uuid::new_v4();
        let expires_at = expires_date
            .and_hms_opt(23, 59, 59)
            .ok_or_else(|| AppError::Internal("date de licence invalide".to_string()))?
            .and_utc();
        let grace_until = expires_at + Duration::days(state.config.license_grace_days);
        sqlx::query(
            "INSERT INTO cloud_license_claims \
             (license_fingerprint, owner_account_id, plan_code, entitlement_id, claimed_at) \
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(fingerprint)
        .bind(owner_id)
        .bind(&request.plan_code)
        .bind(entitlement_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        let license_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO store_licenses \
             (id, store_id, plan_code, status, issued_at, activated_at, expires_at, grace_until, \
              max_devices, account_entitlement_id, token, payload, signature) \
             VALUES ($1, $2, $3, 'active', $4, $4, $5, $6, $7, $8, $9, $10, $11)",
        )
        .bind(license_id)
        .bind(new_store_id)
        .bind(&request.plan_code)
        .bind(now)
        .bind(expires_at)
        .bind(grace_until)
        .bind(plan.max_devices)
        .bind(entitlement_id)
        .bind(&token)
        .bind(
            serde_json::to_value(&payload)
                .map_err(|error| AppError::Internal(error.to_string()))?,
        )
        .bind(&signature_b64)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO license_history (id, store_license_id, event, detail, actor, occurred_at) \
             VALUES ($1, $2, 'issued', $3, $4, $5)",
        )
        .bind(Uuid::new_v4())
        .bind(license_id)
        .bind(serde_json::json!({
            "source": "license_portal",
            "request_reference": request_reference(request_id),
            "plan": request.plan_code
        }))
        .bind(admin_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE portal_license_requests SET status = 'approved', decision_note = $1, \
             decided_by = $2, decided_at = $3, store_id = $4, store_license_id = $5, \
             license_token = $6, license_file = $7, download_expires_at = NULL, updated_at = $3 \
             WHERE id = $8",
        )
        .bind(req.note.trim())
        .bind(admin_id)
        .bind(now)
        .bind(new_store_id)
        .bind(license_id)
        .bind(token)
        .bind(file)
        .bind(request_id)
        .execute(&mut *tx)
        .await?;
        store_id = Some(new_store_id);
    } else {
        sqlx::query(
            "UPDATE portal_license_requests SET status = 'rejected', decision_note = $1, \
             decided_by = $2, decided_at = $3, updated_at = $3 WHERE id = $4",
        )
        .bind(req.note.trim())
        .bind(admin_id)
        .bind(now)
        .bind(request_id)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "INSERT INTO audit_log (id, actor, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, $3, 'portal_license_request', $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(admin_id)
    .bind(if req.decision == "approve" {
        "platform.license_request_approved"
    } else {
        "platform.license_request_rejected"
    })
    .bind(request_id)
    .bind(serde_json::json!({
        "reference": request_reference(request_id),
        "note": req.note.trim(),
        "store_id": store_id,
    }))
    .execute(&mut *tx)
    .await?;

    let email_subject = if req.decision == "approve" {
        "Facture et confirmation de licence VAROTRA"
    } else {
        "Mise à jour de votre demande de licence VAROTRA"
    };
    let reference = request_reference(request_id);
    let email_html = if req.decision == "approve" {
        let plan: (String, i64, String) =
            sqlx::query_as("SELECT name, price, currency FROM license_plans WHERE code = $1")
                .bind(&request.plan_code)
                .fetch_one(&mut *tx)
                .await?;
        let payment_date = now.format("%d/%m/%Y").to_string();
        format!(
            "<div style=\"font-family:Arial,sans-serif;color:#17263c;max-width:640px;margin:auto\">\
             <img src=\"https://varotra.site/brand/Varotra_wordmark_blue.png\" alt=\"VAROTRA\" style=\"max-width:220px;height:auto\">\
             <h1 style=\"color:#0b1f3a\">Confirmation et facture de licence</h1>\
             <p>Bonjour {}, votre demande de licence VAROTRA a été acceptée. \
             Votre licence est maintenant disponible dans votre espace client.</p>\
             <table style=\"width:100%;border-collapse:collapse\">\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Référence</td><td style=\"padding:8px;border-bottom:1px solid #ddd\"><strong>{}</strong></td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Client</td><td style=\"padding:8px;border-bottom:1px solid #ddd\">{}</td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Établissement</td><td style=\"padding:8px;border-bottom:1px solid #ddd\">{}</td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Adresse</td><td style=\"padding:8px;border-bottom:1px solid #ddd\">{}</td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Offre / type</td><td style=\"padding:8px;border-bottom:1px solid #ddd\">{} — licence annuelle</td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Montant</td><td style=\"padding:8px;border-bottom:1px solid #ddd\"><strong>{} {}</strong></td></tr>\
             <tr><td style=\"padding:8px;border-bottom:1px solid #ddd\">Date de paiement enregistrée</td><td style=\"padding:8px;border-bottom:1px solid #ddd\">{}</td></tr>\
             </table>\
             <p>Le paiement est enregistré à la date d’acceptation de la demande par l’administration, conformément au traitement convenu directement avec VAROTRA.</p>\
             <p>VAROTRA<br>Madagascar<br><a href=\"mailto:contact@varotra.site\">contact@varotra.site</a></p>\
             <p><a href=\"https://varotra.site/?portal=license\" style=\"display:inline-block;background:#ea580c;color:white;padding:12px 18px;text-decoration:none;border-radius:8px\">Accéder à mon espace et télécharger la licence</a></p>\
             <p>{}</p></div>",
            html_escape(&request.contact_name),
            html_escape(&reference),
            html_escape(&request.contact_name),
            html_escape(&request.store_name),
            html_escape(&request.address),
            html_escape(&plan.0),
            plan.1,
            html_escape(&plan.2),
            html_escape(&payment_date),
            html_escape(req.note.trim())
        )
    } else {
        format!(
            "<p>Votre demande <strong>{}</strong> a été refusée.</p>\
             <p>Consultez votre espace client pour voir les informations complémentaires.</p>\
             <p>{}</p><p><a href=\"https://varotra.site/?portal=license\">Ouvrir mon espace VAROTRA</a></p>",
            html_escape(&reference),
            html_escape(req.note.trim())
        )
    };
    mail_outbox::enqueue(&mut tx, &request.email, email_subject, &email_html).await?;
    let approved = req.decision == "approve";
    crate::notifications::enqueue(
        &mut tx,
        owner_id,
        if approved {
            "license_approved"
        } else {
            "license_rejected"
        },
        if approved {
            "Votre demande de licence a été approuvée"
        } else {
            "Votre demande de licence a été refusée"
        },
        &format!(
            "Demande {} : {}",
            reference,
            if approved { "approuvée" } else { "refusée" }
        ),
        &serde_json::json!({
            "tab": if approved { "licenses" } else { "requests" },
            "requestId": request_id
        }),
    )
    .await?;
    tx.commit().await?;

    let payment_status = if req.decision == "approve" && !request.payment_reference.is_empty() {
        "verified".to_string()
    } else {
        request.payment_status.clone()
    };
    Ok(Json(LicenseRequestDto {
        id: request_id.to_string(),
        reference: request_reference(request_id),
        plan_code: request.plan_code,
        contact_name: request.contact_name,
        email: request.email,
        phone: request.phone,
        address: request.address,
        store_name: request.store_name,
        business_activity: request.business_activity,
        nif: request.nif,
        stat: request.stat,
        requested_devices: request.requested_devices,
        device_info: request.device_info,
        payment_method: request.payment_method,
        payment_reference: request.payment_reference,
        payment_status,
        declared_stores: request.declared_stores,
        status: req
            .decision
            .replace("approve", "approved")
            .replace("reject", "rejected"),
        decision_note: Some(req.note),
        store_id: store_id.map(|id| id.to_string()),
        created_at: request.created_at.to_rfc3339(),
        download_expires_at: None,
        download_available: req.decision == "approve",
    }))
}

fn generate_store_code() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let mut rng = rand::rngs::OsRng;
    let suffix: String = (0..5)
        .map(|_| ALPHABET[rng.gen_range(0..ALPHABET.len())] as char)
        .collect();
    format!("VTR-{suffix}")
}

pub async fn admin_users(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<AdminUserDto>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    #[derive(Debug, sqlx::FromRow)]
    struct AdminUserRow {
        id: Uuid,
        full_name: String,
        email: String,
        account_type: String,
        is_active: bool,
        created_at: DateTime<Utc>,
        store_count: i64,
    }
    let rows: Vec<AdminUserRow> = sqlx::query_as(
        "SELECT u.id, u.full_name, u.email, u.account_type, u.is_active, u.created_at, \
         count(DISTINCT s.id) AS store_count FROM account_users u \
         LEFT JOIN stores s ON s.owner_account_id = u.id \
         GROUP BY u.id ORDER BY u.created_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| AdminUserDto {
                id: row.id.to_string(),
                full_name: row.full_name,
                email: row.email,
                account_type: row.account_type,
                is_active: row.is_active,
                created_at: row.created_at.to_rfc3339(),
                store_count: row.store_count,
            })
            .collect(),
    ))
}

pub async fn admin_stores(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<AdminStoreDto>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    #[derive(Debug, sqlx::FromRow)]
    struct Row {
        id: Uuid,
        store_code: String,
        name: String,
        owner_name: String,
        owner_email: String,
        status: String,
        plan_code: Option<String>,
        license_status: Option<String>,
        active_devices: i64,
        max_devices: Option<i32>,
        created_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT s.id, s.store_code, s.name, u.full_name AS owner_name, u.email AS owner_email, \
         s.status, l.plan_code, l.license_status, \
         count(d.id) FILTER (WHERE d.status = 'active') AS active_devices, \
         COALESCE(l.max_devices, p.max_devices) AS max_devices, s.created_at \
         FROM stores s JOIN account_users u ON u.id = s.owner_account_id \
         LEFT JOIN LATERAL ( \
             SELECT sl.plan_code, sl.status AS license_status, sl.max_devices \
             FROM store_licenses sl WHERE sl.store_id = s.id \
             ORDER BY sl.created_at DESC LIMIT 1 \
         ) l ON true \
         LEFT JOIN license_plans p ON p.code = l.plan_code \
         LEFT JOIN devices d ON d.store_id = s.id \
         GROUP BY s.id, u.full_name, u.email, l.plan_code, l.license_status, \
                  l.max_devices, p.max_devices \
         ORDER BY s.created_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| AdminStoreDto {
                id: row.id.to_string(),
                store_code: row.store_code,
                name: row.name,
                owner_name: row.owner_name,
                owner_email: row.owner_email,
                status: row.status,
                plan_code: row.plan_code,
                license_status: row.license_status,
                active_devices: row.active_devices,
                max_devices: row.max_devices,
                created_at: row.created_at.to_rfc3339(),
            })
            .collect(),
    ))
}

pub async fn admin_devices(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<AdminDeviceDto>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    #[derive(Debug, sqlx::FromRow)]
    struct Row {
        id: Uuid,
        store_id: Uuid,
        store_name: String,
        owner_name: String,
        owner_email: String,
        platform: String,
        device_name: String,
        status: String,
        enrolled_at: DateTime<Utc>,
        last_seen_at: Option<DateTime<Utc>>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT d.id, s.id AS store_id, s.name AS store_name, u.full_name AS owner_name, \
         u.email AS owner_email, d.platform, d.device_name, d.status, d.enrolled_at, d.last_seen_at \
         FROM devices d JOIN stores s ON s.id = d.store_id \
         JOIN account_users u ON u.id = s.owner_account_id \
         ORDER BY d.enrolled_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| AdminDeviceDto {
                id: row.id.to_string(),
                store_id: row.store_id.to_string(),
                store_name: row.store_name,
                owner_name: row.owner_name,
                owner_email: row.owner_email,
                platform: row.platform,
                device_name: row.device_name,
                status: row.status,
                enrolled_at: row.enrolled_at.to_rfc3339(),
                last_seen_at: row.last_seen_at.map(|at| at.to_rfc3339()),
            })
            .collect(),
    ))
}

pub async fn admin_alerts(
    State(state): State<AppState>,
    auth: AuthUser,
) -> AppResult<Json<Vec<AdminAlertDto>>> {
    require_platform_admin(&state, &auth.user_id).await?;
    #[derive(Debug, sqlx::FromRow)]
    struct Row {
        owner_email: String,
        plan_name: String,
        quota: String,
        observed: i64,
        allowed: i32,
        detected_at: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "WITH entitlements AS ( \
             SELECT s.owner_account_id, COALESCE(l.account_entitlement_id, l.id) AS entitlement_id, \
                    p.name AS plan_name, p.max_stores, COALESCE(l.max_devices, p.max_devices) AS max_devices \
             FROM store_licenses l JOIN stores s ON s.id = l.store_id \
             JOIN license_plans p ON p.code = l.plan_code \
             WHERE l.status IN ('active', 'expired') \
               AND (l.expires_at IS NULL OR l.expires_at > now() OR l.grace_until > now()) \
             GROUP BY s.owner_account_id, COALESCE(l.account_entitlement_id, l.id), \
                      p.name, p.max_stores, COALESCE(l.max_devices, p.max_devices) \
         ), quota_usage AS ( \
             SELECT e.owner_account_id, e.plan_name, e.max_stores, e.max_devices, \
                    count(DISTINCT s.id) FILTER (WHERE s.status = 'active') AS stores_used, \
                    count(DISTINCT d.id) FILTER (WHERE d.status = 'active') AS devices_used \
             FROM entitlements e JOIN store_licenses l \
               ON COALESCE(l.account_entitlement_id, l.id) = e.entitlement_id \
             JOIN stores s ON s.id = l.store_id \
             LEFT JOIN devices d ON d.store_id = s.id \
             GROUP BY e.owner_account_id, e.entitlement_id, e.plan_name, e.max_stores, e.max_devices \
         ) \
         SELECT u.email AS owner_email, quota_usage.plan_name, 'establishments'::text AS quota, \
                quota_usage.stores_used AS observed, quota_usage.max_stores AS allowed, now() AS detected_at \
         FROM quota_usage JOIN account_users u ON u.id = quota_usage.owner_account_id \
         WHERE quota_usage.stores_used > quota_usage.max_stores \
         UNION ALL \
         SELECT u.email AS owner_email, quota_usage.plan_name, 'devices'::text AS quota, \
                quota_usage.devices_used AS observed, quota_usage.max_devices AS allowed, now() AS detected_at \
         FROM quota_usage JOIN account_users u ON u.id = quota_usage.owner_account_id \
         WHERE quota_usage.max_devices IS NOT NULL AND quota_usage.devices_used > quota_usage.max_devices \
         ORDER BY detected_at DESC LIMIT 10000",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| AdminAlertDto {
                owner_email: row.owner_email,
                plan_name: row.plan_name,
                quota: row.quota,
                observed: row.observed,
                allowed: row.allowed,
                detected_at: row.detected_at.to_rfc3339(),
            })
            .collect(),
    ))
}

pub async fn set_user_status(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(user_id): Path<Uuid>,
    Json(req): Json<UserStatusRequest>,
) -> AppResult<StatusCode> {
    require_platform_admin(&state, &auth.user_id).await?;
    let admin_id = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    if user_id == admin_id && !req.is_active {
        return Err(AppError::BadRequest(
            "un administrateur ne peut pas désactiver son propre compte".to_string(),
        ));
    }
    let mut tx = state.pool.begin().await?;
    let updated =
        sqlx::query("UPDATE account_users SET is_active = $1, updated_at = now() WHERE id = $2")
            .bind(req.is_active)
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::NotFound("compte introuvable".to_string()));
    }
    if !req.is_active {
        sqlx::query(
            "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'platform_admin' \
             WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE stores SET status = 'suspended', updated_at = now() \
             WHERE owner_account_id = $1 AND status = 'active'",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE store_licenses l SET status = 'suspended', updated_at = now() \
             FROM stores s WHERE l.store_id = s.id AND s.owner_account_id = $1 \
               AND l.status IN ('active', 'expired')",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE devices SET status = 'revoked' WHERE user_id = $1 AND status = 'active'",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            "UPDATE stores SET status = 'active', updated_at = now() \
             WHERE owner_account_id = $1 AND status = 'suspended'",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE store_licenses l SET status = 'active', updated_at = now() \
             FROM stores s WHERE l.store_id = s.id AND s.owner_account_id = $1 \
               AND l.status = 'suspended' AND (l.expires_at IS NULL OR l.expires_at > now())",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    }
    crate::notifications::enqueue(
        &mut tx,
        user_id,
        "account_security",
        if req.is_active {
            "Votre compte Varotra a été réactivé"
        } else {
            "Votre compte Varotra a été suspendu"
        },
        if req.is_active {
            "Un administrateur a rétabli l’accès à votre compte."
        } else {
            "Un administrateur a suspendu l’accès à votre compte."
        },
        &serde_json::json!({ "tab": "profile" }),
    )
    .await?;
    sqlx::query(
        "INSERT INTO audit_log (id, actor, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, $3, 'account_user', $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(admin_id)
    .bind(if req.is_active {
        "platform.user_reactivated"
    } else {
        "platform.user_suspended"
    })
    .bind(user_id)
    .bind(serde_json::json!({ "note": req.note.trim() }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use chrono::{Duration, Utc};

    use super::{
        captcha_svg, generate_captcha_answer, glyph_rows, request_reference,
        turnstile_response_is_valid, TurnstileSiteVerifyResponse, Uuid,
    };

    #[test]
    fn turnstile_test_keys_accept_success_without_production_metadata_only_when_enabled() {
        let response = TurnstileSiteVerifyResponse {
            success: true,
            action: None,
            hostname: Some("example.com".to_string()),
        };
        assert!(turnstile_response_is_valid(&response, &[], true));
        assert!(!turnstile_response_is_valid(&response, &[], false));
    }

    #[test]
    fn turnstile_production_responses_require_action_and_allowed_hostname() {
        let origins = vec!["https://varotra.site".to_string()];
        let valid = TurnstileSiteVerifyResponse {
            success: true,
            action: Some("portal_access".to_string()),
            hostname: Some("varotra.site".to_string()),
        };
        assert!(turnstile_response_is_valid(&valid, &origins, false));

        let wrong_hostname = TurnstileSiteVerifyResponse {
            hostname: Some("example.com".to_string()),
            ..valid
        };
        assert!(!turnstile_response_is_valid(
            &wrong_hostname,
            &origins,
            false
        ));
    }

    #[test]
    fn captcha_answers_are_nine_characters_with_letters_and_digits() {
        for _ in 0..100 {
            let answer = generate_captcha_answer();
            assert_eq!(answer.len(), 9);
            assert!(answer.chars().any(|character| character.is_ascii_digit()));
            assert!(answer
                .chars()
                .any(|character| character.is_ascii_uppercase()));
            assert!(answer
                .chars()
                .all(|character| "ABCDEFGHJKMNPQRSTUVWXYZ23456789".contains(character)));
        }
    }

    #[test]
    fn captcha_svg_contains_pixels_not_the_solution_text() {
        let svg = captcha_svg("AB2CDE3FG");
        assert!(svg.starts_with("<svg"));
        assert!(!svg.contains("AB2CDE3FG"));
        assert!(svg.contains("<rect"));
    }

    #[test]
    fn glyphs_exist_for_all_captcha_characters() {
        for character in "ABCDEFGHJKMNPQRSTUVWXYZ23456789".chars() {
            assert!(glyph_rows(character).iter().any(|row| *row != 0));
        }
    }

    #[test]
    fn request_reference_is_short_and_stable() {
        assert_eq!(
            request_reference(Uuid::parse_str("12345678-1234-1234-1234-123456789abc").unwrap()),
            "VTR-LIC-12345678"
        );
    }

    #[test]
    fn approved_license_remains_available_after_its_legacy_download_deadline() {
        let request = super::RequestRow {
            id: Uuid::parse_str("12345678-1234-1234-1234-123456789abc").unwrap(),
            plan_code: "standard-2026".to_string(),
            contact_name: "Client".to_string(),
            email: "client@example.com".to_string(),
            phone: None,
            address: "Antananarivo".to_string(),
            store_name: "Magasin".to_string(),
            business_activity: "Commerce".to_string(),
            nif: String::new(),
            stat: String::new(),
            requested_devices: 1,
            device_info: String::new(),
            payment_method: String::new(),
            payment_reference: String::new(),
            payment_status: "unpaid".to_string(),
            declared_stores: serde_json::json!([]),
            status: "approved".to_string(),
            decision_note: None,
            store_id: None,
            created_at: Utc::now(),
            download_expires_at: Some(Utc::now() - Duration::days(1)),
        };
        assert!(request.into_dto().download_available);
    }
}

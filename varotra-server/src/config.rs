//! Configuration du serveur — lue depuis l'environnement, aucun secret dans le code.
//! Voir `.env.example` à la racine du crate.

use base64::Engine;
use ed25519_dalek::SigningKey;
use std::env;
use std::fmt;
use zeroize::Zeroize;

#[derive(Clone)]
pub struct SecretString(String);

impl SecretString {
    fn new(value: String) -> Self {
        Self(value)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("SecretString([REDACTED])")
    }
}

impl Drop for SecretString {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    /// URL PostgreSQL (ex. `postgres://varotra:motdepasse@localhost:5432/varotra`).
    pub database_url: String,
    /// Adresse d'écoute HTTP (ex. `0.0.0.0:8080`).
    pub bind_addr: String,
    /// Secret HMAC des JWT — obligatoire, 32 caractères minimum.
    pub jwt_secret: String,
    /// Durée des jetons d'accès, en secondes (15 min par défaut — doc d'architecture, sécurité serveur).
    pub access_ttl_secs: i64,
    /// Durée des refresh tokens, en secondes (30 jours par défaut).
    pub refresh_ttl_secs: i64,
    /// Période de grâce des licences en jours (doc §9.2 — par défaut 7).
    pub license_grace_days: i64,
    /// Origines navigateur autorisées (app.varotra.site, www.varotra.site).
    pub allowed_origins: Vec<String>,
    pub firebase_web_api_key: Option<String>,
    pub firebase_service_account_json: Option<SecretString>,
    pub cloudflare_turnstile_secret_key: Option<SecretString>,
    pub brevo_api_key: Option<String>,
    pub brevo_sender_email: Option<String>,
    pub brevo_sender_name: String,
    pub support_email: String,
    pub platform_admin_emails: Vec<String>,
    pub license_signing_key_b64: Option<SecretString>,
    pub b2_key_id: Option<String>,
    pub b2_application_key: Option<String>,
    pub b2_bucket_id: Option<String>,
    pub b2_bucket_name: Option<String>,
    pub swagger_enabled: bool,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("VAROTRA_DATABASE_URL").map_err(|_| {
            "VAROTRA_DATABASE_URL manquante (ex. postgres://varotra:…@localhost:5432/varotra)"
                .to_string()
        })?;
        let jwt_secret = env::var("VAROTRA_JWT_SECRET").map_err(|_| {
            "VAROTRA_JWT_SECRET manquante — générer avec : openssl rand -base64 48".to_string()
        })?;
        if jwt_secret.len() < 32 {
            return Err("VAROTRA_JWT_SECRET doit contenir au moins 32 caractères".to_string());
        }
        let allowed_origins = parse_csv("VAROTRA_ALLOWED_ORIGINS");
        if allowed_origins.is_empty() {
            return Err("VAROTRA_ALLOWED_ORIGINS est obligatoire".to_string());
        }
        for origin in &allowed_origins {
            let url = reqwest::Url::parse(origin)
                .map_err(|_| format!("origine CORS invalide : {origin}"))?;
            if !matches!(url.scheme(), "https" | "http")
                || url.path() != "/"
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(format!("origine CORS invalide : {origin}"));
            }
        }
        let brevo_api_key = optional_env("BREVO_API_KEY");
        let brevo_sender_email = optional_env("BREVO_SENDER_EMAIL");
        if brevo_api_key.is_some() != brevo_sender_email.is_some() {
            return Err(
                "BREVO_API_KEY et BREVO_SENDER_EMAIL doivent être définis ensemble".to_string(),
            );
        }
        let platform_admin_emails = parse_csv("VAROTRA_PLATFORM_ADMIN_EMAILS")
            .into_iter()
            .map(|email| email.to_ascii_lowercase())
            .collect();
        let license_signing_key_b64 = optional_env("VAROTRA_LICENSE_SIGNING_KEY_B64");
        let firebase_web_api_key = optional_env("FIREBASE_WEB_API_KEY");
        let firebase_service_account_json =
            optional_env("FIREBASE_SERVICE_ACCOUNT_JSON").map(SecretString::new);
        if let Some(service_account) = &firebase_service_account_json {
            let value: serde_json::Value =
                serde_json::from_str(service_account.expose()).map_err(|_| {
                    "FIREBASE_SERVICE_ACCOUNT_JSON doit être un JSON valide".to_string()
                })?;
            for key in ["project_id", "client_email", "private_key"] {
                if value.get(key).and_then(serde_json::Value::as_str).is_none() {
                    return Err(format!("FIREBASE_SERVICE_ACCOUNT_JSON doit contenir {key}"));
                }
            }
        }
        let cloudflare_turnstile_secret_key =
            optional_env("CLOUDFLARE_TURNSTILE_SECRET_KEY").map(SecretString::new);
        if let Some(encoded) = &license_signing_key_b64 {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .map_err(|_| "VAROTRA_LICENSE_SIGNING_KEY_B64 invalide".to_string())?;
            let mut secret: [u8; 32] = bytes.try_into().map_err(|_| {
                "VAROTRA_LICENSE_SIGNING_KEY_B64 doit encoder 32 octets".to_string()
            })?;
            let signing = SigningKey::from_bytes(&secret);
            secret.zeroize();
            let embedded = base64::engine::general_purpose::STANDARD
                .decode(varotra_core::LICENSE_PUBLIC_KEY_B64)
                .map_err(|_| "clé publique intégrée invalide".to_string())?;
            if signing.verifying_key().as_bytes().as_slice() != embedded.as_slice() {
                return Err(
                    "la clé privée d'émission ne correspond pas à la clé publique intégrée"
                        .to_string(),
                );
            }
        }
        let b2_key_id = optional_env("B2_KEY_ID");
        let b2_application_key = optional_env("B2_APPLICATION_KEY");
        let b2_bucket_id = optional_env("B2_BUCKET_ID");
        let b2_bucket_name = optional_env("B2_BUCKET_NAME");
        if [
            b2_key_id.as_ref(),
            b2_application_key.as_ref(),
            b2_bucket_id.as_ref(),
            b2_bucket_name.as_ref(),
        ]
        .iter()
        .any(|value| value.is_none())
            && [
                b2_key_id.as_ref(),
                b2_application_key.as_ref(),
                b2_bucket_id.as_ref(),
                b2_bucket_name.as_ref(),
            ]
            .iter()
            .any(|value| value.is_some())
        {
            return Err("B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET_ID et B2_BUCKET_NAME doivent être définis ensemble".to_string());
        }
        Ok(Self {
            database_url,
            bind_addr: bind_addr_from_env(),
            jwt_secret,
            access_ttl_secs: parse_env_i64("VAROTRA_ACCESS_TTL_SECS", 900),
            refresh_ttl_secs: parse_env_i64("VAROTRA_REFRESH_TTL_SECS", 30 * 24 * 3600),
            license_grace_days: parse_env_i64("VAROTRA_LICENSE_GRACE_DAYS", 7),
            allowed_origins,
            firebase_web_api_key,
            firebase_service_account_json,
            cloudflare_turnstile_secret_key,
            brevo_api_key,
            brevo_sender_email,
            brevo_sender_name: env::var("BREVO_SENDER_NAME")
                .unwrap_or_else(|_| "VAROTRA".to_string()),
            support_email: env::var("VAROTRA_SUPPORT_EMAIL")
                .unwrap_or_else(|_| "contact@varotra.site".to_string()),
            platform_admin_emails,
            license_signing_key_b64: license_signing_key_b64.map(SecretString::new),
            b2_key_id,
            b2_application_key,
            b2_bucket_id,
            b2_bucket_name,
            swagger_enabled: parse_bool("VAROTRA_SWAGGER_ENABLED", false),
        })
    }
}

fn bind_addr_from_env() -> String {
    match env::var("PORT") {
        Ok(port) if port.trim().parse::<u16>().is_ok() => format!("0.0.0.0:{port}"),
        _ => {
            if let Ok(bind_addr) = env::var("VAROTRA_BIND_ADDR") {
                if !bind_addr.trim().is_empty() {
                    return bind_addr;
                }
            }
            "0.0.0.0:8080".to_string()
        }
    }
}

fn optional_env(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn parse_csv(key: &str) -> Vec<String> {
    env::var(key)
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect()
}

fn parse_bool(key: &str, default: bool) -> bool {
    env::var(key)
        .ok()
        .and_then(|value| match value.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" => Some(true),
            "false" | "0" | "no" => Some(false),
            _ => None,
        })
        .unwrap_or(default)
}

fn parse_env_i64(key: &str, default: i64) -> i64 {
    env::var(key)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_trop_court_rejete() {
        env::set_var("VAROTRA_DATABASE_URL", "postgres://localhost/test");
        env::set_var("VAROTRA_JWT_SECRET", "court");
        let err = Config::from_env().unwrap_err();
        assert!(err.contains("32 caractères"));
        env::remove_var("VAROTRA_DATABASE_URL");
        env::remove_var("VAROTRA_JWT_SECRET");
    }

    #[test]
    fn port_render_est_utilise_quand_bind_absent() {
        env::remove_var("VAROTRA_BIND_ADDR");
        env::set_var("PORT", "10000");
        assert_eq!(bind_addr_from_env(), "0.0.0.0:10000");
        env::remove_var("PORT");
    }

    #[test]
    fn port_render_prioritaire_sur_bind() {
        env::set_var("VAROTRA_BIND_ADDR", "127.0.0.1:8080");
        env::set_var("PORT", "10001");
        assert_eq!(bind_addr_from_env(), "0.0.0.0:10001");
        env::remove_var("PORT");
        env::remove_var("VAROTRA_BIND_ADDR");
    }

    #[test]
    fn secret_string_ne_se_revele_pas_dans_debug() {
        assert_eq!(
            format!("{:?}", SecretString::new("secret-de-test".to_string())),
            "SecretString([REDACTED])"
        );
    }
}

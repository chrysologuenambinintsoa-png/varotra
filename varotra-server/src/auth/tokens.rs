//! Jetons JWT (HS256) : accès 15 min + refresh avec rotation (doc d'architecture :
//! « JWT court + refresh token révocable, sessions persistées »).
//! Les refresh tokens sont des chaînes opaques aléatoires : seule leur empreinte
//! SHA-256 est stockée (`device_sessions.refresh_token_hash`).

use crate::error::{AppError, AppResult};
use chrono::Utc;
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const TOKEN_TYPE_ACCESS: &str = "access";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    /// Identifiant du compte (`account_users.id`).
    pub sub: String,
    /// Type de jeton : `access` ou `refresh`.
    pub typ: String,
    /// Émis à (epoch secondes).
    pub iat: i64,
    /// Expire à (epoch secondes, validé strictement — leeway 0).
    pub exp: i64,
    /// Magasin actif (optionnel — sélection de caisse, doc §11).
    pub store_id: Option<String>,
}

/// Encode des claims en JWT signé HS256.
pub fn encode_token(secret: &str, claims: &Claims) -> Result<String, jsonwebtoken::errors::Error> {
    encode(
        &Header::new(Algorithm::HS256),
        claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
}

/// Décode et valide un JWT (signature + expiration, leeway 0).
pub fn decode_token(secret: &str, token: &str) -> Result<Claims, jsonwebtoken::errors::Error> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.leeway = 0;
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .map(|d| d.claims)
}

/// Génère un JWT d'accès (type `access`).
pub fn new_access_token(
    secret: &str,
    user_id: &str,
    store_id: Option<String>,
    ttl_secs: i64,
) -> AppResult<String> {
    Ok(encode_token(
        secret,
        &claims_for(user_id, TOKEN_TYPE_ACCESS, store_id, ttl_secs),
    )?)
}

fn claims_for(user_id: &str, typ: &str, store_id: Option<String>, ttl_secs: i64) -> Claims {
    let now = Utc::now().timestamp();
    Claims {
        sub: user_id.to_string(),
        typ: typ.to_string(),
        iat: now,
        exp: now + ttl_secs,
        store_id,
    }
}

/// Refresh token opaque : 32 octets aléatoires en hexadécimal (64 caractères).
pub fn generate_refresh_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill(&mut bytes);
    hex::encode(bytes)
}

/// Empreinte SHA-256 d'un refresh token — ce qui est persisté, jamais le jeton brut.
pub fn hash_refresh_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

/// Vérifie un jeton d'accès : signature, expiration, puis type `access`
/// (un refresh token ne doit jamais ouvrir une route métier).
pub fn verify_access_token(secret: &str, token: &str) -> AppResult<Claims> {
    let claims = decode_token(secret, token)
        .map_err(|_| AppError::Unauthorized("jeton invalide ou expiré".to_string()))?;
    if claims.typ != TOKEN_TYPE_ACCESS {
        return Err(AppError::Unauthorized("type de jeton invalide".to_string()));
    }
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "secret-de-test-0123456789abcdef0123456789abcdef";

    #[test]
    fn cycle_complet_jetons() {
        let access = new_access_token(SECRET, "user-1", Some("store-1".into()), 900).unwrap();
        let claims = verify_access_token(SECRET, &access).unwrap();
        assert_eq!(claims.sub, "user-1");
        assert_eq!(claims.typ, TOKEN_TYPE_ACCESS);
        assert_eq!(claims.store_id.as_deref(), Some("store-1"));

        // Un jeton de type "refresh" (fabriqué ici) est décodable mais jamais
        // accepté comme jeton d'accès : les refresh tokens réels sont opaques.
        let refresh_claims = claims_for("user-1", "refresh", None, 2_592_000);
        assert_eq!(refresh_claims.typ, "refresh");
        assert!(refresh_claims.exp - refresh_claims.iat == 2_592_000);
    }

    #[test]
    fn expirations_strictes() {
        let expired = claims_for("user-1", TOKEN_TYPE_ACCESS, None, -10);
        let token = encode_token(SECRET, &expired).unwrap();
        assert!(decode_token(SECRET, &token).is_err());
        assert!(verify_access_token(SECRET, &token).is_err());
    }

    #[test]
    fn mauvais_signature_rejetee() {
        let access = new_access_token(SECRET, "user-1", None, 900).unwrap();
        assert!(decode_token("autre-secret-0123456789abcdef0123456789ab", &access).is_err());
    }

    #[test]
    fn refresh_ne_passe_pas_pour_access() {
        let refresh =
            encode_token(SECRET, &claims_for("user-1", "refresh", None, 2_592_000)).unwrap();
        assert!(verify_access_token(SECRET, &refresh).is_err());
    }

    #[test]
    fn refresh_tokens_opaques_et_hashes() {
        let a = generate_refresh_token();
        let b = generate_refresh_token();
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert_eq!(hash_refresh_token(&a), hash_refresh_token(&a));
        assert_ne!(hash_refresh_token(&a), hash_refresh_token(&b));
    }
}

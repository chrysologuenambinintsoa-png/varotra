//! Hachage des mots de passe — Argon2id, même primitive que le client
//! (`varotra-core/src/services/auth.rs`) pour des comptes centraux homogènes.

use argon2::password_hash::{
    rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::Argon2;

/// Hache un mot de passe (sel aléatoire, format PHC).
pub fn hash_password(plain: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(plain.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("hachage : {e}"))
}

/// Vérifie un mot de passe contre un hash PHC ; false si le hash est illisible.
pub fn verify_password(plain: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(plain.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_et_verification() {
        let h = hash_password("Pa$$w0rd-Tr0p-L0ngue").unwrap();
        assert!(h.starts_with("$argon2id$"));
        assert!(verify_password("Pa$$w0rd-Tr0p-L0ngue", &h));
        assert!(!verify_password("mauvais-mot-de-passe", &h));
    }

    #[test]
    fn hash_invalides_rejetes() {
        assert!(!verify_password("x", "pas-un-hash"));
        assert!(!verify_password(
            "x",
            "$argon2id$v=19$m=19456,t=2,p=1$c2FsdGVk$"
        ));
    }

    #[test]
    fn sels_uniques() {
        let a = hash_password("identique").unwrap();
        let b = hash_password("identique").unwrap();
        assert_ne!(a, b);
    }
}

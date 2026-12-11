//! varotra-core — logique métier, persistance SQLite, sécurité et comptabilité de VAROTRA.
//! Ce crate ne dépend d'aucune interface utilisateur : séparation stricte
//! entre interface (src/), logique métier (ici) et persistance (SQLite).

pub mod errors;
pub mod money;
pub mod util;
pub mod db;
pub mod models;
pub mod audit;
pub mod licensing;
pub mod webauthn;

pub mod services {
    pub mod settings;
    pub mod store;
    pub mod auth;
    pub mod catalog;
    pub mod inventory;
    pub mod partners;
    pub mod purchasing;
    pub mod sales;
    pub mod cash;
    pub mod finance;
    pub mod accounting;
    pub mod reports;
    pub mod backup;
    pub mod maintenance;
    pub mod pdf;
    pub mod demo;
}

pub use errors::CoreError;

/// Clé publique Ed25519 intégrée au logiciel (base64, 32 octets).
/// La clé privée correspondante reste hors ligne et ne doit jamais être distribuée.
pub const LICENSE_PUBLIC_KEY_B64: &str = "jiskLwc2FIp1cKxSsRMOVcOMJRiEdS3aWZln19sVZEA=";

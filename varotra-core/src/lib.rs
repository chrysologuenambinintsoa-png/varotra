//! varotra-core — logique métier, persistance SQLite, sécurité et comptabilité de VAROTRA.
//! Ce crate ne dépend d'aucune interface utilisateur : séparation stricte
//! entre interface (src/), logique métier (ici) et persistance (SQLite).

pub mod audit;
pub mod db;
pub mod errors;
pub mod licensing;
pub mod models;
pub mod util;

/// Arithmétique monétaire exacte — extraite dans le crate `varotra-money`
/// (Phase 2, doc d'architecture §21.2) pour être partagée avec le serveur central.
/// Ré-export sans rupture : `varotra_core::money::*` reste valide pour src-tauri.
pub use varotra_money as money;

pub mod services {
    pub mod accounting;
    pub mod auth;
    pub mod backup;
    pub mod cash;
    pub mod catalog;
    pub mod demo;
    pub mod finance;
    pub mod inventory;
    pub mod maintenance;
    pub mod partners;
    pub mod pdf;
    pub mod purchasing;
    pub mod reports;
    pub mod sales;
    pub mod settings;
    pub mod store;
    pub mod sync;
}

pub use errors::CoreError;

/// Clé publique Ed25519 intégrée au logiciel (base64, 32 octets).
/// La clé privée correspondante reste hors ligne et ne doit jamais être distribuée.
pub const LICENSE_PUBLIC_KEY_B64: &str = "AR9PK2Ia/K/PnZKj0IdHeeh1dHbwMk5m7QcnIlQ2sCM=";

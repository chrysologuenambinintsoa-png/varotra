//! Bibliothèque du serveur central VAROTRA — exposition publique des modules
//! pour les tests d'intégration bout-en-bout (`tests/integration_pg.rs`) et les
//! futurs consumers (worker de tâches différées).
//! Le binaire `main.rs` ne conserve que le démarrage (config, pool, écoute).

pub mod audit;
pub mod auth;
pub mod config;
pub mod email;
pub mod error;
pub mod mail_outbox;
pub mod notifications;
pub mod openapi;
pub mod push;
pub mod rbac;
pub mod router;
pub mod routes;
pub mod state;
pub mod storage;
pub mod sync_rules;

/// Migrations embarquées, exposées pour les tests d'intégration
/// (`sqlx::migrate!` ne supporte pas les chemins relatifs hors du crate).
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!();

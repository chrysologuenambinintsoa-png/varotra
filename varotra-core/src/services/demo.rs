//! Chargement volontaire de l'environnement de démonstration.
//! Jamais injecté automatiquement : appelé uniquement depuis Paramètres →
//! Maintenance, ou coché explicitement dans l'assistant de configuration.

use crate::errors::{CoreError, CoreResult};
use crate::util;
use rusqlite::Connection;

pub fn load_demo_data(conn: &Connection, user_id: &str) -> CoreResult<serde_json::Value> {
    let store_exists: i64 = conn.query_row("SELECT COUNT(*) FROM stores", [], |r| r.get(0))?;
    if store_exists == 0 {
        return Err(CoreError::Invalid(
            "configurez d'abord le magasin (assistant de configuration)".into(),
        ));
    }
    let already: i64 = conn.query_row(
        "SELECT COUNT(*) FROM products WHERE id LIKE 'demo_p%'",
        [],
        |r| r.get(0),
    )?;
    if already > 0 {
        return Err(CoreError::Conflict(
            "les données de démonstration sont déjà chargées".into(),
        ));
    }
    let warehouse_id: String = conn
        .query_row(
            "SELECT id FROM warehouses WHERE is_default=1 LIMIT 1",
            [],
            |r| r.get(0),
        )
        .map_err(|_| CoreError::NotFound("entrepôt par défaut".into()))?;
    crate::db::load_demo_seed(conn, &warehouse_id, user_id)?;
    let products: i64 = conn.query_row(
        "SELECT COUNT(*) FROM products WHERE id LIKE 'demo_p%'",
        [],
        |r| r.get(0),
    )?;
    crate::audit::log(
        conn,
        Some(user_id),
        Some(user_id),
        "demo.loaded",
        "system",
        None,
        None,
        Some(&serde_json::json!({"products": products})),
    );
    Ok(serde_json::json!({ "products": products }))
}

/// Marqueur de version (utile au diagnostic).
pub fn build_stamp() -> String {
    util::now_iso()
}

//! Journal d'audit — trace toutes les actions sensibles.

use rusqlite::Connection;

#[allow(clippy::too_many_arguments)] // colonnes de la table audit_log, en ordre
pub fn log(
    conn: &Connection,
    user_id: Option<&str>,
    username: Option<&str>,
    action: &str,
    module: &str,
    entity_type: Option<&str>,
    entity_id: Option<&str>,
    details: Option<&serde_json::Value>,
) {
    let id = crate::util::new_id();
    let now = crate::util::now_iso();
    let details_json = details.map(|d| d.to_string());
    let _ = conn.execute(
        "INSERT INTO audit_logs (id, user_id, username, action, module, entity_type, entity_id, details, occurred_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        rusqlite::params![id, user_id, username, action, module, entity_type, entity_id, details_json, now],
    );
}

pub fn notify(
    conn: &Connection,
    level: &str,
    title: &str,
    message: &str,
    module: &str,
    entity_id: Option<&str>,
) {
    let id = crate::util::new_id();
    let _ = conn.execute(
        "INSERT INTO notifications (id, level, title, message, module, entity_id, is_read, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,0,?7)",
        rusqlite::params![id, level, title, message, module, entity_id, crate::util::now_iso()],
    );
}

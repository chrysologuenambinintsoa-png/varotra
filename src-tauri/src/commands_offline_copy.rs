//! Persistent, read-only local copies used by the multi-store admin dashboard.

use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use tauri::State;
use varotra_core::services::auth;

type R<T> = Result<T, String>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineCopyEvent {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub operation: String,
    pub payload: Value,
    pub row_version: Option<i64>,
    pub occurred_at: String,
    pub server_seq: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfflineCopyStore {
    store_id: String,
    store_name: String,
    cursor: i64,
    entity_count: i64,
    last_synced_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfflineCopyEntity {
    entity_type: String,
    entity_id: String,
    payload: Value,
    row_version: Option<i64>,
    occurred_at: String,
    server_seq: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfflineCopyEntityType {
    entity_type: String,
    count: i64,
}

fn copy_db_path(state: &AppState) -> std::path::PathBuf {
    state.data_dir.join("offline-store-copies.db")
}

fn open_copy_db(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS offline_copy_stores (
             store_id TEXT PRIMARY KEY,
             store_name TEXT NOT NULL,
             cursor INTEGER NOT NULL DEFAULT 0,
             last_synced_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS offline_copy_entities (
             store_id TEXT NOT NULL REFERENCES offline_copy_stores(store_id) ON DELETE CASCADE,
             entity_type TEXT NOT NULL,
             entity_id TEXT NOT NULL,
             operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
             payload TEXT NOT NULL,
             row_version INTEGER,
             occurred_at TEXT NOT NULL,
             server_seq INTEGER NOT NULL,
             PRIMARY KEY (store_id, entity_type, entity_id)
         );
         CREATE INDEX IF NOT EXISTS idx_offline_copy_entities_type
             ON offline_copy_entities(store_id, entity_type, entity_id);",
    )?;
    Ok(conn)
}

fn apply_batch(
    path: &Path,
    store_id: &str,
    store_name: &str,
    events: &[OfflineCopyEvent],
    next_cursor: i64,
) -> rusqlite::Result<()> {
    if uuid::Uuid::parse_str(store_id).is_err() {
        return Err(rusqlite::Error::InvalidParameterName("store_id".into()));
    }
    if next_cursor < 0 {
        return Err(rusqlite::Error::InvalidParameterName("next_cursor".into()));
    }
    for event in events {
        if uuid::Uuid::parse_str(&event.id).is_err()
            || event.entity_type.trim().is_empty()
            || event.entity_id.trim().is_empty()
            || !matches!(event.operation.as_str(), "upsert" | "delete" | "compensate")
            || event.server_seq <= 0
            || event.server_seq > next_cursor
            || !event.payload.is_object()
        {
            return Err(rusqlite::Error::InvalidParameterName(
                "invalid offline sync event".into(),
            ));
        }
    }

    let mut conn = open_copy_db(path)?;
    let tx = conn.transaction()?;
    let current_cursor: Option<i64> = tx
        .query_row(
            "SELECT cursor FROM offline_copy_stores WHERE store_id = ?1",
            [store_id],
            |row| row.get(0),
        )
        .optional()?;
    if current_cursor.is_some_and(|cursor| next_cursor < cursor) {
        return Err(rusqlite::Error::InvalidParameterName(
            "offline copy cursor cannot move backwards".into(),
        ));
    }
    tx.execute(
        "INSERT INTO offline_copy_stores (store_id, store_name, cursor, last_synced_at) \
         VALUES (?1, ?2, 0, datetime('now')) \
         ON CONFLICT(store_id) DO UPDATE SET store_name = excluded.store_name",
        params![store_id, store_name],
    )?;

    for event in events {
        let current: Option<(Option<i64>, i64)> = tx
            .query_row(
                "SELECT row_version, server_seq FROM offline_copy_entities \
             WHERE store_id = ?1 AND entity_type = ?2 AND entity_id = ?3",
                params![store_id, event.entity_type, event.entity_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let should_apply = match current {
            None => true,
            Some((Some(old_version), old_seq)) => event.row_version.is_some_and(|version| {
                version > old_version || (version == old_version && event.server_seq > old_seq)
            }),
            Some((None, old_seq)) => event.row_version.is_some() || event.server_seq > old_seq,
        };
        if !should_apply {
            continue;
        }
        let operation = if event.operation == "delete" {
            "delete"
        } else {
            "upsert"
        };
        tx.execute(
            "INSERT INTO offline_copy_entities \
             (store_id, entity_type, entity_id, operation, payload, row_version, occurred_at, server_seq) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
             ON CONFLICT(store_id, entity_type, entity_id) DO UPDATE SET \
                 operation = excluded.operation, payload = excluded.payload, \
                 row_version = excluded.row_version, occurred_at = excluded.occurred_at, \
                 server_seq = excluded.server_seq",
            params![
                store_id,
                event.entity_type,
                event.entity_id,
                operation,
                event.payload.to_string(),
                event.row_version,
                event.occurred_at,
                event.server_seq,
            ],
        )?;
    }
    tx.execute(
        "UPDATE offline_copy_stores SET cursor = ?1, last_synced_at = datetime('now') WHERE store_id = ?2",
        params![next_cursor, store_id],
    )?;
    tx.commit()
}

fn authorize(state: &State<AppState>, token: &str) -> R<()> {
    let auth_ctx = state.session(token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(|error| error.to_string())
}

#[tauri::command]
pub fn offline_store_copy_apply(
    state: State<AppState>,
    token: String,
    store_id: String,
    store_name: String,
    events: Vec<OfflineCopyEvent>,
    next_cursor: i64,
) -> R<()> {
    authorize(&state, &token)?;
    std::fs::create_dir_all(&state.data_dir).map_err(|error| error.to_string())?;
    apply_batch(
        &copy_db_path(&state),
        &store_id,
        &store_name,
        &events,
        next_cursor,
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn offline_store_copies_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    authorize(&state, &token)?;
    let path = copy_db_path(&state);
    if !path.exists() {
        return Ok(serde_json::json!([]));
    }
    let conn = open_copy_db(&path).map_err(|error| error.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT s.store_id, s.store_name, s.cursor, \
                (SELECT count(*) FROM offline_copy_entities e \
                 WHERE e.store_id = s.store_id AND e.operation = 'upsert'), \
                s.last_synced_at \
         FROM offline_copy_stores s ORDER BY s.store_name COLLATE NOCASE",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(OfflineCopyStore {
                store_id: row.get(0)?,
                store_name: row.get(1)?,
                cursor: row.get(2)?,
                entity_count: row.get(3)?,
                last_synced_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    let stores = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    serde_json::to_value(stores).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn offline_store_copy_entities(
    state: State<AppState>,
    token: String,
    store_id: String,
    entity_type: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
) -> R<serde_json::Value> {
    authorize(&state, &token)?;
    if uuid::Uuid::parse_str(&store_id).is_err() {
        return Err("INVALID|identifiant de magasin invalide".into());
    }
    let path = copy_db_path(&state);
    if !path.exists() {
        return Ok(serde_json::json!([]));
    }
    let conn = open_copy_db(&path).map_err(|error| error.to_string())?;
    let limit = limit.unwrap_or(100).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    let mut stmt = conn
        .prepare(
            "SELECT entity_type, entity_id, payload, row_version, occurred_at, server_seq \
         FROM offline_copy_entities \
         WHERE store_id = ?1 AND operation = 'upsert' \
           AND (?2 IS NULL OR entity_type = ?2) \
         ORDER BY entity_type, entity_id LIMIT ?3 OFFSET ?4",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(params![store_id, entity_type, limit, offset], |row| {
            let payload: String = row.get(2)?;
            let payload = serde_json::from_str(&payload).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    2,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            Ok(OfflineCopyEntity {
                entity_type: row.get(0)?,
                entity_id: row.get(1)?,
                payload,
                row_version: row.get(3)?,
                occurred_at: row.get(4)?,
                server_seq: row.get(5)?,
            })
        })
        .map_err(|error| error.to_string())?;
    let entities = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    serde_json::to_value(entities).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn offline_store_copy_types(
    state: State<AppState>,
    token: String,
    store_id: String,
) -> R<serde_json::Value> {
    authorize(&state, &token)?;
    if uuid::Uuid::parse_str(&store_id).is_err() {
        return Err("INVALID|identifiant de magasin invalide".into());
    }
    let path = copy_db_path(&state);
    if !path.exists() {
        return Ok(serde_json::json!([]));
    }
    let conn = open_copy_db(&path).map_err(|error| error.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT entity_type, count(*) FROM offline_copy_entities \
         WHERE store_id = ?1 AND operation = 'upsert' \
         GROUP BY entity_type ORDER BY entity_type",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([store_id], |row| {
            Ok(OfflineCopyEntityType {
                entity_type: row.get(0)?,
                count: row.get(1)?,
            })
        })
        .map_err(|error| error.to_string())?;
    let types = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    serde_json::to_value(types).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_db_path() -> std::path::PathBuf {
        let name = format!(
            "varotra-offline-copy-{}-{}.db",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        std::env::temp_dir().join(name)
    }

    fn event(
        id: &str,
        version: Option<i64>,
        seq: i64,
        operation: &str,
        name: &str,
    ) -> OfflineCopyEvent {
        OfflineCopyEvent {
            id: id.into(),
            entity_type: "products".into(),
            entity_id: "product-1".into(),
            operation: operation.into(),
            payload: serde_json::json!({"name": name}),
            row_version: version,
            occurred_at: "2026-12-13T00:00:00Z".into(),
            server_seq: seq,
        }
    }

    #[test]
    fn offline_copy_keeps_latest_version_and_separate_store_cursors() {
        let path = temp_db_path();
        let store_a = "00000000-0000-0000-0000-000000000001";
        let store_b = "00000000-0000-0000-0000-000000000002";
        apply_batch(
            &path,
            store_a,
            "Magasin A",
            &[event(
                "00000000-0000-0000-0000-000000000011",
                Some(2),
                2,
                "upsert",
                "Nouveau",
            )],
            2,
        )
        .unwrap();
        apply_batch(
            &path,
            store_a,
            "Magasin A",
            &[event(
                "00000000-0000-0000-0000-000000000010",
                Some(1),
                1,
                "upsert",
                "Ancien",
            )],
            2,
        )
        .unwrap();
        apply_batch(
            &path,
            store_b,
            "Magasin B",
            &[event(
                "00000000-0000-0000-0000-000000000012",
                Some(1),
                1,
                "upsert",
                "Autre magasin",
            )],
            1,
        )
        .unwrap();

        let conn = open_copy_db(&path).unwrap();
        let (payload, cursor): (String, i64) = conn
            .query_row(
                "SELECT e.payload, s.cursor FROM offline_copy_entities e \
             JOIN offline_copy_stores s USING(store_id) \
             WHERE e.store_id=?1 AND e.entity_id='product-1'",
                [store_a],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&payload).unwrap()["name"],
            "Nouveau"
        );
        assert_eq!(cursor, 2);
        let distinct_stores: i64 = conn
            .query_row("SELECT count(*) FROM offline_copy_stores", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(distinct_stores, 2);
        drop(conn);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
    }
}

//! Sauvegarde et restauration 100 % locales : VACUUM INTO, empreinte SHA-256,
//! historique, vérification d'intégrité. La destination est choisie par
//! l'utilisateur (disque externe, clé USB...).

use crate::errors::{CoreError, CoreResult};
use crate::util;
use rusqlite::Connection;
use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub created_at: String,
}

fn sha256_file(path: &str) -> CoreResult<String> {
    let mut file =
        std::fs::File::open(path).map_err(|e| CoreError::Backup(format!("lecture : {e}")))?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).map_err(|e| CoreError::Backup(format!("copie : {e}")))?;
    Ok(hex::encode(hasher.finalize()))
}

/// Crée une sauvegarde cohérente dans le dossier choisi.
pub fn create_backup(
    conn: &Connection,
    dest_dir: &str,
    kind: &str,
    app_version: &str,
) -> CoreResult<BackupInfo> {
    std::fs::create_dir_all(dest_dir).map_err(|e| CoreError::Backup(format!("dossier : {e}")))?;
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S").to_string();
    let path = format!(
        "{}{}VAROTRA-Backup-{}.db",
        dest_dir.trim_end_matches(['/', '\\']),
        std::path::MAIN_SEPARATOR,
        stamp
    );
    if std::path::Path::new(&path).exists() {
        return Err(CoreError::Backup(
            "un fichier de même nom existe déjà".into(),
        ));
    }
    conn.execute(&format!("VACUUM INTO '{}'", path.replace('\'', "''")), [])
        .map_err(|e| CoreError::Backup(format!("VACUUM INTO : {e}")))?;
    let size = std::fs::metadata(&path)
        .map(|m| m.len() as i64)
        .unwrap_or(0);
    let sha = sha256_file(&path)?;
    let now = util::now_iso();
    conn.execute(
        "INSERT INTO backup_history (id, path, size_bytes, sha256, kind, app_version, verified, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,1,?7)",
        rusqlite::params![util::new_id(), path, size, sha, kind, app_version, now],
    )?;
    Ok(BackupInfo {
        path,
        size_bytes: size,
        sha256: sha,
        created_at: now,
    })
}

pub fn list_backups(conn: &Connection) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT path, size_bytes, sha256, kind, app_version, verified, created_at
         FROM backup_history ORDER BY created_at DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "path": r.get::<_, String>(0)?,
                "sizeBytes": r.get::<_, i64>(1)?,
                "sha256": r.get::<_, Option<String>>(2)?,
                "kind": r.get::<_, String>(3)?,
                "appVersion": r.get::<_, Option<String>>(4)?,
                "verified": r.get::<_, i64>(5)? != 0,
                "createdAt": r.get::<_, String>(6)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Vérifie qu'un fichier est une base SQLite valide (lecture seule).
pub fn verify_backup_file(path: &str) -> CoreResult<String> {
    if !std::path::Path::new(path).exists() {
        return Err(CoreError::NotFound(format!("fichier {path}")));
    }
    let conn = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let result: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if result != "ok" {
        return Err(CoreError::Backup(format!("intégrité : {}", result)));
    }
    let has_tables: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
        [],
        |r| r.get(0),
    )?;
    if has_tables == 0 {
        return Err(CoreError::Backup(
            "fichier non reconnu comme base VAROTRA".into(),
        ));
    }
    Ok(result)
}

/// Emprunte la sauvegarde restaurée : copie de sécurité pré-restauration.
pub fn pre_restore_safety_copy(db_path: &str) -> CoreResult<String> {
    if !std::path::Path::new(db_path).exists() {
        return Ok(String::new());
    }
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S").to_string();
    let target = format!(
        "{}-prerestore-{}.bak",
        db_path.trim_end_matches(".db"),
        stamp
    );
    std::fs::copy(db_path, &target)
        .map_err(|e| CoreError::Backup(format!("copie de sécurité : {e}")))?;
    Ok(target)
}

/// Sauvegarde automatique : à la fermeture et périodique (appelé par l'app).
pub fn auto_backup_if_due(
    conn: &Connection,
    dest_dir: &str,
    app_version: &str,
    on_close: bool,
) -> CoreResult<Option<BackupInfo>> {
    let setting = |key: &str| -> Option<String> {
        conn.query_row(
            "SELECT value FROM application_settings WHERE key=?1",
            [key],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|v| serde_json::from_str::<serde_json::Value>(&v).ok())
        .map(|v| match v {
            serde_json::Value::Bool(b) => b.to_string(),
            other => other.to_string(),
        })
    };
    let enabled = if on_close {
        setting("app.backup.on_close").as_deref() == Some("true")
    } else {
        setting("app.backup.auto").as_deref() == Some("true")
    };
    if !enabled {
        return Ok(None);
    }
    if !on_close {
        let hours: i64 = setting("app.backup.periodic_hours")
            .and_then(|v| serde_json::from_str::<i64>(&v).ok())
            .unwrap_or(24);
        let last: Option<String> = conn
            .query_row(
                "SELECT created_at FROM backup_history WHERE kind='periodic' ORDER BY created_at DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .ok();
        if let Some(last) = last {
            if let Ok(last_dt) = chrono::DateTime::parse_from_rfc3339(&last.replace('Z', "+00:00"))
            {
                if chrono::Utc::now()
                    .signed_duration_since(last_dt)
                    .num_hours()
                    < hours
                {
                    return Ok(None);
                }
            }
        }
    }
    let kind = if on_close { "on_close" } else { "periodic" };
    Ok(Some(create_backup(conn, dest_dir, kind, app_version)?))
}

//! État applicatif : connexion SQLite partagée et sessions utilisateurs.

use parking_lot::Mutex;
use rusqlite::Connection;
use std::collections::HashMap;
use varotra_core::errors::CoreError;
use varotra_core::services::auth::AuthContext;

#[derive(Debug, serde::Serialize)]
#[serde(transparent)]
pub struct CommandError(String);

impl From<String> for CommandError {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl From<&str> for CommandError {
    fn from(value: &str) -> Self {
        Self(value.to_owned())
    }
}

impl From<CoreError> for CommandError {
    fn from(error: CoreError) -> Self {
        err(error)
    }
}

impl From<rusqlite::Error> for CommandError {
    fn from(error: rusqlite::Error) -> Self {
        err(CoreError::from(error))
    }
}

pub struct AppState {
    pub db: Mutex<Option<Connection>>,
    pub db_path: std::sync::Mutex<String>,
    pub data_dir: std::path::PathBuf,
    pub sessions: Mutex<HashMap<String, SessionEntry>>,
    pub install_id: std::sync::Mutex<String>,
    pub app_version: String,
}

pub struct SessionEntry {
    pub ctx: AuthContext,
    pub base_ctx: AuthContext,
    pub expires_at: i64, // timestamp Unix
}

const SESSION_TTL_SECS: i64 = 12 * 3600;

impl AppState {
    /// Connexion empruntée (erreur en chaîne "code|message" traduisible côté UI).
    pub fn conn(&self) -> Result<parking_lot::MutexGuard<'_, Option<Connection>>, String> {
        let guard = self.db.lock();
        if guard.is_none() {
            return Err("DB_CLOSED|base de données fermée (restauration en cours ?)".into());
        }
        Ok(guard)
    }

    pub fn db_path(&self) -> String {
        self.db_path.lock().unwrap().clone()
    }

    pub fn install(&self) -> String {
        self.install_id.lock().unwrap().clone()
    }

    /// Crée une session après login/unlock.
    fn apply_terminal_role(&self, ctx: &mut AuthContext) -> Result<(), String> {
        let profile_path = self.data_dir.join("device-profile.json");
        match std::fs::read_to_string(profile_path) {
            Ok(contents) => {
                let profile: serde_json::Value = serde_json::from_str(&contents)
                    .map_err(|error| format!("INTERNAL|profil appareil illisible : {error}"))?;
                let allowed_permissions = profile
                    .pointer("/role/permissions")
                    .and_then(serde_json::Value::as_array)
                    .ok_or_else(|| "INVALID|permissions du rôle terminal manquantes".to_string())?
                    .iter()
                    .map(|permission| {
                        permission
                            .as_str()
                            .ok_or_else(|| "INVALID|permission de terminal invalide".to_string())
                    })
                    .collect::<Result<std::collections::HashSet<_>, _>>()?;
                ctx.permissions
                    .retain(|permission| allowed_permissions.contains(permission.as_str()));
                ctx.roles.retain(|role| role != "admin" && role != "owner");
                if !ctx.roles.iter().any(|role| role == "device_terminal") {
                    ctx.roles.push("device_terminal".to_string());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("INTERNAL|lecture du profil appareil : {error}")),
        }
        Ok(())
    }

    pub fn create_session(&self, ctx: AuthContext) -> Result<(String, AuthContext), String> {
        let base_ctx = ctx;
        let mut ctx = base_ctx.clone();
        self.apply_terminal_role(&mut ctx)?;
        let token =
            uuid::Uuid::new_v4().to_string() + &uuid::Uuid::new_v4().simple().to_string()[..16];
        let now = chrono::Utc::now().timestamp();
        self.sessions.lock().insert(
            token.clone(),
            SessionEntry {
                ctx: ctx.clone(),
                base_ctx,
                expires_at: now + SESSION_TTL_SECS,
            },
        );
        Ok((token, ctx))
    }

    pub fn apply_terminal_role_to_session(&self, token: &str) -> Result<AuthContext, String> {
        let mut sessions = self.sessions.lock();
        if sessions
            .get(token)
            .is_some_and(|entry| entry.expires_at <= chrono::Utc::now().timestamp())
        {
            sessions.remove(token);
            return Err("SESSION_EXPIRED|session expirée — reconnectez-vous".to_string());
        }
        let entry = sessions
            .get_mut(token)
            .ok_or_else(|| "NO_SESSION|session invalide — connectez-vous".to_string())?;
        let mut ctx = entry.base_ctx.clone();
        self.apply_terminal_role(&mut ctx)?;
        entry.ctx = ctx.clone();
        Ok(ctx)
    }

    pub fn bypass_terminal_role_for_session(&self, token: &str) -> Result<AuthContext, String> {
        let mut sessions = self.sessions.lock();
        if sessions
            .get(token)
            .is_some_and(|entry| entry.expires_at <= chrono::Utc::now().timestamp())
        {
            sessions.remove(token);
            return Err("SESSION_EXPIRED|session expirée — reconnectez-vous".to_string());
        }
        let entry = sessions
            .get_mut(token)
            .ok_or_else(|| "NO_SESSION|session invalide — connectez-vous".to_string())?;
        if !entry
            .base_ctx
            .permissions
            .iter()
            .any(|permission| permission == "employees.manage")
        {
            return Err(
                "PERMISSION|gestion des employés requise pour le mode administrateur".to_string(),
            );
        }
        entry.ctx = entry.base_ctx.clone();
        Ok(entry.ctx.clone())
    }

    /// Contexte d'authentification depuis le jeton (avec expiration glissante).
    pub fn session(&self, token: &str) -> Result<AuthContext, String> {
        let mut map = self.sessions.lock();
        let now = chrono::Utc::now().timestamp();
        match map.get(token) {
            Some(entry) if entry.expires_at > now => {
                let ctx = entry.ctx.clone();
                // glissement : prolonge la session
                if let Some(entry) = map.get_mut(token) {
                    entry.expires_at = now + SESSION_TTL_SECS;
                }
                Ok(ctx)
            }
            Some(_) => {
                map.remove(token);
                Err("SESSION_EXPIRED|session expirée — reconnectez-vous".into())
            }
            None => Err("NO_SESSION|session invalide — connectez-vous".into()),
        }
    }

    pub fn drop_session(&self, token: &str) {
        self.sessions.lock().remove(token);
    }

    pub fn drop_user_sessions(&self, user_id: &str) {
        self.sessions
            .lock()
            .retain(|_, entry| entry.ctx.user_id != user_id);
    }
}

/// Mappe une CoreError vers une chaîne "code|message" traduisible côté UI.
pub fn err<E: Into<CoreError>>(error: E) -> CommandError {
    let e = error.into();
    let code = match &e {
        CoreError::Db(_) => "DB",
        CoreError::Invalid(_) => "INVALID",
        CoreError::BadCredentials => "BAD_CREDENTIALS",
        CoreError::Locked(_) => "LOCKED",
        CoreError::NoSession => "NO_SESSION",
        CoreError::PermissionDenied(_) => "PERMISSION",
        CoreError::License(_) => "LICENSE",
        CoreError::InsufficientStock(_, _) => "STOCK",
        CoreError::NotFound(_) => "NOT_FOUND",
        CoreError::Conflict(_) => "CONFLICT",
        CoreError::Backup(_) => "BACKUP",
        CoreError::Pdf(_) => "PDF",
        CoreError::Import(_) => "IMPORT",
        CoreError::PeriodClosed(_) => "PERIOD_CLOSED",
        CoreError::Internal(_) => "INTERNAL",
    };
    CommandError(format!("{code}|{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_state() -> AppState {
        let data_dir = std::env::temp_dir().join(format!("varotra-state-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&data_dir).unwrap();
        AppState {
            db: Mutex::new(None),
            db_path: std::sync::Mutex::new(String::new()),
            data_dir,
            sessions: Mutex::new(HashMap::new()),
            install_id: std::sync::Mutex::new(String::new()),
            app_version: String::new(),
        }
    }

    fn context(permissions: &[&str]) -> AuthContext {
        AuthContext {
            user_id: "user-1".into(),
            username: "admin".into(),
            full_name: "Admin".into(),
            roles: vec!["admin".into(), "owner".into()],
            permissions: permissions
                .iter()
                .map(|permission| (*permission).into())
                .collect(),
        }
    }

    fn save_device_role(state: &AppState, permissions: &[&str]) {
        let profile = serde_json::json!({
            "role": {
                "permissions": permissions
            }
        });
        std::fs::write(
            state.data_dir.join("device-profile.json"),
            serde_json::to_vec(&profile).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn terminal_role_updates_recompute_from_authenticated_context() {
        let state = test_state();
        save_device_role(&state, &["pos.access"]);
        let (token, initial) = state
            .create_session(context(&[
                "employees.manage",
                "inventory.view",
                "pos.access",
            ]))
            .unwrap();
        assert_eq!(initial.permissions, vec!["pos.access"]);
        assert_eq!(initial.roles, vec!["device_terminal"]);

        save_device_role(&state, &["employees.manage", "inventory.view"]);
        let updated = state.apply_terminal_role_to_session(&token).unwrap();
        assert_eq!(
            updated.permissions,
            vec!["employees.manage", "inventory.view"]
        );
        assert_eq!(updated.roles, vec!["device_terminal"]);

        let unrestricted = state.bypass_terminal_role_for_session(&token).unwrap();
        assert_eq!(
            unrestricted.permissions,
            vec!["employees.manage", "inventory.view", "pos.access"]
        );
        assert_eq!(unrestricted.roles, vec!["admin", "owner"]);

        std::fs::remove_dir_all(state.data_dir).unwrap();
    }

    #[test]
    fn terminal_role_bypass_requires_employee_management_permission() {
        let state = test_state();
        save_device_role(&state, &["pos.access"]);
        let (token, _) = state.create_session(context(&["pos.access"])).unwrap();

        assert!(state.bypass_terminal_role_for_session(&token).is_err());
        assert_eq!(
            state.session(&token).unwrap().permissions,
            vec!["pos.access"]
        );

        std::fs::remove_dir_all(state.data_dir).unwrap();
    }
}

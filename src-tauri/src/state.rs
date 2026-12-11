//! État applicatif : connexion SQLite partagée, sessions utilisateurs,
//! défis WebAuthn (Windows Hello) en attente.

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
    pub sessions: Mutex<HashMap<String, SessionEntry>>,
    pub hello_challenges: Mutex<HashMap<String, HelloChallenge>>,
    pub install_id: std::sync::Mutex<String>,
    pub app_version: String,
}

pub struct SessionEntry {
    pub ctx: AuthContext,
    pub expires_at: i64, // timestamp Unix
}

#[derive(Clone)]
pub struct HelloChallenge {
    pub username: String,
    pub challenge: String,
    pub rp_id: String,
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
    pub fn create_session(&self, ctx: AuthContext) -> String {
        let token = uuid::Uuid::new_v4().to_string() + &uuid::Uuid::new_v4().simple().to_string()[..16];
        let now = chrono::Utc::now().timestamp();
        self.sessions.lock().insert(
            token.clone(),
            SessionEntry { ctx, expires_at: now + SESSION_TTL_SECS },
        );
        token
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
        CoreError::WebAuthn(_) => "WEBAUTHN",
        CoreError::Backup(_) => "BACKUP",
        CoreError::Pdf(_) => "PDF",
        CoreError::Import(_) => "IMPORT",
        CoreError::PeriodClosed(_) => "PERIOD_CLOSED",
        CoreError::Internal(_) => "INTERNAL",
    };
    CommandError(format!("{code}|{e}"))
}

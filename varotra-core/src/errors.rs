use thiserror::Error;

/// Erreurs centralisées de la logique métier VAROTRA.
/// Chaque variante est traduisible côté interface (code stable).
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("base de données : {0}")]
    Db(#[from] rusqlite::Error),

    #[error("données invalides : {0}")]
    Invalid(String),

    #[error("identifiants incorrects")]
    BadCredentials,

    #[error("compte verrouillé jusqu'à {0}")]
    Locked(String),

    #[error("session expirée ou invalide")]
    NoSession,

    #[error("permission refusée : {0}")]
    PermissionDenied(String),

    #[error("licence {0}")]
    License(String),

    #[error("stock insuffisant pour « {0} » (disponible : {1})")]
    InsufficientStock(String, String),

    #[error("introuvable : {0}")]
    NotFound(String),

    #[error("conflit : {0}")]
    Conflict(String),

    #[error("authentification biométrique : {0}")]
    WebAuthn(String),

    #[error("sauvegarde/restauration : {0}")]
    Backup(String),

    #[error("PDF : {0}")]
    Pdf(String),

    #[error("import : {0}")]
    Import(String),

    #[error("période comptable close pour la date {0}")]
    PeriodClosed(String),

    #[error("erreur interne : {0}")]
    Internal(String),
}

pub type CoreResult<T> = Result<T, CoreError>;

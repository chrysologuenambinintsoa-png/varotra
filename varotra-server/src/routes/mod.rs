//! Routes de l'API v1 et garde-fous d'appartenance aux magasins.

pub mod audit_routes;
pub mod auth_routes;
pub mod compta;
pub mod devices;
pub mod files;
pub mod health;
pub mod invitations;
pub mod license_guard;
pub mod licenses;
pub mod members;
pub mod notifications;
pub mod portal;
pub mod purchase_orders;
pub mod push;
pub mod registers;
pub mod reports;
pub mod stores;
pub mod supplier_portal;
pub mod sync;

use uuid::Uuid;

use crate::error::{AppError, AppResult};

/// Vérifie que l'utilisateur est membre actif du magasin avec un rôle autorisé.
/// Non-membre → 404 (pas de divulgation d'existence), rôle insuffisant → 403.
pub async fn require_store_role(
    pool: &sqlx::PgPool,
    user_id: &str,
    store_id: Uuid,
    allowed: &[&str],
) -> AppResult<String> {
    let uid = Uuid::parse_str(user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let role: Option<String> = sqlx::query_scalar(
        "SELECT role_code FROM user_store_memberships \
         WHERE user_id = $1 AND store_id = $2 AND status = 'active'",
    )
    .bind(uid)
    .bind(store_id)
    .fetch_optional(pool)
    .await?;
    match role {
        Some(r) if allowed.contains(&r.as_str()) => Ok(r),
        Some(_) => Err(AppError::Forbidden(
            "rôle insuffisant pour cette action".to_string(),
        )),
        None => Err(AppError::NotFound(
            "magasin introuvable ou accès refusé".to_string(),
        )),
    }
}

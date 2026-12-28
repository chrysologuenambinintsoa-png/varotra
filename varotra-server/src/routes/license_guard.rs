//! Garde-fou de licence (doc §9) — vérification partagée par les opérations
//! nécessitant un magasin opérationnel : acceptation d'invitation, enrôlement
//! d'appareil, push/pull de synchronisation.
//!
//! Les licences sans `expires_at` sont perpétuelles. Les licences à durée
//! limitée restent opérationnelles jusqu'à leur expiration puis pendant la
//! période de grâce ; les licences suspendues sont toujours refusées.

use sqlx::PgConnection;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone)]
#[allow(dead_code)] // expires_at / plan_code / max_registers : exposés pour les Phases 5+ (limites de forfait)
pub struct LicenseState {
    pub status: String,
    pub expires_at: Option<chrono::DateTime<chrono::Utc>>,
    pub grace_until: Option<chrono::DateTime<chrono::Utc>>,
    pub plan_code: Option<String>,
    pub max_devices: Option<i32>,
    pub max_registers: Option<i32>,
    pub account_entitlement_id: Uuid,
}

impl LicenseState {
    /// Le magasin peut-il opérer (ventes, sync, invitations) ?
    pub fn operational(&self) -> bool {
        let now = chrono::Utc::now();
        match self.status.as_str() {
            "active" => self.expires_at.map_or(true, |expires_at| {
                expires_at > now || self.grace_until.is_some_and(|until| until > now)
            }),
            "expired" => self.grace_until.is_some_and(|g| g > now),
            _ => false,
        }
    }

    pub fn ensure_operational(&self) -> AppResult<()> {
        if self.operational() {
            Ok(())
        } else {
            Err(AppError::Forbidden(format!(
                "licence du magasin inactive ({})",
                self.status
            )))
        }
    }
}

/// Dernière licence connue du magasin (la plus récente fait foi).
pub async fn fetch(conn: &mut PgConnection, store_id: Uuid) -> AppResult<LicenseState> {
    let conn = &mut *conn;
    #[derive(Debug, sqlx::FromRow)]
    struct Row {
        id: Uuid,
        status: String,
        expires_at: Option<chrono::DateTime<chrono::Utc>>,
        grace_until: Option<chrono::DateTime<chrono::Utc>>,
        plan_code: Option<String>,
        max_devices: Option<i32>,
        account_entitlement_id: Option<Uuid>,
    }
    let row: Option<Row> = sqlx::query_as(
        "SELECT l.id, l.status, l.expires_at, l.grace_until, l.plan_code, \
                COALESCE(l.max_devices, p.max_devices) AS max_devices, l.account_entitlement_id \
         FROM store_licenses l LEFT JOIN license_plans p ON p.code = l.plan_code \
         WHERE l.store_id = $1 ORDER BY l.created_at DESC LIMIT 1",
    )
    .bind(store_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some(r) = row else {
        return Err(AppError::NotFound(
            "aucune licence pour ce magasin".to_string(),
        ));
    };
    let max_registers: Option<i32> = match r.plan_code.as_deref() {
        Some(code) => sqlx::query_scalar::<_, Option<i32>>(
            "SELECT max_registers FROM license_plans WHERE code = $1",
        )
        .bind(code)
        .fetch_optional(&mut *conn)
        .await?
        .flatten(),
        None => None,
    };
    Ok(LicenseState {
        status: r.status,
        expires_at: r.expires_at,
        grace_until: r.grace_until,
        plan_code: r.plan_code,
        max_devices: r.max_devices,
        max_registers,
        account_entitlement_id: r.account_entitlement_id.unwrap_or(r.id),
    })
}

/// Vérifie la licence dans une transaction en cours (invitation acceptée, sync…).
pub async fn ensure_store_operational(
    tx: &mut PgConnection,
    store_id: Uuid,
) -> AppResult<LicenseState> {
    let state = fetch(tx, store_id).await?;
    state.ensure_operational()?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn state(
        expires_at: Option<chrono::DateTime<chrono::Utc>>,
        grace_until: Option<chrono::DateTime<chrono::Utc>>,
    ) -> LicenseState {
        LicenseState {
            status: "active".into(),
            expires_at,
            grace_until,
            plan_code: None,
            max_devices: None,
            max_registers: None,
            account_entitlement_id: Uuid::nil(),
        }
    }

    #[test]
    fn lifetime_license_stays_operational_without_expiration() {
        assert!(state(None, None).operational());
    }

    #[test]
    fn term_license_is_operational_only_until_expiration_or_grace_end() {
        let now = chrono::Utc::now();
        assert!(state(Some(now + Duration::days(1)), None).operational());
        assert!(state(Some(now - Duration::days(1)), Some(now + Duration::days(1))).operational());
        assert!(!state(
            Some(now - Duration::days(1)),
            Some(now - Duration::seconds(1))
        )
        .operational());
        assert!(!state(Some(now - Duration::days(1)), None).operational());
    }
}

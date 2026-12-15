//! RBAC côté serveur (doc §16) — miroir exact des permissions du client local
//! (`database/seeds/baseline.sql`) : mêmes codes, mêmes bases par rôle, étendus
//! des codes plateforme (`platform.*`, §16.2). L'UI ne fait que masquer ; toute
//! autorisation réelle passe par `require_permission` ici (enforcement double).
//!
//! Résolution des permissions effectives d'un membre :
//! base(rôle) ∪ overrides.allow − overrides.deny, **deny gagne toujours**
//! (y compris contre owner/admin) — c'est le mécanisme de personnalisation
//! `permission_overrides` de `user_store_memberships`.

use std::collections::HashSet;

use serde_json::Value;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

/// Codes plateforme ajoutés par l'évolution (§16.2) — hors catalogue local de
/// 44 permissions ; accordés aux rôles owner et admin uniquement.
pub const PLATFORM_PERMISSIONS: &[&str] = &[
    "platform.invite",
    "platform.devices.manage",
    "platform.audit.view",
    "platform.sync.view",
    "platform.sync.retry",
    "purchasing.order.send",
    "purchasing.proposal.approve",
    "purchasing.document.verify",
    "customerportal.configure",
    "reports.consolidated.view",
    "accounting.period.reopen",
];

/// Rôles de magasin connus du serveur (migration 0002, alignés sur les seeds).
pub const STORE_ROLES: &[&str] = &[
    "owner",
    "admin",
    "manager",
    "stock_manager",
    "accountant",
    "cashier",
];

fn pos_session() -> &'static [&'static str] {
    &[
        "pos.access",
        "pos.hold_basket",
        "pos.session_open",
        "pos.session_close",
    ]
}

/// Base de permissions par rôle — copie exacte de `role_permissions` (baseline.sql).
pub fn base_permissions(role: &str) -> HashSet<&'static str> {
    let mut set: HashSet<&'static str> = HashSet::new();
    match role {
        "owner" | "admin" => {
            for p in FULL_CATALOGUE {
                set.insert(p);
            }
            for p in PLATFORM_PERMISSIONS {
                set.insert(p);
            }
        }
        "manager" => {
            set.extend(pos_session());
            set.extend([
                "pos.discount",
                "pos.price_edit",
                "pos.credit",
                "pos.cancel_sale",
                "pos.refund",
                "pos.cash_movement",
                "products.view",
                "products.manage",
                "products.import",
                "products.price_edit",
                "products.archive",
                "inventory.view",
                "inventory.view_cost",
                "inventory.adjust",
                "inventory.transfer",
                "inventory.count",
                "inventory.loss",
                "suppliers.view",
                "suppliers.manage",
                "purchases.view",
                "purchases.manage",
                "purchases.receive",
                "purchases.pay",
                "customers.view",
                "customers.manage",
                "customers.credit",
                "expenses.manage",
                "revenues.manage",
                "losses.manage",
                "accounting.view",
                "reports.view",
                "reports.export",
                "employees.view",
                "settings.view",
            ]);
        }
        "stock_manager" => {
            set.extend([
                "products.view",
                "products.manage",
                "products.import",
                "products.price_edit",
                "products.archive",
                "inventory.view",
                "inventory.view_cost",
                "inventory.adjust",
                "inventory.transfer",
                "inventory.count",
                "inventory.loss",
                "suppliers.view",
                "suppliers.manage",
                "purchases.view",
                "purchases.manage",
                "purchases.receive",
                "reports.view",
            ]);
        }
        "accountant" => {
            set.extend([
                "accounting.view",
                "accounting.manage",
                "accounting.validate",
                "accounting.close_period",
                "expenses.manage",
                "revenues.manage",
                "losses.manage",
                "reports.view",
                "reports.export",
                "inventory.view",
                "inventory.view_cost",
                "customers.view",
                "suppliers.view",
                "purchases.view",
                "license.view",
            ]);
        }
        "cashier" => {
            set.extend(pos_session());
            set.extend(["products.view", "customers.view", "customers.manage"]);
        }
        _ => {}
    }
    set
}

/// Catalogue complet : 44 codes du client + codes plateforme (§16.2).
pub const FULL_CATALOGUE: &[&str] = &[
    "pos.access",
    "pos.discount",
    "pos.price_edit",
    "pos.credit",
    "pos.cancel_sale",
    "pos.refund",
    "pos.hold_basket",
    "pos.session_open",
    "pos.session_close",
    "pos.cash_movement",
    "products.view",
    "products.manage",
    "products.import",
    "products.price_edit",
    "products.archive",
    "inventory.view",
    "inventory.view_cost",
    "inventory.adjust",
    "inventory.transfer",
    "inventory.count",
    "inventory.loss",
    "suppliers.view",
    "suppliers.manage",
    "purchases.view",
    "purchases.manage",
    "purchases.receive",
    "purchases.pay",
    "customers.view",
    "customers.manage",
    "customers.credit",
    "expenses.manage",
    "revenues.manage",
    "losses.manage",
    "accounting.view",
    "accounting.manage",
    "accounting.validate",
    "accounting.close_period",
    "reports.view",
    "reports.export",
    "employees.view",
    "employees.manage",
    "settings.view",
    "settings.manage",
    "backup.manage",
    "license.view",
];

/// Overrides `permission_overrides` : `{"code": "allow"|"deny"}`.
/// Valeur inconnue ignorée (validée aussi à l'écriture côté API).
pub fn resolve(role: &str, overrides: &Value) -> HashSet<String> {
    let mut perms: HashSet<String> = base_permissions(role)
        .into_iter()
        .map(String::from)
        .collect();
    if let Value::Object(map) = overrides {
        for (code, verdict) in map {
            match verdict.as_str() {
                Some("allow")
                    if FULL_CATALOGUE.contains(&code.as_str())
                        || PLATFORM_PERMISSIONS.contains(&code.as_str()) =>
                {
                    perms.insert(code.clone());
                }
                Some("deny") => {
                    perms.remove(code);
                }
                _ => {}
            }
        }
    }
    perms
}

/// Parse les overrides JSONB bruts (colonne `permission_overrides`).
fn parse_overrides(raw: Option<Value>) -> Value {
    raw.unwrap_or(Value::Object(serde_json::Map::new()))
}

/// Contrôle serveur : le compte est-il membre actif du magasin et possède-t-il
/// la permission demandée (base + overrides) ? 404 si non-membre (pas de
/// divulgation d'existence), 403 si permission absente (deny explicite → 403).
pub async fn require_permission(
    pool: &sqlx::PgPool,
    user_id: &str,
    store_id: Uuid,
    permission: &str,
) -> AppResult<String> {
    let uid = Uuid::parse_str(user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let row: Option<(String, Option<Value>)> = sqlx::query_as(
        "SELECT role_code, permission_overrides FROM user_store_memberships \
         WHERE user_id = $1 AND store_id = $2 AND status = 'active'",
    )
    .bind(uid)
    .bind(store_id)
    .fetch_optional(pool)
    .await?;
    let Some((role, overrides)) = row else {
        return Err(AppError::NotFound(
            "magasin introuvable ou accès refusé".to_string(),
        ));
    };
    let perms = resolve(&role, &parse_overrides(overrides));
    if perms.contains(permission) {
        Ok(role)
    } else {
        Err(AppError::Forbidden(format!(
            "permission « {permission} » requise (rôle {role})"
        )))
    }
}

/// Rôle autorisé sans permission fine (lecture générique « tout membre actif »).
pub async fn require_active_member(
    pool: &sqlx::PgPool,
    user_id: &str,
    store_id: Uuid,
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
    role.ok_or_else(|| AppError::NotFound("magasin introuvable ou accès refusé".to_string()))
}

/// Contrôle transverse multi-magasins : la permission est-elle détenue dans au
/// moins un magasin actif ? Utilisé par la vue consolidée du propriétaire
/// (`reports.consolidated.view`, §15.2) — les données retournées restent
/// limitées aux magasins possédés par le compte.
pub async fn require_permission_any_store(
    pool: &sqlx::PgPool,
    user_id: &str,
    permission: &str,
) -> AppResult<()> {
    let uid = Uuid::parse_str(user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    let rows: Vec<(String, Option<Value>)> = sqlx::query_as(
        "SELECT role_code, permission_overrides FROM user_store_memberships \
         WHERE user_id = $1 AND status = 'active'",
    )
    .bind(uid)
    .fetch_all(pool)
    .await?;
    for (role, overrides) in rows {
        if resolve(&role, &parse_overrides(overrides)).contains(permission) {
            return Ok(());
        }
    }
    Err(AppError::Forbidden(format!(
        "permission « {permission} » requise dans au moins un magasin"
    )))
}

/// Valide un rôle de magasin à l'écriture (invitation, PATCH membre).
pub fn validate_role(role: &str) -> AppResult<()> {
    if STORE_ROLES.contains(&role) {
        Ok(())
    } else {
        Err(AppError::BadRequest(format!(
            "rôle inconnu : {role} (attendus : {})",
            STORE_ROLES.join(", ")
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashMap;

    #[test]
    fn owner_et_admin_ont_tout() {
        for role in ["owner", "admin"] {
            let perms = resolve(role, &Value::Null);
            assert_eq!(
                perms.len(),
                FULL_CATALOGUE.len() + PLATFORM_PERMISSIONS.len()
            );
            assert!(perms.contains("platform.invite"));
            assert!(perms.contains("accounting.close_period"));
            assert!(perms.contains("pos.access"));
        }
    }

    #[test]
    fn bases_roles_conformes_aux_seeds() {
        // Miroir exact de role_permissions (baseline.sql) — périmètres clés :
        let manager = resolve("manager", &Value::Null);
        assert!(manager.contains("purchases.receive") && manager.contains("pos.refund"));
        assert!(!manager.contains("accounting.manage") && !manager.contains("settings.manage"));

        let stock = resolve("stock_manager", &Value::Null);
        assert!(stock.contains("inventory.adjust") && stock.contains("purchases.receive"));
        assert!(!stock.contains("pos.access") && !stock.contains("accounting.view"));

        let acc = resolve("accountant", &Value::Null);
        assert!(acc.contains("accounting.close_period") && acc.contains("reports.export"));
        assert!(!acc.contains("pos.access") && !acc.contains("products.manage"));

        let cashier = resolve("cashier", &Value::Null);
        assert!(cashier.contains("pos.access") && cashier.contains("pos.session_open"));
        assert!(!cashier.contains("pos.discount") && !cashier.contains("pos.refund"));
    }

    #[test]
    fn deny_gagne_meme_contre_owner() {
        let overrides = json!({"pos.access": "deny", "reports.export": "deny"});
        let perms = resolve("owner", &overrides);
        assert!(!perms.contains("pos.access"));
        assert!(!perms.contains("reports.export"));
        // Le reste du catalogue est intact.
        assert!(perms.contains("inventory.adjust"));
    }

    #[test]
    fn allow_ajoute_hors_base() {
        let overrides = json!({"accounting.view": "allow", "platform.invite": "allow"});
        let cashier = resolve("cashier", &overrides);
        assert!(cashier.contains("accounting.view"));
        assert!(cashier.contains("platform.invite"));
    }

    #[test]
    fn overrides_inconnus_ignores() {
        let overrides = json!({"code.bidon": "allow", "pos.access": "peut-être"});
        let perms = resolve("cashier", &overrides);
        assert!(!perms.contains("code.bidon"));
        assert!(perms.contains("pos.access")); // verdict illisible → base inchangée
    }

    #[test]
    fn role_inconnu_base_vide() {
        assert!(base_permissions("directeur").is_empty());
        assert!(resolve("directeur", &Value::Null).is_empty());
        assert!(validate_role("directeur").is_err());
        assert!(validate_role("stock_manager").is_ok());
    }

    #[test]
    fn catalogue_sans_doublon() {
        let mut seen = HashMap::new();
        for code in FULL_CATALOGUE.iter().chain(PLATFORM_PERMISSIONS) {
            assert!(seen.insert(*code, ()).is_none(), "doublon : {code}");
        }
        assert_eq!(FULL_CATALOGUE.len(), 45);
    }
}

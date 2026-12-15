//! Règles de résolution des conflits de synchronisation (doc §10.4) —
//! **jamais de last-writer-wins universel**. Chaque type d'entité a sa règle :
//!
//! | Type | Règle |
//! | --- | --- |
//! | Paiements, lignes comptables et mouvements | Append-only immuable (UUID distincts) |
//! | Ventes, sessions et écritures comptables | État versionné; détails financiers append-only |
//! | Mouvements de stock | Événements ordonnés, historique complet, jamais écrasé |
//! | Produits / clients / fournisseurs (descriptif) | Version par entité : avance acceptée, retard refusée, divergence simultanée = conflit manuel |
//! | Inventaires concurrents | Conflit signalisé (résolution manuelle) |
//! | Paramètres administratifs | Version stricte : écriture refusée si version obsolète |
//!
//! Toute résolution est tracée dans `sync_conflicts` + audit par l'appelant.

use serde_json::Value;

/// Familles de règles, par type d'entité.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncRule {
    /// Événement financier/mouvement immuable.
    AppendOnly,
    /// Mouvements de stock : historique ordonné complet.
    OrderedEvents,
    /// Entités descriptives versionnées (produits, clients, fournisseurs…).
    Versioned,
    /// Inventaires : conflit signalisé si divergence.
    Manual,
    /// Paramètres administratifs : refus strict si version obsolète.
    StrictVersion,
}

pub fn rule_for(entity_type: &str) -> SyncRule {
    match entity_type {
        "sale"
        | "payment"
        | "refund"
        | "cash_movement"
        | "sale_items"
        | "sale_payments"
        | "refunds"
        | "refund_items"
        | "supplier_payments"
        | "customer_payments"
        | "accounting_entry_lines"
        | "goods_receipt_items"
        | "price_history" => SyncRule::AppendOnly,
        "lot" | "stock_movement" | "stock_movements" => SyncRule::OrderedEvents,
        "inventory" => SyncRule::Manual,
        "register_session" | "sales" | "accounting_entries" | "count_sessions" => {
            SyncRule::Versioned
        }
        "app_settings" | "store_settings" | "admin_settings" => SyncRule::StrictVersion,
        _ => SyncRule::Versioned, // produit, client, fournisseur, catégorie… (descriptif)
    }
}

/// Décision du moteur pour un événement poussé sur une entité versionnée.
#[derive(Debug, PartialEq, Eq)]
pub enum VersionedOutcome {
    /// Le serveur applique (état serveur en retard ou création).
    Apply,
    /// Identique à l'état courant — acquitté comme déjà appliqué (retry idempotent).
    AlreadyApplied,
    /// Divergence sur la même version → conflit manuel (§10.4 : fusion impossible
    /// sans base commune de champs ; le gestionnaire arbitre).
    Conflict,
    /// Version obsolète : le serveur refuse (paramètres, §10.4) ou renvoie l'état.
    Stale,
}

/// Résout un push d'entité versionnée : compare (payload, row_version) entrant
/// avec l'état serveur courant (`None` = entité inconnue du serveur).
pub fn resolve_versioned(
    current: Option<(&Value, i64)>,
    incoming_payload: &Value,
    incoming_version: i64,
) -> VersionedOutcome {
    let Some((cur_payload, cur_version)) = current else {
        return VersionedOutcome::Apply; // création
    };
    if incoming_version > cur_version {
        return VersionedOutcome::Apply;
    }
    if incoming_version < cur_version {
        return VersionedOutcome::Stale;
    }
    // Même version : retry idempotent si strictement identique, sinon divergence
    // réelle (deux appareils ont modifié la même version) → conflit manuel.
    if cur_payload == incoming_payload {
        VersionedOutcome::AlreadyApplied
    } else {
        VersionedOutcome::Conflict
    }
}

/// Classement d'un événement poussé (réponse par événement du batch, §10.2).
#[derive(Debug, PartialEq, Eq)]
pub enum PushVerdict {
    /// Appliqué (ou déjà présent : retry) → accusé positif.
    Applied,
    /// Doublon exact déjà reçu (même event traité, même contenu).
    Duplicate,
    /// Conflit enregistré dans `sync_conflicts` → accusé `conflict`.
    Conflict,
    /// Rejet métier typé (intégrité, version obsolète, règle violée).
    Rejected(String),
}

/// Contrôle d'intégrité append-only : une vente rejouée doit être strictement
/// identique (idempotence du retry réseau), sinon rejet — jamais d'écrasement.
pub fn check_append_only(existing_payload: Option<&Value>, incoming: &Value) -> PushVerdict {
    match existing_payload {
        None => PushVerdict::Applied,
        Some(p) if p == incoming => PushVerdict::Duplicate,
        Some(_) => PushVerdict::Rejected(
            "entité append-only déjà enregistrée avec un contenu différent (UUID identique)"
                .to_string(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn familles_de_regles_conformes_au_doc() {
        assert_eq!(rule_for("sale"), SyncRule::AppendOnly);
        assert_eq!(rule_for("payment"), SyncRule::AppendOnly);
        assert_eq!(rule_for("accounting_entry"), SyncRule::Versioned);
        assert_eq!(rule_for("accounting_entry_lines"), SyncRule::AppendOnly);
        assert_eq!(rule_for("register_session"), SyncRule::Versioned);
        assert_eq!(rule_for("stock_movement"), SyncRule::OrderedEvents);
        assert_eq!(rule_for("inventory"), SyncRule::Manual);
        assert_eq!(rule_for("app_settings"), SyncRule::StrictVersion);
        assert_eq!(rule_for("product"), SyncRule::Versioned);
        assert_eq!(rule_for("customer"), SyncRule::Versioned);
    }

    #[test]
    fn versioned_creation_et_avance() {
        let p = json!({"name": "Riz 5kg"});
        assert_eq!(resolve_versioned(None, &p, 1), VersionedOutcome::Apply);
        let cur = (&json!({"name": "Riz 5kg", "price": 100}), 3);
        let upd = json!({"name": "Riz 5kg", "price": 120});
        assert_eq!(
            resolve_versioned(Some(cur), &upd, 4),
            VersionedOutcome::Apply
        );
    }

    #[test]
    fn versioned_retard_refuse() {
        let cur = (&json!({"price": 120}), 5);
        assert_eq!(
            resolve_versioned(Some(cur), &json!({"price": 100}), 4),
            VersionedOutcome::Stale
        );
    }

    #[test]
    fn versioned_meme_version_identique_deja_applique() {
        let p = json!({"name": "Riz", "price": 100});
        let cur = (&p, 2);
        assert_eq!(
            resolve_versioned(Some(cur), &p, 2),
            VersionedOutcome::AlreadyApplied
        );
    }

    #[test]
    fn versioned_divergence_meme_version_conflit_manuel() {
        let cur = (&json!({"name": "Riz", "price": 100}), 2);
        let other = json!({"name": "Riz premium", "price": 100});
        assert_eq!(
            resolve_versioned(Some(cur), &other, 2),
            VersionedOutcome::Conflict
        );
    }

    #[test]
    fn append_only_idempotent_ou_rejete() {
        let sale = json!({"total": 5000, "items": 3});
        assert_eq!(check_append_only(None, &sale), PushVerdict::Applied);
        assert_eq!(
            check_append_only(Some(&sale), &sale),
            PushVerdict::Duplicate
        );
        let modified = json!({"total": 9999, "items": 3});
        match check_append_only(Some(&sale), &modified) {
            PushVerdict::Rejected(msg) => assert!(msg.contains("append-only")),
            other => panic!("attendu Rejected, obtenu {other:?}"),
        }
    }

    #[test]
    fn pas_de_lww_universel_sur_vente_modifiee() {
        // Scénario §10.4 : une vente ne peut JAMAIS être écrasée par un contenu
        // différent, même avec une version supérieure — règle AppendOnly prioritaire.
        assert_eq!(rule_for("sale"), SyncRule::AppendOnly);
        let existing = json!({"total": 5000});
        let forged = json!({"total": 1, "row_version": 99});
        assert!(matches!(
            check_append_only(Some(&existing), &forged),
            PushVerdict::Rejected(_)
        ));
    }
}

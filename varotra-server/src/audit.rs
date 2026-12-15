//! Journal d'audit central (doc §17) — chaque opération sensible enregistre
//! utilisateur, magasin, appareil d'origine, action, détail. Les événements
//! plateforme (console éditeur) ont `store_id` NULL ; l'accès éditeur aux
//! données d'un magasin est toujours journalisé (§17 « support éditeur »).

use serde_json::Value;
use uuid::Uuid;

/// Insère une entrée d'audit ; ne fait jamais échouer l'opération métier :
/// une erreur d'audit est journalisée (tracing) mais non propagée.
#[allow(clippy::too_many_arguments)] // signature plate volontaire : 4 identifiants + action + détail
pub async fn record(
    pool: &sqlx::PgPool,
    store_id: Option<Uuid>,
    actor: Option<Uuid>,
    device_id: Option<Uuid>,
    action: &str,
    entity_type: Option<&str>,
    entity_id: Option<&str>,
    detail: Value,
) {
    let result = sqlx::query(
        "INSERT INTO audit_log (id, store_id, actor, device_id, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(Uuid::new_v4())
    .bind(store_id)
    .bind(actor)
    .bind(device_id)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(detail)
    .execute(pool)
    .await;
    if let Err(e) = result {
        tracing::error!(%action, erreur = %e, "échec d'écriture du journal d'audit");
    }
}

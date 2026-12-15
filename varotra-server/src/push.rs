//! Notifications push (Phase 13) — boîte d'envoi et adaptation de livraison.
//!
//! **Principe** : le serveur ne pousse jamais directement « dans le réseau » au
//! moment de l'événement — il ENFILE une ligne par appareil destinataire dans
//! `push_outbox` (transactionnel avec l'événement déclencheur, donc jamais de
//! notification sans donnée ni de donnée sans notification). La livraison est
//! ensuite assurée par un ADAPTATEUR :
//!
//! * `log` (défaut) — marque `sent` après journalisation : adaptateur de
//!   développement et de recette, suffisant pour l'observabilité ;
//! * FCM HTTP v1 — point d'extension `deliver_one` : à brancher avec les
//!   identifiants du projet Firebase (compte de service → OAuth2 → POST
//!   `https://fcm.googleapis.com/v1/{project}/messages:send`). L'interface
//!   `deliver_one(pool, row)` est le seul endroit à modifier.
//!
//! Déclencheurs câblés (Phase 13) :
//! * `sync_conflict` — `record_conflict` (routes/sync.rs) : conflit manuel en
//!   attente → tous les appareils actifs du magasin, expéditeur exclu ;
//! * `supplier_message` — `post_order_message` (routes/purchase_orders.rs) :
//!   message sur une commande → appareils du magasin, expéditeur exclu.

use sqlx::PgPool;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

/// Enfile une notification pour tous les appareils ACTifs du magasin disposant
/// d'un jeton push, sauf `exclude_device`. Retourne le nombre de lignes créées.
/// Appelé DANS la transaction de l'événement déclencheur (atomicité donnée/notification).
pub async fn enqueue(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    kind: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
    exclude_device: Option<Uuid>,
) -> AppResult<usize> {
    let rows = sqlx::query(
        "INSERT INTO push_outbox (store_id, device_id, kind, title, body, payload) \
         SELECT $1, d.id, $2, $3, $4, $5 FROM devices d \
         WHERE d.store_id = $1 AND d.status = 'active' \
           AND d.push_token IS NOT NULL AND d.push_token <> '' \
           AND ($6::uuid IS NULL OR d.id <> $6)",
    )
    .bind(store_id)
    .bind(kind)
    .bind(title)
    .bind(body)
    .bind(payload)
    .bind(exclude_device)
    .execute(&mut **tx)
    .await?
    .rows_affected() as usize;
    Ok(rows)
}

/// Enregistre (ou remplace) le jeton push d'un appareil enrôlé appartenant au
/// compte appelant. Un seul jeton par appareil : le dernier enregistré gagne.
pub async fn set_push_token(
    pool: &PgPool,
    user_id: &str,
    device_id: Uuid,
    token: &str,
) -> AppResult<()> {
    let token = token.trim();
    if token.is_empty() || token.len() > 4096 {
        return Err(AppError::BadRequest(
            "jeton push vide ou trop long (> 4096)".into(),
        ));
    }
    let uid =
        Uuid::parse_str(user_id).map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    // L'appareil doit exister et appartenir au compte : jamais de jeton déposé
    // sur un appareil tiers (le jeton est un secret de livraison).
    let res = sqlx::query(
        "UPDATE devices SET push_token = $1 WHERE id = $2 AND user_id = $3 AND status = 'active'",
    )
    .bind(token)
    .bind(device_id)
    .bind(uid)
    .execute(pool)
    .await
    .map_err(AppError::from)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "appareil introuvable ou non autorisé".into(),
        ));
    }
    Ok(())
}

/// Révoque le jeton push d'un appareil appartenant au compte appelant.
pub async fn revoke_push_token(pool: &PgPool, user_id: &str, device_id: Uuid) -> AppResult<()> {
    let uid =
        Uuid::parse_str(user_id).map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    let res = sqlx::query("UPDATE devices SET push_token = NULL WHERE id = $1 AND user_id = $2")
        .bind(device_id)
        .bind(uid)
        .execute(pool)
        .await
        .map_err(AppError::from)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "appareil introuvable ou non autorisé".into(),
        ));
    }
    Ok(())
}

/// Livre les notifications en attente via l'adapteur configuré.
/// Retourne (envoyées, échecs). Appel par une tâche périodique (cron hôte ou
/// worker) — jamais dans le chemin de la requête métier.
pub async fn deliver_pending(pool: &PgPool) -> AppResult<(usize, usize)> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        push_token: String,
        title: String,
        body: String,
        payload: serde_json::Value,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT o.id, d.push_token, o.title, o.body, o.payload \
         FROM push_outbox o JOIN devices d ON d.id = o.device_id \
         WHERE o.status = 'pending' AND d.push_token IS NOT NULL \
         ORDER BY o.created_at LIMIT 100",
    )
    .fetch_all(pool)
    .await?;

    let mut sent = 0usize;
    let mut failed = 0usize;
    for row in rows {
        match deliver_one(&row.push_token, &row.title, &row.body, &row.payload).await {
            Ok(detail) => {
                sqlx::query(
                    "UPDATE push_outbox SET status = 'sent', sent_at = now(), last_error = $2, attempts = attempts + 1 WHERE id = $1",
                )
                .bind(row.id)
                .bind(detail)
                .execute(pool)
                .await
                .ok();
                sent += 1;
            }
            Err(e) => {
                sqlx::query(
                    "UPDATE push_outbox SET status = 'failed', last_error = $2, attempts = attempts + 1 WHERE id = $1",
                )
                .bind(row.id)
                .bind(&e)
                .execute(pool)
                .await
                .ok();
                failed += 1;
            }
        }
    }
    Ok((sent, failed))
}

/// Adapteur de livraison — SEUL point à modifier pour brancher FCM HTTP v1.
/// Adaptateur `log` : journalise et renvoie le détail enregistré en `last_error`.
/// Pour FCM : échanger ce corps contre un appel authentifié au service Firebase
/// (compte de service → OAuth2 → POST /v1/{project}/messages:send) et renvoyer
/// Err(String) en cas d'échec HTTP — l'outbox conservera l'erreur et le compteur.
async fn deliver_one(
    _token: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
) -> Result<String, String> {
    tracing::info!(target: "varotra_server::push", %title, %body, ?payload, "push livré (adapteur log)");
    Ok("log".to_string())
}

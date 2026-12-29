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

use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::time::{sleep, Duration};
use uuid::Uuid;

use crate::config::SecretString;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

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
pub async fn deliver_pending(
    pool: &PgPool,
    service_account_json: &SecretString,
) -> AppResult<(usize, usize)> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        push_token: String,
        title: String,
        body: String,
        payload: serde_json::Value,
    }
    #[derive(sqlx::FromRow)]
    struct PortalRow {
        id: Uuid,
        token: String,
        title: String,
        body: String,
        payload: serde_json::Value,
    }

    let rows: Vec<Row> = sqlx::query_as(
        "SELECT o.id, d.push_token, o.title, o.body, o.payload \
         FROM push_outbox o JOIN devices d ON d.id = o.device_id \
         WHERE o.status = 'pending' AND d.push_token IS NOT NULL \
           AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= now()) \
         ORDER BY o.created_at LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    let portal_rows: Vec<PortalRow> = sqlx::query_as(
        "SELECT o.id, s.token, n.title, n.body, n.payload \
         FROM portal_push_outbox o \
         JOIN portal_push_subscriptions s ON s.id = o.subscription_id \
         JOIN portal_notifications n ON n.id = o.notification_id \
         WHERE o.status = 'pending' \
           AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= now()) \
         ORDER BY o.created_at LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    if rows.is_empty() && portal_rows.is_empty() {
        return Ok((0, 0));
    }

    let service_account = FcmServiceAccount::parse(service_account_json.expose())?;
    let client = reqwest::Client::new();
    let access_token = oauth_access_token(&client, &service_account).await?;

    let mut sent = 0usize;
    let mut failed = 0usize;
    for row in rows {
        let delivery = deliver_one(
            &client,
            &service_account.project_id,
            &access_token,
            &row.push_token,
            &row.title,
            &row.body,
            &row.payload,
        )
        .await;
        update_delivery(pool, "push_outbox", row.id, delivery.as_ref().err()).await?;
        if delivery.is_ok() {
            sent += 1;
        } else {
            failed += 1;
        }
    }
    for row in portal_rows {
        let delivery = deliver_one(
            &client,
            &service_account.project_id,
            &access_token,
            &row.token,
            &row.title,
            &row.body,
            &row.payload,
        )
        .await;
        update_delivery(pool, "portal_push_outbox", row.id, delivery.as_ref().err()).await?;
        if delivery.is_ok() {
            sent += 1;
        } else {
            failed += 1;
        }
    }
    Ok((sent, failed))
}

#[derive(Debug, Deserialize)]
struct FcmServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
}

impl FcmServiceAccount {
    fn parse(value: &str) -> AppResult<Self> {
        let account: Self = serde_json::from_str(value)
            .map_err(|_| AppError::Internal("compte de service Firebase invalide".into()))?;
        if account.project_id.is_empty() || account.client_email.is_empty() {
            return Err(AppError::Internal(
                "compte de service Firebase incomplet".into(),
            ));
        }
        Ok(account)
    }
}

#[derive(Serialize)]
struct OAuthClaims<'a> {
    iss: &'a str,
    scope: &'static str,
    aud: &'static str,
    iat: usize,
    exp: usize,
}

#[derive(Deserialize)]
struct OAuthResponse {
    access_token: String,
}

async fn oauth_access_token(
    client: &reqwest::Client,
    account: &FcmServiceAccount,
) -> AppResult<String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| AppError::Internal(format!("horloge système invalide : {error}")))?
        .as_secs() as usize;
    let claims = OAuthClaims {
        iss: &account.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
    };
    let key = EncodingKey::from_rsa_pem(account.private_key.as_bytes())
        .map_err(|_| AppError::Internal("clé privée Firebase invalide".into()))?;
    let assertion = encode(&Header::new(Algorithm::RS256), &claims, &key)
        .map_err(|_| AppError::Internal("signature OAuth Firebase impossible".into()))?;
    let response = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
            ("assertion", assertion.as_str()),
        ])
        .send()
        .await
        .map_err(|error| AppError::Unavailable(format!("OAuth Firebase indisponible : {error}")))?;
    if !response.status().is_success() {
        return Err(AppError::Unavailable(format!(
            "OAuth Firebase a répondu HTTP {}",
            response.status()
        )));
    }
    response
        .json::<OAuthResponse>()
        .await
        .map(|body| body.access_token)
        .map_err(|error| {
            AppError::Unavailable(format!("réponse OAuth Firebase invalide : {error}"))
        })
}

async fn deliver_one(
    client: &reqwest::Client,
    project_id: &str,
    access_token: &str,
    token: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
) -> Result<String, String> {
    let mut data = serde_json::Map::new();
    if let Some(fields) = payload.as_object() {
        for (key, value) in fields {
            data.insert(
                key.clone(),
                serde_json::Value::String(
                    value
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| value.to_string()),
                ),
            );
        }
    }
    let link = payload
        .get("link")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("https://varotra.site/portal");
    let response = client
        .post(format!(
            "https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
        ))
        .bearer_auth(access_token)
        .json(&serde_json::json!({
            "message": {
                "token": token,
                "notification": { "title": title, "body": body },
                "data": data,
                "webpush": {
                    "fcm_options": { "link": link },
                    "notification": { "icon": "https://varotra.site/brand/Varotra_icone.svg" }
                }
            }
        }))
        .send()
        .await
        .map_err(|error| format!("FCM indisponible : {error}"))?;
    if !response.status().is_success() {
        return Err(format!("FCM a répondu HTTP {}", response.status()));
    }
    Ok("fcm".to_string())
}

async fn update_delivery(
    pool: &PgPool,
    table: &str,
    id: Uuid,
    error: Option<&String>,
) -> AppResult<()> {
    let detail = error.cloned();
    let query = format!(
        "UPDATE {table} SET status = CASE WHEN $2::text IS NULL THEN 'sent' \
         WHEN attempts + 1 >= 8 THEN 'failed' ELSE 'pending' END, \
         sent_at = CASE WHEN $2::text IS NULL THEN now() ELSE sent_at END, \
         last_error = $2, attempts = attempts + 1, \
         next_attempt_at = CASE WHEN $2::text IS NULL THEN NULL \
           ELSE now() + make_interval(secs => LEAST(3600::double precision, \
             15 * power(2, attempts)::double precision)) END \
         WHERE id = $1"
    );
    sqlx::query(&query)
        .bind(id)
        .bind(detail)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn run_worker(state: AppState) {
    loop {
        if let Some(service_account) = &state.config.firebase_service_account_json {
            match deliver_pending(&state.pool, service_account).await {
                Ok((sent, failed)) if sent > 0 || failed > 0 => {
                    tracing::info!(sent, failed, "notifications push traitées");
                }
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "échec du worker push"),
            }
        }
        sleep(Duration::from_secs(15)).await;
    }
}

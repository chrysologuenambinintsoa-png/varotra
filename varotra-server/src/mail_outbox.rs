use chrono::{Duration, Utc};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::email::BrevoMailer;
use crate::state::AppState;

pub async fn enqueue(
    tx: &mut Transaction<'_, Postgres>,
    recipient: &str,
    subject: &str,
    html_content: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO portal_email_outbox (id, recipient, subject, html_content) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(recipient)
    .bind(subject)
    .bind(html_content)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn run_worker(state: AppState) {
    if BrevoMailer::from_config(&state.config).is_none() {
        tracing::error!("outbox email arrêtée : configuration Brevo absente");
        return;
    }
    let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
    let mut cleanup = tokio::time::interval(std::time::Duration::from_secs(60 * 60));
    loop {
        tokio::select! {
            _ = interval.tick() => {
                if let Err(error) = process_one(&state.pool, &state.config).await {
                    tracing::error!(?error, "échec du traitement de l'outbox email");
                }
            }
            _ = cleanup.tick() => {
                if let Err(error) = sqlx::query(
                    "UPDATE portal_license_requests SET license_file = NULL, license_token = NULL \
                     WHERE download_expires_at IS NOT NULL AND download_expires_at <= now() \
                       AND (license_file IS NOT NULL OR license_token IS NOT NULL)",
                )
                .execute(&state.pool)
                .await
                {
                    tracing::error!(?error, "échec du nettoyage des licences expirées du portail");
                }
                if let Err(error) = sqlx::query(
                    "UPDATE store_licenses SET token = NULL, signature = NULL \
                     WHERE id IN (SELECT store_license_id FROM portal_license_requests \
                       WHERE download_expires_at IS NOT NULL AND download_expires_at <= now() \
                         AND store_license_id IS NOT NULL) \
                       AND (token IS NOT NULL OR signature IS NOT NULL)",
                )
                .execute(&state.pool)
                .await
                {
                    tracing::error!(?error, "échec du nettoyage des jetons de licence expirés");
                }
                if let Err(error) = sqlx::query(
                    "DELETE FROM portal_captcha_challenges WHERE expires_at < now() - interval '1 hour'",
                )
                .execute(&state.pool)
                .await
                {
                    tracing::error!(?error, "échec du nettoyage des défis anti-robot");
                }
            }
        }
    }
}

async fn process_one(
    pool: &PgPool,
    config: &crate::config::Config,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let Some(mailer) = BrevoMailer::from_config(config) else {
        return Ok(());
    };
    #[derive(sqlx::FromRow)]
    struct OutgoingEmail {
        id: Uuid,
        recipient: String,
        subject: String,
        html_content: String,
        attempts: i32,
    }
    let mut tx = pool.begin().await?;
    let row: Option<OutgoingEmail> = sqlx::query_as(
        "SELECT id, recipient, subject, html_content, attempts FROM portal_email_outbox \
         WHERE sent_at IS NULL AND attempts < 8 AND available_at <= now() \
         ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some(email) = row else {
        tx.commit().await?;
        return Ok(());
    };
    sqlx::query(
        "UPDATE portal_email_outbox SET attempts = attempts + 1, \
         available_at = now() + interval '1 minute' WHERE id = $1",
    )
    .bind(email.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    match mailer
        .send_portal_email(&email.recipient, &email.subject, &email.html_content)
        .await
    {
        Ok(()) => {
            sqlx::query(
                "UPDATE portal_email_outbox SET sent_at = $1, last_error = NULL WHERE id = $2",
            )
            .bind(Utc::now())
            .bind(email.id)
            .execute(pool)
            .await?;
        }
        Err(error) => {
            let retry_minutes = 2_i64.pow(email.attempts.clamp(0, 7) as u32).min(60);
            sqlx::query(
                "UPDATE portal_email_outbox SET available_at = $1, last_error = $2 WHERE id = $3",
            )
            .bind(Utc::now() + Duration::minutes(retry_minutes))
            .bind(error.to_string())
            .bind(email.id)
            .execute(pool)
            .await?;
            tracing::warn!(email_id = %email.id, attempts = email.attempts + 1, ?error, "échec d'envoi email, nouvelle tentative planifiée");
        }
    }
    Ok(())
}

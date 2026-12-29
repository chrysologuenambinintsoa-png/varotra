use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::error::AppResult;

pub async fn enqueue(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    kind: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
) -> AppResult<Uuid> {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO portal_notifications (id, user_id, kind, title, body, payload) \
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(user_id)
    .bind(kind)
    .bind(title)
    .bind(body)
    .bind(payload)
    .execute(&mut **tx)
    .await?;

    sqlx::query(
        "INSERT INTO portal_push_outbox (notification_id, subscription_id) \
         SELECT $1, s.id FROM portal_push_subscriptions s \
         JOIN account_users u ON u.id = s.user_id \
         WHERE s.user_id = $2 \
           AND CASE \
             WHEN $3 LIKE 'license_%' THEN u.license_notifications \
             WHEN $3 LIKE 'support_%' THEN u.support_notifications \
             ELSE TRUE \
           END \
         ON CONFLICT (notification_id, subscription_id) DO NOTHING",
    )
    .bind(id)
    .bind(user_id)
    .bind(kind)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

pub async fn enqueue_admins(
    tx: &mut Transaction<'_, Postgres>,
    admin_emails: &[String],
    kind: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
) -> AppResult<()> {
    if admin_emails.is_empty() {
        return Ok(());
    }

    let admin_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM account_users \
         WHERE is_active AND lower(email) = ANY($1)",
    )
    .bind(admin_emails)
    .fetch_all(&mut **tx)
    .await?;

    for user_id in admin_ids {
        enqueue(tx, user_id, kind, title, body, payload).await?;
    }
    Ok(())
}

pub async fn enqueue_store_members(
    tx: &mut Transaction<'_, Postgres>,
    store_id: Uuid,
    exclude_user: Uuid,
    kind: &str,
    title: &str,
    body: &str,
    payload: &serde_json::Value,
) -> AppResult<()> {
    let user_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM user_store_memberships \
         WHERE store_id = $1 AND status = 'active' AND user_id <> $2",
    )
    .bind(store_id)
    .bind(exclude_user)
    .fetch_all(&mut **tx)
    .await?;
    for user_id in user_ids {
        enqueue(tx, user_id, kind, title, body, payload).await?;
    }
    Ok(())
}

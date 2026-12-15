//! Endpoints de consolidation (Phase 5, §E « Historique et statistiques » +
//! §15.2 vue consolidée du propriétaire).
//!
//! Source de vérité : les événements append-only répliqués via `/v1/sync/push`
//! (ventes, mouvements de caisse, sessions). Le serveur n'agrége jamais des
//! données qu'il n'a pas reçues : une vente hors connexion non encore répliquée
//! apparaîtra dans les rapports dès son push (indicateur « dernière sync »).
//!
//! Contrat de payload (documenté, tolérant aux clés absentes) :
//! - `sale` : `{ register_id, total (mineures), user_id }`
//! - `cash_movement` : `{ register_id, movement_type, amount (signé) }`
//! - `register_session` : `{ register_id, status: open|closed, variance }`

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

fn default_days() -> i64 {
    30
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct ReportQuery {
    #[serde(default = "default_days")]
    pub days: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StoreSummaryDto {
    pub store_id: String,
    pub store_code: String,
    pub store_name: String,
    pub period_days: i64,
    /// Chiffre d'affaires des ventes synchronisées (mineures).
    pub revenue: i64,
    pub sales_count: i64,
    /// Remboursements (ventes compensatoires), mineures.
    pub refunds: i64,
    /// Encaissements et décaissements de caisse (mineures).
    pub cash_in: i64,
    pub cash_out: i64,
    pub sessions_opened: i64,
    pub sessions_closed: i64,
    /// Écarts de clôture cumulés (mineures) — historisés, jamais masqués.
    pub variance_total: i64,
    /// Santé de la synchronisation.
    pub sync_events_total: i64,
    pub sync_conflicts_pending: i64,
    pub devices_active: i64,
    pub registers_active: i64,
    pub last_sync_at: Option<String>,
}

/// Résumé consolidé d'un magasin — permission `reports.view`.
#[utoipa::path(get, path = "/v1/stores/{id}/reports/summary", tag = "rapports",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ReportQuery),
    responses(
        (status = 200, description = "Résumé consolidé du magasin", body = StoreSummaryDto),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn store_summary(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<ReportQuery>,
) -> AppResult<Json<StoreSummaryDto>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "reports.view").await?;
    let days = q.days.clamp(1, 730);
    let since = (Utc::now() - chrono::Duration::days(days)).to_rfc3339();
    let summary = aggregate_store(&state.pool, store_id, &since, days).await?;
    Ok(Json(summary))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OwnerStoresSummaryDto {
    pub generated_at: String,
    pub period_days: i64,
    pub stores: Vec<StoreSummaryDto>,
    /// Totaux toutes caisses / tous magasins confondus (vue consolidée §15.2).
    pub total_revenue: i64,
    pub total_sales_count: i64,
    pub total_conflicts: i64,
}

/// Vue consolidée multi-magasins du propriétaire — permission
/// `reports.consolidated.view` (owner/admin uniquement, §16.2).
#[utoipa::path(get, path = "/v1/reports/stores-summary", tag = "rapports",
    security(("bearerAuth" = [])),
    params(ReportQuery),
    responses(
        (status = 200, description = "Vue consolidée de tous les magasins du propriétaire", body = OwnerStoresSummaryDto),
        (status = 403, description = "Permission requise")
    ))]
pub async fn owner_stores_summary(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(q): Query<ReportQuery>,
) -> AppResult<Json<OwnerStoresSummaryDto>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?;
    rbac::require_permission_any_store(&state.pool, &auth.user_id, "reports.consolidated.view")
        .await?;
    let days = q.days.clamp(1, 730);
    let since = (Utc::now() - chrono::Duration::days(days)).to_rfc3339();

    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
    }
    // Magasins possédés par le compte (le serveur n'expose jamais les données
    // commerciales d'un magasin au-delà de ses membres autorisés, §C).
    let stores: Vec<Row> = sqlx::query_as(
        "SELECT id FROM stores WHERE owner_account_id = $1 AND status = 'active' ORDER BY name",
    )
    .bind(uid)
    .fetch_all(&state.pool)
    .await?;

    let mut out = Vec::with_capacity(stores.len());
    let mut total_revenue = 0i64;
    let mut total_sales = 0i64;
    let mut total_conflicts = 0i64;
    for s in &stores {
        let summary = aggregate_store(&state.pool, s.id, &since, days).await?;
        total_revenue += summary.revenue;
        total_sales += summary.sales_count;
        total_conflicts += summary.sync_conflicts_pending;
        out.push(summary);
    }
    Ok(Json(OwnerStoresSummaryDto {
        generated_at: Utc::now().to_rfc3339(),
        period_days: days,
        stores: out,
        total_revenue,
        total_sales_count: total_sales,
        total_conflicts,
    }))
}

/// Agrégation d'un magasin depuis `sync_events` (+ compteurs de santé).
async fn aggregate_store(
    pool: &sqlx::PgPool,
    store_id: Uuid,
    since: &str,
    days: i64,
) -> AppResult<StoreSummaryDto> {
    #[derive(sqlx::FromRow)]
    struct Meta {
        store_code: String,
        name: String,
    }
    let meta: Meta = sqlx::query_as("SELECT store_code, name FROM stores WHERE id = $1")
        .bind(store_id)
        .fetch_one(pool)
        .await?;

    #[derive(sqlx::FromRow)]
    struct Sales {
        cnt: i64,
        revenue: Option<i64>,
        refunds: Option<i64>,
    }
    let sales: Sales = sqlx::query_as(
        "SELECT \
            count(*) FILTER (WHERE payload->>'kind' <> 'refund' OR payload->>'kind' IS NULL)::bigint AS cnt, \
            COALESCE(SUM((payload->>'total')::bigint) FILTER (WHERE (payload->>'kind' <> 'refund' OR payload->>'kind' IS NULL) AND payload ? 'total'), 0)::bigint AS revenue, \
            COALESCE(SUM((payload->>'total')::bigint) FILTER (WHERE payload->>'kind' = 'refund' AND payload ? 'total'), 0)::bigint AS refunds \
         FROM sync_events \
         WHERE store_id = $1 AND entity_type = 'sale' AND occurred_at >= $2::timestamptz",
    )
    .bind(store_id)
    .bind(since)
    .fetch_one(pool)
    .await?;

    #[derive(sqlx::FromRow)]
    struct Cash {
        cash_in: Option<i64>,
        cash_out: Option<i64>,
    }
    let cash: Cash = sqlx::query_as(
        "SELECT \
            COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('sale','revenue','customer_payment','in')), 0)::bigint AS cash_in, \
            COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('refund','expense','supplier_payment','out')), 0)::bigint AS cash_out \
         FROM sync_events \
         WHERE store_id = $1 AND entity_type = 'cash_movement' AND occurred_at >= $2::timestamptz",
    )
    .bind(store_id)
    .bind(since)
    .fetch_one(pool)
    .await?;

    #[derive(sqlx::FromRow)]
    struct Sessions {
        opened: i64,
        closed: i64,
        variance: Option<i64>,
    }
    let sessions: Sessions = sqlx::query_as(
        "SELECT \
            count(*) FILTER (WHERE payload->>'status' = 'open')::bigint AS opened, \
            count(*) FILTER (WHERE payload->>'status' = 'closed')::bigint AS closed, \
            COALESCE(SUM((payload->>'variance')::bigint) FILTER (WHERE payload ? 'variance'), 0)::bigint AS variance \
         FROM sync_events \
         WHERE store_id = $1 AND entity_type = 'register_session' AND occurred_at >= $2::timestamptz",
    )
    .bind(store_id)
    .bind(since)
    .fetch_one(pool)
    .await?;

    #[derive(sqlx::FromRow)]
    struct Health {
        events_total: i64,
        last_sync: Option<DateTime<Utc>>,
        conflicts_pending: i64,
        devices_active: i64,
        registers_active: i64,
    }
    let health: Health = sqlx::query_as(
        "SELECT \
            (SELECT count(*)::bigint FROM sync_events WHERE store_id = $1) AS events_total, \
            (SELECT max(received_at)::timestamptz FROM sync_events WHERE store_id = $1) AS last_sync, \
            (SELECT count(*)::bigint FROM sync_conflicts WHERE store_id = $1 AND resolution = 'pending') AS conflicts_pending, \
            (SELECT count(*)::bigint FROM devices WHERE store_id = $1 AND status = 'active') AS devices_active, \
            (SELECT count(*)::bigint FROM store_registers WHERE store_id = $1 AND is_active) AS registers_active",
    )
    .bind(store_id)
    .fetch_one(pool)
    .await?;

    Ok(StoreSummaryDto {
        store_id: store_id.to_string(),
        store_code: meta.store_code,
        store_name: meta.name,
        period_days: days,
        revenue: sales.revenue.unwrap_or(0),
        sales_count: sales.cnt,
        refunds: sales.refunds.unwrap_or(0),
        cash_in: cash.cash_in.unwrap_or(0),
        cash_out: cash.cash_out.unwrap_or(0),
        sessions_opened: sessions.opened,
        sessions_closed: sessions.closed,
        variance_total: sessions.variance.unwrap_or(0),
        sync_events_total: health.events_total,
        sync_conflicts_pending: health.conflicts_pending,
        devices_active: health.devices_active,
        registers_active: health.registers_active,
        last_sync_at: health.last_sync.map(|d| d.to_rfc3339()),
    })
}

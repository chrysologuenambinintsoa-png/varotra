//! Comptabilité centrale (Phase 9) — consolidation multi-magasins, périodes
//! clôturées protégées et rapprochements.
//!
//! Sources : uniquement les événements append-only répliqués (`sync_events`) —
//! le serveur n'agrège jamais des données qu'il n'a pas reçues (local-first,
//! la vente hors connexion apparaît à son push).
//!
//! Clôture : un mois calendaire (UTC) est gelé par magasin avec un SNAPSHOT
//! des agrégats au moment de la clôture. La garde de synchronisation
//! (`period_closed`, appelée par routes/sync.rs) rejette tout nouvel
//! événement financier daté dans une période clôturée — l'ajustement passe
//! par la réouverture (propriétaire uniquement, interdite après rapprochement).
//!
//! Rapprochement : le comptable atteste l'écart déclaré/calculé avec une note
//! horodatée ; le statut est visible dans la liste des périodes.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use chrono::{DateTime, Datelike, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

/// Types d'événements financiers/stock protégés par la clôture (garde push).
pub const PERIOD_GUARDED_ENTITIES: &[&str] = &[
    "sale",
    "sales",
    "sale_items",
    "sale_payments",
    "refunds",
    "refund_items",
    "cash_movement",
    "register_session",
    "supplier_payments",
    "customer_payments",
    "accounting_entries",
    "accounting_entry_lines",
    "expenses",
    "revenues",
    "losses",
    "goods_receipts",
    "goods_receipt_items",
    "stock_movement",
    "inventory",
];

fn default_months() -> i64 {
    12
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct ConsolidationQuery {
    #[serde(default = "default_months")]
    pub months: i64,
    /// `json` (défaut) ou `csv` (export comptable).
    #[serde(default)]
    pub format: Option<String>,
}

// ---------- DTO ----------

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct PeriodDto {
    pub id: Uuid,
    pub store_id: Uuid,
    pub period_month: String,
    pub status: String,
    pub snapshot: serde_json::Value,
    pub closed_by: Option<Uuid>,
    pub closed_at: Option<String>,
    pub reconciled_by: Option<Uuid>,
    pub reconciled_at: Option<String>,
    pub reconcile_note: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MonthConsolidationDto {
    /// « YYYY-MM » (UTC, mois de `occurred_at`).
    pub month: String,
    pub sales_count: i64,
    pub revenue: i64,
    pub refunds: i64,
    pub cash_in: i64,
    pub cash_out: i64,
    /// Écarts de clôture de caisse cumulés (historisés, jamais masqués).
    pub variance_total: i64,
    pub events_count: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StoreConsolidationDto {
    pub store_id: Uuid,
    pub store_code: String,
    pub store_name: String,
    pub generated_at: String,
    pub months: Vec<MonthConsolidationDto>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ConsolidatedComptaDto {
    pub generated_at: String,
    pub months_count: i64,
    pub stores: Vec<StoreConsolidationDto>,
    /// Totaux toutes caisses / tous magasins par mois (compte du propriétaire).
    pub totals: Vec<MonthConsolidationDto>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReconcileInput {
    /// Note de rapprochement (écart déclaré/calculé, référence du justificatif).
    pub note: Option<String>,
}

// ---------- Helpers ----------

/// « YYYY-MM » → bornes [mois, mois+1) en RFC 3339.
fn month_bounds(month: &str) -> AppResult<(String, String)> {
    let parts: Vec<&str> = month.split('-').collect();
    if parts.len() != 2 {
        return Err(AppError::BadRequest(format!(
            "mois invalide « {month} » (attendu YYYY-MM)"
        )));
    }
    let y: i32 = parts[0]
        .parse()
        .map_err(|_| AppError::BadRequest(format!("année invalide dans « {month} »")))?;
    let m: u32 = parts[1].parse().map_err(|_| {
        AppError::BadRequest(format!("mois invalide « {month} » (attendu YYYY-MM)"))
    })?;
    let start = chrono::NaiveDate::from_ymd_opt(y, m, 1)
        .ok_or_else(|| AppError::BadRequest(format!("mois invalide « {month} »")))?;
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    let end = chrono::NaiveDate::from_ymd_opt(ny, nm, 1)
        .ok_or_else(|| AppError::Internal("borne de période invalide".into()))?;
    Ok((
        start
            .and_hms_opt(0, 0, 0)
            .expect("minuit")
            .and_utc()
            .to_rfc3339(),
        end.and_hms_opt(0, 0, 0)
            .expect("minuit")
            .and_utc()
            .to_rfc3339(),
    ))
}

/// Fenêtre d'agrégation mensuelle (tuples bruts de `aggregate_window`).
struct MonthAgg {
    sales_count: i64,
    revenue: i64,
    refunds: i64,
    cash_in: i64,
    cash_out: i64,
    variance_total: i64,
    events_count: i64,
}

impl From<MonthAgg> for MonthConsolidationDto {
    fn from(a: MonthAgg) -> Self {
        MonthConsolidationDto {
            month: String::new(),
            sales_count: a.sales_count,
            revenue: a.revenue,
            refunds: a.refunds,
            cash_in: a.cash_in,
            cash_out: a.cash_out,
            variance_total: a.variance_total,
            events_count: a.events_count,
        }
    }
}

/// Agrégats d'un magasin sur une fenêtre [since, until) depuis `sync_events`.
async fn aggregate_window(
    pool: &sqlx::PgPool,
    store_id: Uuid,
    since: &str,
    until: &str,
) -> AppResult<MonthAgg> {
    #[derive(sqlx::FromRow)]
    struct Agg {
        sales_count: i64,
        revenue: Option<i64>,
        refunds: Option<i64>,
        cash_in: Option<i64>,
        cash_out: Option<i64>,
        variance: Option<i64>,
        events_count: i64,
    }
    let a: Agg = sqlx::query_as(
        "WITH sale_events AS ( \
            SELECT entity_id, payload FROM ( \
              SELECT entity_id, payload, row_number() OVER (PARTITION BY entity_id ORDER BY server_seq DESC) AS version_rank \
              FROM sync_events WHERE store_id=$1 AND entity_type='sales' \
                AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz \
            ) current_sales WHERE version_rank=1 \
              AND payload->>'status' IN ('completed','partially_refunded','refunded') \
             UNION ALL \
             SELECT legacy.entity_id, legacy.payload FROM sync_events legacy \
               WHERE legacy.store_id=$1 AND legacy.entity_type='sale' \
                 AND legacy.occurred_at>=$2::timestamptz AND legacy.occurred_at<$3::timestamptz \
                 AND (legacy.payload->>'kind' <> 'refund' OR legacy.payload->>'kind' IS NULL) \
                 AND NOT EXISTS (SELECT 1 FROM sync_events current WHERE current.store_id=legacy.store_id \
                   AND current.entity_type='sales' AND current.entity_id=legacy.entity_id) \
         ), refund_events AS ( \
             SELECT entity_id, payload FROM sync_events WHERE store_id=$1 AND entity_type='refunds' \
               AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz \
             UNION ALL \
             SELECT legacy.entity_id, legacy.payload FROM sync_events legacy \
               WHERE legacy.store_id=$1 AND legacy.entity_type='sale' AND legacy.payload->>'kind'='refund' \
                 AND legacy.occurred_at>=$2::timestamptz AND legacy.occurred_at<$3::timestamptz \
                 AND NOT EXISTS (SELECT 1 FROM sync_events current WHERE current.store_id=legacy.store_id \
                   AND current.entity_type='refunds' AND current.entity_id=legacy.entity_id) \
         ) \
         SELECT \
            (SELECT count(*) FROM sale_events)::bigint AS sales_count, \
            (SELECT COALESCE(SUM((payload->>'total')::bigint), 0) FROM sale_events WHERE payload ? 'total')::bigint AS revenue, \
            (SELECT COALESCE(SUM(COALESCE((payload->>'amount')::bigint, (payload->>'total')::bigint)), 0) FROM refund_events \
               WHERE payload ? 'amount' OR payload ? 'total')::bigint AS refunds, \
            (SELECT COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('sale','revenue','customer_payment','in')), 0) FROM sync_events WHERE store_id=$1 AND entity_type='cash_movement' AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz)::bigint AS cash_in, \
            (SELECT COALESCE(SUM((payload->>'amount')::bigint) FILTER (WHERE payload->>'movement_type' IN ('refund','expense','supplier_payment','out')), 0) FROM sync_events WHERE store_id=$1 AND entity_type='cash_movement' AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz)::bigint AS cash_out, \
            (SELECT COALESCE(SUM((payload->>'variance')::bigint) FILTER (WHERE payload ? 'variance'), 0) FROM sync_events WHERE store_id=$1 AND entity_type='register_session' AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz)::bigint AS variance, \
            (SELECT count(*) FROM sync_events WHERE store_id=$1 AND occurred_at>=$2::timestamptz AND occurred_at<$3::timestamptz)::bigint AS events_count",
    )
    .bind(store_id)
    .bind(since)
    .bind(until)
    .fetch_one(pool)
    .await?;
    Ok(MonthAgg {
        sales_count: a.sales_count,
        revenue: a.revenue.unwrap_or(0),
        refunds: a.refunds.unwrap_or(0),
        cash_in: a.cash_in.unwrap_or(0),
        cash_out: a.cash_out.unwrap_or(0),
        variance_total: a.variance.unwrap_or(0),
        events_count: a.events_count,
    })
}

/// Liste des N derniers mois « YYYY-MM » terminant sur le mois courant.
fn last_months(n: i64) -> Vec<String> {
    let now = Utc::now();
    let mut out = Vec::with_capacity(n.max(1) as usize);
    let (mut y, mut m) = (now.year(), now.month() as i32);
    for _ in 0..n.max(1) {
        out.push(format!("{y:04}-{m:02}"));
        m -= 1;
        if m == 0 {
            m = 12;
            y -= 1;
        }
    }
    out.reverse();
    out
}

// ---------- Endpoints magasin ----------

/// Liste des périodes comptables d'un magasin — permission `accounting.view`.
#[utoipa::path(get, path = "/v1/stores/{id}/compta/periods", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    responses(
        (status = 200, description = "Périodes comptables (plus récentes d'abord)", body = [PeriodDto]),
        (status = 403, description = "Permission requise")
    ))]
pub async fn list_periods(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<PeriodDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "accounting.view").await?;
    let rows: Vec<PeriodDto> = sqlx::query_as(
        "SELECT id, store_id, period_month, status, snapshot, closed_by, \
                to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS closed_at, \
                reconciled_by, \
                to_char(reconciled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS reconciled_at, \
                reconcile_note \
         FROM accounting_periods WHERE store_id = $1 ORDER BY period_month DESC LIMIT 60",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

/// Clôture d'une période : snapshot des agrégats puis gel. Refusée si des
/// conflits de synchronisation sont encore en attente sur la fenêtre — la
/// comptabilité ne fige jamais un mois dont les données divergent.
#[utoipa::path(post, path = "/v1/stores/{id}/compta/periods/{month}/close", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("month" = String, Path, description = "Mois « YYYY-MM »")),
    responses(
        (status = 200, description = "Période clôturée avec snapshot", body = PeriodDto),
        (status = 409, description = "Période déjà rapprochée ou conflits de sync en attente")
    ))]
pub async fn close_period(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, month)): Path<(Uuid, String)>,
) -> AppResult<Json<PeriodDto>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "accounting.close_period",
    )
    .await?;
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    let (since, until) = month_bounds(&month)?;
    let now_month = Utc::now().format("%Y-%m").to_string();
    if month > now_month {
        return Err(AppError::BadRequest(
            "impossible de clôturer une période future".into(),
        ));
    }

    let pending: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sync_conflicts WHERE store_id = $1 AND resolution = 'pending' \
         AND created_at >= $2::timestamptz AND created_at < $3::timestamptz",
    )
    .bind(store_id)
    .bind(&since)
    .bind(&until)
    .fetch_one(&state.pool)
    .await?;
    if pending > 0 {
        return Err(AppError::Conflict(format!(
            "{pending} conflit(s) de synchronisation en attente sur {month} — résolvez avant clôture"
        )));
    }

    let agg = aggregate_window(&state.pool, store_id, &since, &until).await?;
    let snapshot = serde_json::json!({
        "salesCount": agg.sales_count, "revenue": agg.revenue, "refunds": agg.refunds,
        "cashIn": agg.cash_in, "cashOut": agg.cash_out, "varianceTotal": agg.variance_total,
        "eventsCount": agg.events_count,
    });

    // Idempotence : reclôturer rafraîchit le snapshot tant que la période
    // n'a pas été rapprochée (le rapprochement fige définitivement).
    let row: PeriodDto = sqlx::query_as(
        "INSERT INTO accounting_periods (store_id, period_month, status, snapshot, closed_by, closed_at) \
         VALUES ($1, $2, 'closed', $3, $4, now()) \
         ON CONFLICT (store_id, period_month) DO UPDATE SET \
             status = 'closed', snapshot = EXCLUDED.snapshot, closed_by = EXCLUDED.closed_by, \
             closed_at = now(), reconciled_by = NULL, reconciled_at = NULL, reconcile_note = NULL \
         WHERE accounting_periods.reconciled_at IS NULL \
         RETURNING id, store_id, period_month, status, snapshot, closed_by, \
             to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS closed_at, \
             reconciled_by, \
             to_char(reconciled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS reconciled_at, \
             reconcile_note",
    )
    .bind(store_id)
    .bind(&month)
    .bind(&snapshot)
    .bind(uid)
    .fetch_one(&state.pool)
    .await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Some(uid),
        None,
        "compta.period.close",
        Some("accounting_period"),
        Some(&month),
        snapshot,
    )
    .await;
    Ok(Json(row))
}

/// Réouverture d'une période clôturée — permission plateforme
/// `accounting.period.reopen` (owner/admin). Interdite après rapprochement :
/// le rapprochement fige définitivement la période.
#[utoipa::path(post, path = "/v1/stores/{id}/compta/periods/{month}/reopen", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("month" = String, Path, description = "Mois « YYYY-MM »")),
    responses(
        (status = 200, description = "Période réouverte"),
        (status = 403, description = "Réservé au propriétaire/administrateur"),
        (status = 409, description = "Période rapprochée : réouverture interdite")
    ))]
pub async fn reopen_period(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, month)): Path<(Uuid, String)>,
) -> AppResult<Json<serde_json::Value>> {
    rbac::require_permission(
        &state.pool,
        &auth.user_id,
        store_id,
        "accounting.period.reopen",
    )
    .await?;
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    let reconciled: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT reconciled_at FROM accounting_periods WHERE store_id = $1 AND period_month = $2",
    )
    .bind(store_id)
    .bind(&month)
    .fetch_optional(&state.pool)
    .await?
    .flatten();
    if reconciled.is_some() {
        return Err(AppError::Conflict(
            "période rapprochée : réouverture interdite".into(),
        ));
    }
    sqlx::query("DELETE FROM accounting_periods WHERE store_id = $1 AND period_month = $2")
        .bind(store_id)
        .bind(&month)
        .execute(&state.pool)
        .await?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Some(uid),
        None,
        "compta.period.reopen",
        Some("accounting_period"),
        Some(&month),
        serde_json::json!({ "periodMonth": month }),
    )
    .await;
    Ok(Json(
        serde_json::json!({ "periodMonth": month, "status": "open" }),
    ))
}

/// Rapprochement d'une période clôturée — permission `accounting.validate`.
/// Atteste l'écart déclaré/calculé avec une note horodatée ; fige la période.
#[utoipa::path(post, path = "/v1/stores/{id}/compta/periods/{month}/reconcile", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ("month" = String, Path, description = "Mois « YYYY-MM »")),
    request_body = ReconcileInput,
    responses(
        (status = 200, description = "Période rapprochée", body = PeriodDto),
        (status = 409, description = "Période non clôturée : rapprochement impossible")
    ))]
pub async fn reconcile_period(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, month)): Path<(Uuid, String)>,
    Json(body): Json<ReconcileInput>,
) -> AppResult<Json<PeriodDto>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "accounting.validate").await?;
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    let row: PeriodDto = sqlx::query_as(
        "UPDATE accounting_periods SET reconciled_by = $1, reconciled_at = now(), reconcile_note = $2 \
         WHERE store_id = $3 AND period_month = $4 AND status = 'closed' \
         RETURNING id, store_id, period_month, status, snapshot, closed_by, \
             to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS closed_at, \
             reconciled_by, \
             to_char(reconciled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS reconciled_at, \
             reconcile_note",
    )
    .bind(uid)
    .bind(body.note.clone().unwrap_or_default())
    .bind(store_id)
    .bind(&month)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| AppError::Conflict("période non clôturée : rapprochement impossible".into()))?;
    crate::audit::record(
        &state.pool,
        Some(store_id),
        Some(uid),
        None,
        "compta.period.reconcile",
        Some("accounting_period"),
        Some(&month),
        serde_json::json!({ "note": body.note }),
    )
    .await;
    Ok(Json(row))
}

/// Consolidation mensuelle d'un magasin — permission `accounting.view`.
/// `?format=csv` exporte la table mensuelle (import comptable central).
#[utoipa::path(get, path = "/v1/stores/{id}/compta/consolidation", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin"), ConsolidationQuery),
    responses(
        (status = 200, description = "Agrégats mensuels (JSON ou CSV)", body = StoreConsolidationDto),
        (status = 403, description = "Permission requise")
    ))]
pub async fn store_consolidation(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<ConsolidationQuery>,
) -> AppResult<axum::response::Response> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "accounting.view").await?;
    let months = q.months.clamp(1, 60);
    let dto = build_store_consolidation(&state.pool, store_id, months).await?;
    if q.format.as_deref() == Some("csv") {
        let mut csv = String::from(
            "month,sales_count,revenue,refunds,cash_in,cash_out,variance_total,events_count\n",
        );
        for m in &dto.months {
            csv.push_str(&format!(
                "{},{},{},{},{},{},{},{}\n",
                m.month,
                m.sales_count,
                m.revenue,
                m.refunds,
                m.cash_in,
                m.cash_out,
                m.variance_total,
                m.events_count
            ));
        }
        return Ok((
            StatusCode::OK,
            [
                ("content-type", "text/csv; charset=utf-8"),
                (
                    "content-disposition",
                    "attachment; filename=\"consolidation.csv\"",
                ),
            ],
            csv,
        )
            .into_response());
    }
    Ok(Json(dto).into_response())
}

async fn build_store_consolidation(
    pool: &sqlx::PgPool,
    store_id: Uuid,
    months: i64,
) -> AppResult<StoreConsolidationDto> {
    #[derive(sqlx::FromRow)]
    struct Meta {
        store_code: String,
        name: String,
    }
    let meta: Meta = sqlx::query_as("SELECT store_code, name FROM stores WHERE id = $1")
        .bind(store_id)
        .fetch_one(pool)
        .await?;
    let mut out = Vec::with_capacity(months as usize);
    for month in last_months(months) {
        let (since, until) = month_bounds(&month)?;
        let mut dto: MonthConsolidationDto = aggregate_window(pool, store_id, &since, &until)
            .await?
            .into();
        dto.month = month;
        out.push(dto);
    }
    Ok(StoreConsolidationDto {
        store_id,
        store_code: meta.store_code,
        store_name: meta.name,
        generated_at: Utc::now().to_rfc3339(),
        months: out,
    })
}

// ---------- Consolidation multi-magasins (propriétaire) ----------

/// Consolidation comptable centrale de tous les magasins du compte —
/// permission plateforme `reports.consolidated.view` (§16.2).
#[utoipa::path(get, path = "/v1/reports/compta-consolidated", tag = "comptabilité",
    security(("bearerAuth" = [])),
    params(ConsolidationQuery),
    responses(
        (status = 200, description = "Consolidation multi-magasins + totaux par mois", body = ConsolidatedComptaDto),
        (status = 403, description = "Permission requise")
    ))]
pub async fn owner_consolidation(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(q): Query<ConsolidationQuery>,
) -> AppResult<Json<ConsolidatedComptaDto>> {
    let uid = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    rbac::require_permission_any_store(&state.pool, &auth.user_id, "reports.consolidated.view")
        .await?;
    let months = q.months.clamp(1, 60);

    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
    }
    let stores: Vec<Row> = sqlx::query_as(
        "SELECT id FROM stores WHERE owner_account_id = $1 AND status = 'active' ORDER BY name",
    )
    .bind(uid)
    .fetch_all(&state.pool)
    .await?;

    let mut all = Vec::with_capacity(stores.len());
    for s in &stores {
        all.push(build_store_consolidation(&state.pool, s.id, months).await?);
    }

    // Totaux par mois : fusion de tous les magasins du compte.
    let mut totals: Vec<MonthConsolidationDto> = last_months(months)
        .into_iter()
        .map(|m| MonthConsolidationDto {
            month: m,
            sales_count: 0,
            revenue: 0,
            refunds: 0,
            cash_in: 0,
            cash_out: 0,
            variance_total: 0,
            events_count: 0,
        })
        .collect();
    for s in &all {
        for (i, m) in s.months.iter().enumerate() {
            let t = totals.get_mut(i).expect("mêmes fenêtres mensuelles");
            t.sales_count += m.sales_count;
            t.revenue += m.revenue;
            t.refunds += m.refunds;
            t.cash_in += m.cash_in;
            t.cash_out += m.cash_out;
            t.variance_total += m.variance_total;
            t.events_count += m.events_count;
        }
    }
    Ok(Json(ConsolidatedComptaDto {
        generated_at: Utc::now().to_rfc3339(),
        months_count: months,
        stores: all,
        totals,
    }))
}

// ---------- Garde de synchronisation ----------

/// Garde « périodes clôturées » : retourne le mois clôturé contenant la date
/// de l'événement, sinon None. Appelée par `apply_event` (routes/sync.rs)
/// AVANT insertion pour les entités financières — la réouverture reste
/// possible côté propriétaire, l'événement peut alors être repoussé sans perte.
pub async fn period_closed(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    occurred_at: &str,
) -> AppResult<Option<String>> {
    let month: Option<String> = sqlx::query_scalar(
        "SELECT period_month FROM accounting_periods \
         WHERE store_id = $1 AND status = 'closed' \
           AND $2::timestamptz >= (period_month || '-01')::timestamptz \
           AND $2::timestamptz < ((period_month || '-01')::timestamptz + interval '1 month') \
         LIMIT 1",
    )
    .bind(store_id)
    .bind(occurred_at)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(month.map(|m| format!("période comptable {m} clôturée — événement rejeté (réouverture par le propriétaire requise)")))
}

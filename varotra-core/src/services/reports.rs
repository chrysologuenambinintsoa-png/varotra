//! Rapports et analyses — toutes les données proviennent de la base réelle.

use crate::errors::CoreResult;
use crate::util;
use rusqlite::Connection;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardData {
    pub revenue_today: i64,
    pub revenue_month: i64,
    pub sales_count_today: i64,
    pub avg_basket_today: i64,
    pub gross_profit_month: i64,
    pub expenses_month: i64,
    pub losses_month: i64,
    pub stock_value: i64,
    pub out_of_stock: i64,
    pub near_expiry: i64,
    pub customer_debts: i64,
    pub supplier_debts: i64,
    pub series_daily: Vec<(String, i64)>,
    pub series_monthly: Vec<(String, i64, i64)>,
    pub series_hourly: Vec<(String, i64)>,
    pub by_category: Vec<(String, i64)>,
    pub by_payment: Vec<(String, i64)>,
    pub new_customers: i64,
    pub loyal_customers: i64,
    pub expense_by_category: Vec<(String, i64)>,
    pub top_products: Vec<(String, i64, i64)>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevenueAnalytics {
    pub year: i32,
    pub revenue: i64,
    pub gross_profit: i64,
    pub expenses: i64,
    pub net_result: i64,
    pub target_revenue: i64,
    pub monthly: Vec<RevenueMonth>,
    pub by_category: Vec<RevenueCategory>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevenueMonth {
    pub month: String,
    pub revenue: i64,
    pub expenses: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevenueCategory {
    pub name: String,
    pub revenue: i64,
    pub margin: i64,
    pub margin_rate: f64,
}

fn scalar(
    conn: &Connection,
    sql: &str,
    params: &[&dyn rusqlite::types::ToSql],
    default: i64,
) -> i64 {
    conn.query_row(sql, params, |r| r.get(0)).unwrap_or(default)
}

pub fn revenue_analytics(conn: &Connection, year: i32) -> CoreResult<RevenueAnalytics> {
    if !(1000..=9999).contains(&year) {
        return Err(crate::errors::CoreError::Invalid(
            "année de revenus invalide".into(),
        ));
    }

    let year_start = format!("{year}-01-01");
    let year_end = format!("{year}-12-31");
    let previous_start = format!("{}-01-01", year - 1);
    let previous_end = format!("{}-12-31", year - 1);
    let revenue = super::finance::revenue_total(conn, &year_start, &year_end)?;
    let gross_profit = gross_profit(conn, &year_start, &year_end)?;
    let expenses = conn.query_row(
        "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
        rusqlite::params![year_start, year_end],
        |row| row.get::<_, i64>(0),
    )?;
    let target_revenue = super::finance::revenue_total(conn, &previous_start, &previous_end)?;

    let mut monthly = Vec::with_capacity(12);
    for month in 1..=12 {
        let from = format!("{year}-{month:02}-01");
        let to = format!("{year}-{month:02}-31");
        let month_revenue = super::finance::revenue_total(conn, &from, &to)?;
        let month_expenses = conn.query_row(
            "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
            rusqlite::params![from, to],
            |row| row.get::<_, i64>(0),
        )?;
        monthly.push(RevenueMonth {
            month: from,
            revenue: month_revenue,
            expenses: month_expenses,
        });
    }

    let mut stmt = conn.prepare(
        "WITH category_events AS (
             SELECT COALESCE(c.name,'Autres') AS name,
                    COALESCE(SUM(si.line_total),0) AS sales_revenue,
                    COALESCE(SUM((si.quantity * si.unit_cost + 500) / 1000),0) AS cost,
                    0 AS refunds,
                    0 AS restored_cost
             FROM sale_items si
             JOIN sales s ON s.id=si.sale_id
                 AND s.status IN ('completed','partially_refunded','refunded')
                 AND s.sale_date>=?1 AND s.sale_date<=?2
             LEFT JOIN products p ON p.id=si.product_id
             LEFT JOIN categories c ON c.id=p.category_id
             GROUP BY COALESCE(c.name,'Autres')
             UNION ALL
             SELECT COALESCE(c.name,'Autres'),
                    0,
                    0,
                    COALESCE(SUM(ri.line_total),0),
                    COALESCE(SUM(CASE WHEN ri.restocked=1
                        THEN (ri.quantity * si.unit_cost + 500) / 1000 ELSE 0 END),0)
             FROM refunds r
             JOIN refund_items ri ON ri.refund_id=r.id
             JOIN sale_items si ON si.id=ri.sale_item_id
             LEFT JOIN products p ON p.id=si.product_id
             LEFT JOIN categories c ON c.id=p.category_id
             WHERE SUBSTR(r.created_at,1,10)>=?1 AND SUBSTR(r.created_at,1,10)<=?2
             GROUP BY COALESCE(c.name,'Autres')
         )
         SELECT name,
                SUM(sales_revenue)-SUM(refunds) AS revenue,
                SUM(sales_revenue)-SUM(cost)-SUM(refunds)+SUM(restored_cost) AS margin
         FROM category_events
         GROUP BY name
         ORDER BY revenue DESC, name",
    )?;
    let category_totals = stmt
        .query_map(rusqlite::params![year_start, year_end], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let by_category = category_totals
        .into_iter()
        .map(|(name, revenue, margin)| RevenueCategory {
            name,
            revenue,
            margin,
            margin_rate: if revenue > 0 {
                margin as f64 * 100.0 / revenue as f64
            } else {
                0.0
            },
        })
        .collect();

    Ok(RevenueAnalytics {
        year,
        revenue,
        gross_profit,
        expenses,
        net_result: gross_profit - expenses,
        target_revenue,
        monthly,
        by_category,
    })
}

pub fn dashboard(
    conn: &Connection,
    warehouse_id: &str,
    expiry_days: i64,
) -> CoreResult<DashboardData> {
    let today = util::today();
    let month_start = format!("{}-01", &today[0..7]);
    let month_end = format!("{}-31", &today[0..7]);
    let since14 = util::add_days(&today, -13);
    let since30 = util::add_days(&today, -30);
    let expiry_limit = util::add_days(&today, expiry_days);

    let sales_total_today = scalar(conn,
        "SELECT COALESCE(SUM(total),0) FROM sales WHERE sale_date=?1 AND status IN ('completed','partially_refunded','refunded')", &[&today], 0);
    let revenue_today = super::finance::revenue_total(conn, &today, &today)?;
    let revenue_month = super::finance::revenue_total(conn, &month_start, &month_end)?;
    let sales_count_today = scalar(conn,
        "SELECT COUNT(*) FROM sales WHERE sale_date=?1 AND status IN ('completed','partially_refunded','refunded')", &[&today], 0);
    let avg_basket_today = if sales_count_today > 0 {
        sales_total_today / sales_count_today
    } else {
        0
    };
    let gross_profit_month = gross_profit(conn, &month_start, &month_end)?;

    let expenses_month = scalar(
        conn,
        "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
        &[&month_start, &month_end],
        0,
    );
    let losses_month = scalar(conn,
        "SELECT COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0) FROM losses WHERE loss_date>=?1 AND loss_date<=?2", &[&month_start, &month_end], 0);

    let stock_value = scalar(conn,
        "SELECT COALESCE(SUM(CASE WHEN quantity>0 THEN quantity*cump_cost/1000 ELSE 0 END),0) FROM stock_levels", &[], 0);
    let out_of_stock = scalar(
        conn,
        "SELECT COUNT(*) FROM stock_levels sl JOIN products p ON p.id=sl.product_id
         WHERE p.status='active' AND p.track_stock=1 AND sl.quantity<=0",
        &[],
        0,
    );
    let near_expiry = scalar(conn,
        "SELECT COUNT(*) FROM stock_lots l JOIN products p ON p.id=l.product_id
         WHERE p.status='active' AND l.status='available' AND l.quantity>0 AND l.expires_at IS NOT NULL AND l.expires_at<=?1",
        &[&expiry_limit], 0);
    let customer_debts = scalar(
        conn,
        "SELECT COALESCE(SUM(balance),0) FROM customers WHERE balance>0",
        &[],
        0,
    );
    let supplier_debts = scalar(
        conn,
        "SELECT COALESCE(SUM(balance),0) FROM suppliers WHERE balance>0",
        &[],
        0,
    );

    // Évolution des ventes (14 jours)
    let mut series_daily = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT event_date, COALESCE(SUM(amount),0) FROM (
                 SELECT sale_date AS event_date, total AS amount FROM sales
                 WHERE sale_date>=?1 AND sale_date<=?2 AND status IN ('completed','partially_refunded','refunded')
                 UNION ALL
                 SELECT SUBSTR(created_at,1,10), -amount FROM refunds
                 WHERE SUBSTR(created_at,1,10)>=?1 AND SUBSTR(created_at,1,10)<=?2
             ) GROUP BY event_date",
        )?;
        let rows = stmt
            .query_map(rusqlite::params![since14, today], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>();
        for i in (0..14).rev() {
            let d = util::add_days(&today, -i);
            let v = rows
                .iter()
                .find(|(date, _)| *date == d)
                .map(|(_, v)| *v)
                .unwrap_or(0);
            series_daily.push((d, v));
        }
    }

    let year = &today[..4];
    let mut series_monthly = Vec::with_capacity(12);
    for month in 1..=12 {
        let month_start = format!("{year}-{month:02}-01");
        let month_end = format!("{year}-{month:02}-31");
        let revenue = super::finance::revenue_total(conn, &month_start, &month_end)?;
        let expenses = scalar(
            conn,
            "SELECT COALESCE(SUM(amount),0) FROM expenses
             WHERE expense_date>=?1 AND expense_date<=?2",
            &[&month_start, &month_end],
            0,
        );
        series_monthly.push((month_start, revenue, expenses));
    }

    let (new_customers, loyal_customers) = customer_loyalty(conn, &since30, &today)?;

    // Ventes par heure du jour
    let mut series_hourly = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT SUBSTR(created_at,12,2), COALESCE(SUM(total),0) FROM sales
             WHERE sale_date=?1 AND status='completed' GROUP BY SUBSTR(created_at,12,2)",
        )?;
        let rows = stmt
            .query_map([&today], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>();
        for h in 0..24 {
            let key = format!("{:02}", h);
            let v = rows
                .iter()
                .find(|(hh, _)| *hh == key)
                .map(|(_, v)| *v)
                .unwrap_or(0);
            if v > 0 {
                series_hourly.push((format!("{}:00", key), v));
            }
        }
    }

    // Répartition par catégorie (30 jours)
    let by_category;
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(c.name,'Autres'), COALESCE(SUM(si.line_total),0)
             FROM sale_items si
             JOIN sales s ON s.id=si.sale_id AND s.status='completed' AND s.sale_date>=?1
             LEFT JOIN products p ON p.id=si.product_id
             LEFT JOIN categories c ON c.id=p.category_id
             GROUP BY c.name ORDER BY 2 DESC LIMIT 10",
        )?;
        by_category = stmt
            .query_map([&since30], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .filter_map(|x| x.ok())
            .collect();
    }

    // Modes de paiement (30 jours)
    let by_payment;
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(m.name,'—'), COALESCE(SUM(sp.amount_main),0)
             FROM sale_payments sp
             JOIN sales s ON s.id=sp.sale_id AND s.status='completed' AND s.sale_date>=?1
             LEFT JOIN payment_modes m ON m.id=sp.method_id
             GROUP BY m.name ORDER BY 2 DESC",
        )?;
        by_payment = stmt
            .query_map([&since30], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .filter_map(|x| x.ok())
            .collect();
    }

    // Dépenses par catégorie (mois)
    let expense_by_category;
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(ec.name,'Autres'), COALESCE(SUM(e.amount),0) FROM expenses e
             LEFT JOIN expense_categories ec ON ec.id=e.category_id
             WHERE e.expense_date>=?1 AND e.expense_date<=?2
             GROUP BY ec.name ORDER BY 2 DESC",
        )?;
        expense_by_category = stmt
            .query_map(rusqlite::params![month_start, month_end], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .filter_map(|x| x.ok())
            .collect();
    }

    // Produits les plus vendus (30 jours)
    let top_products;
    {
        let mut stmt = conn.prepare(
            "SELECT si.name_snapshot, COALESCE(SUM(si.quantity),0), COALESCE(SUM(si.line_total),0)
             FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.status='completed' AND s.sale_date>=?1
             GROUP BY si.name_snapshot ORDER BY 2 DESC LIMIT 10",
        )?;
        top_products = stmt
            .query_map([&since30], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })?
            .filter_map(|x| x.ok())
            .collect();
    }

    let _ = warehouse_id;
    Ok(DashboardData {
        revenue_today,
        revenue_month,
        sales_count_today,
        avg_basket_today,
        gross_profit_month,
        expenses_month,
        losses_month,
        stock_value,
        out_of_stock,
        near_expiry,
        customer_debts,
        supplier_debts,
        series_daily,
        series_monthly,
        series_hourly,
        by_category,
        by_payment,
        new_customers,
        loyal_customers,
        expense_by_category,
        top_products,
    })
}

/// Rapport des ventes par jour.
pub fn sales_report(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT s.sale_date, COUNT(*), COALESCE(SUM(s.total),0), COALESCE(SUM(s.tax_total),0),
                COALESCE(SUM(s.cost_total),0)
         FROM sales s WHERE s.sale_date>=?1 AND s.sale_date<=?2 AND s.status='completed'
         GROUP BY s.sale_date ORDER BY s.sale_date",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "count": r.get::<_, i64>(1)?,
                "revenue": r.get::<_, i64>(2)?,
                "tax": r.get::<_, i64>(3)?,
                "cost": r.get::<_, i64>(4)?,
                "profit": r.get::<_, i64>(2)? - r.get::<_, i64>(4)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Répartition des paiements par mode sur une période.
pub fn payment_methods_report(
    conn: &Connection,
    from: &str,
    to: &str,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT COALESCE(m.name,'—'), COUNT(DISTINCT s.id), COALESCE(SUM(sp.amount_main),0)
         FROM sale_payments sp
         JOIN sales s ON s.id=sp.sale_id AND s.status='completed'
             AND s.sale_date>=?1 AND s.sale_date<=?2
         LEFT JOIN payment_modes m ON m.id=sp.method_id
         GROUP BY COALESCE(m.name,'—')
         ORDER BY 3 DESC, 1",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok(serde_json::json!({
                "method": r.get::<_, String>(0)?,
                "salesCount": r.get::<_, i64>(1)?,
                "amount": r.get::<_, i64>(2)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Produits vendus (quantité et chiffre) — tri décroissant ou croissant.
pub fn products_report(
    conn: &Connection,
    from: &str,
    to: &str,
    ascending: bool,
    limit: i64,
) -> CoreResult<Vec<serde_json::Value>> {
    let order = if ascending { "ASC" } else { "DESC" };
    let mut stmt = conn.prepare(&format!(
        "SELECT si.name_snapshot, COALESCE(SUM(si.quantity),0), COALESCE(SUM(si.line_total),0),
                COALESCE(SUM(si.quantity*si.unit_cost),0)
         FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.status='completed' AND s.sale_date>=?1 AND s.sale_date<=?2
         GROUP BY si.name_snapshot ORDER BY 3 {} LIMIT ?3",
        order
    ))?;
    let rows = stmt
        .query_map(rusqlite::params![from, to, limit], |r| {
            Ok(serde_json::json!({
                "product": r.get::<_, String>(0)?,
                "quantity": r.get::<_, i64>(1)?,
                "revenue": r.get::<_, i64>(2)?,
                "cost": r.get::<_, i64>(3)?,
                "margin": r.get::<_, i64>(2)? - r.get::<_, i64>(3)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Performance des employés (caissiers) sur la période.
pub fn employee_performance(
    conn: &Connection,
    from: &str,
    to: &str,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT u.full_name, COUNT(s.id), COALESCE(SUM(s.total),0), COALESCE(AVG(s.total),0)
         FROM sales s JOIN users u ON u.id=s.user_id
         WHERE s.sale_date>=?1 AND s.sale_date<=?2 AND s.status='completed'
         GROUP BY u.id, u.full_name ORDER BY 3 DESC",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok(serde_json::json!({
                "employee": r.get::<_, String>(0)?,
                "salesCount": r.get::<_, i64>(1)?,
                "revenue": r.get::<_, i64>(2)?,
                "avgBasket": r.get::<_, i64>(3)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Marges par produit.
pub fn margins_report(
    conn: &Connection,
    from: &str,
    to: &str,
    limit: i64,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT si.name_snapshot, COALESCE(SUM(si.line_ht),0), COALESCE(SUM(si.quantity*si.unit_cost),0),
                COALESCE(SUM(si.line_ht),0) - COALESCE(SUM(si.quantity*si.unit_cost),0) AS margin,
                CASE WHEN COALESCE(SUM(si.line_ht),0)>0
                     THEN CAST(100.0*(COALESCE(SUM(si.line_ht),0) - COALESCE(SUM(si.quantity*si.unit_cost),0)) AS INTEGER)/COALESCE(SUM(si.line_ht),0)
                     ELSE 0 END AS margin_pct_scaled
         FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.status='completed' AND s.sale_date>=?1 AND s.sale_date<=?2
         GROUP BY si.name_snapshot ORDER BY margin DESC LIMIT ?3",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![from, to, limit], |r| {
            Ok(serde_json::json!({
                "product": r.get::<_, String>(0)?,
                "revenueHt": r.get::<_, i64>(1)?,
                "cost": r.get::<_, i64>(2)?,
                "margin": r.get::<_, i64>(3)?,
                "marginPctScaled": r.get::<_, i64>(4)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

fn gross_profit(conn: &Connection, from: &str, to: &str) -> CoreResult<i64> {
    let sales_profit = conn.query_row(
        "SELECT COALESCE(SUM(total - cost_total),0) FROM sales
         WHERE sale_date>=?1 AND sale_date<=?2
           AND status IN ('completed','partially_refunded','refunded')",
        rusqlite::params![from, to],
        |r| r.get::<_, i64>(0),
    )?;
    let refunds = conn.query_row(
        "SELECT COALESCE(SUM(amount),0) FROM refunds
         WHERE SUBSTR(created_at,1,10)>=?1 AND SUBSTR(created_at,1,10)<=?2",
        rusqlite::params![from, to],
        |r| r.get::<_, i64>(0),
    )?;
    let returned_cost = conn.query_row(
        "SELECT COALESCE(SUM((ri.quantity * si.unit_cost + 500) / 1000),0)
         FROM refund_items ri
         JOIN refunds r ON r.id=ri.refund_id
         JOIN sale_items si ON si.id=ri.sale_item_id
         WHERE ri.restocked=1
           AND SUBSTR(r.created_at,1,10)>=?1 AND SUBSTR(r.created_at,1,10)<=?2",
        rusqlite::params![from, to],
        |r| r.get::<_, i64>(0),
    )?;
    Ok(sales_profit - refunds + returned_cost)
}

fn customer_loyalty(conn: &Connection, from: &str, to: &str) -> CoreResult<(i64, i64)> {
    conn.query_row(
        "WITH active_customers AS (
             SELECT DISTINCT customer_id FROM sales
             WHERE customer_id IS NOT NULL AND sale_date>=?1 AND sale_date<=?2
               AND status IN ('completed','partially_refunded','refunded')
         ),
         customer_cohorts AS (
             SELECT CASE WHEN EXISTS (
                 SELECT 1 FROM sales previous
                 WHERE previous.customer_id=active_customers.customer_id
                   AND previous.sale_date<?1
                   AND previous.status IN ('completed','partially_refunded','refunded')
             ) THEN 'loyal' ELSE 'new' END AS cohort
             FROM active_customers
         )
         SELECT COALESCE(SUM(CASE WHEN cohort='new' THEN 1 ELSE 0 END),0),
                COALESCE(SUM(CASE WHEN cohort='loyal' THEN 1 ELSE 0 END),0)
         FROM customer_cohorts",
        rusqlite::params![from, to],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
    )
    .map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::{
        customer_loyalty, dashboard, gross_profit, payment_methods_report, revenue_analytics,
    };
    use rusqlite::Connection;

    #[test]
    fn gross_profit_accounts_for_refunds_and_restocked_returns() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sales (id TEXT, sale_date TEXT, status TEXT, total INTEGER, cost_total INTEGER);
             CREATE TABLE refunds (id TEXT, sale_id TEXT, amount INTEGER, created_at TEXT);
             CREATE TABLE sale_items (id TEXT, sale_id TEXT, unit_cost INTEGER);
             CREATE TABLE refund_items (refund_id TEXT, sale_item_id TEXT, quantity INTEGER, restocked INTEGER);
             INSERT INTO sales VALUES ('sale-1', '2026-12-10', 'partially_refunded', 10000, 6000);
             INSERT INTO refunds VALUES ('refund-1', 'sale-1', 4000, '2026-12-11T10:00:00');
             INSERT INTO refunds VALUES ('refund-2', 'sale-1', 1000, '2026-12-11T11:00:00');
             INSERT INTO sale_items VALUES ('item-1', 'sale-1', 6000);
             INSERT INTO sale_items VALUES ('item-2', 'sale-1', 4000);
             INSERT INTO refund_items VALUES ('refund-1', 'item-1', 500, 1);
             INSERT INTO refund_items VALUES ('refund-2', 'item-2', 250, 0);",
        )
        .unwrap();

        assert_eq!(
            gross_profit(&conn, "2026-12-01", "2026-12-31").unwrap(),
            2000
        );
    }

    #[test]
    fn customer_loyalty_separates_first_time_and_returning_customers() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sales (customer_id TEXT, sale_date TEXT, status TEXT);
             INSERT INTO sales VALUES ('loyal', '2026-10-25', 'completed');
             INSERT INTO sales VALUES ('loyal', '2026-12-05', 'completed');
             INSERT INTO sales VALUES ('new', '2026-12-06', 'completed');
             INSERT INTO sales VALUES (NULL, '2026-12-06', 'completed');
             INSERT INTO sales VALUES ('cancelled', '2026-12-06', 'cancelled');",
        )
        .unwrap();

        assert_eq!(
            customer_loyalty(&conn, "2026-11-13", "2026-12-12").unwrap(),
            (1, 1)
        );
    }

    #[test]
    fn payment_methods_report_groups_completed_sales_in_the_requested_period() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sales (id TEXT, sale_date TEXT, status TEXT);
             CREATE TABLE sale_payments (sale_id TEXT, method_id TEXT, amount_main INTEGER);
             CREATE TABLE payment_modes (id TEXT, name TEXT);
             INSERT INTO payment_modes VALUES ('cash', 'Cash'), ('card', 'Card');
             INSERT INTO sales VALUES
                 ('sale-1', '2026-03-10', 'completed'),
                 ('sale-2', '2026-03-11', 'completed'),
                 ('sale-cancelled', '2026-03-12', 'cancelled'),
                 ('sale-outside', '2026-04-01', 'completed');
             INSERT INTO sale_payments VALUES
                 ('sale-1', 'cash', 400), ('sale-1', 'cash', 600),
                 ('sale-2', 'card', 2000),
                 ('sale-cancelled', 'cash', 5000),
                 ('sale-outside', 'cash', 7000);",
        )
        .unwrap();

        let rows = payment_methods_report(&conn, "2026-03-01", "2026-03-31").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["method"], "Card");
        assert_eq!(rows[0]["salesCount"], 1);
        assert_eq!(rows[0]["amount"], 2000);
        assert_eq!(rows[1]["method"], "Cash");
        assert_eq!(rows[1]["salesCount"], 1);
        assert_eq!(rows[1]["amount"], 1000);
    }

    #[test]
    fn dashboard_returns_complete_serializable_chart_data() {
        let conn = crate::db::open_memory().unwrap();
        let data = dashboard(&conn, "", 30).unwrap();
        let value = serde_json::to_value(data).unwrap();

        assert_eq!(value["seriesMonthly"].as_array().unwrap().len(), 12);
        assert_eq!(value["seriesDaily"].as_array().unwrap().len(), 14);
        assert!(value["newCustomers"].is_number());
        assert!(value["loyalCustomers"].is_number());
    }

    #[test]
    fn revenue_analytics_uses_sales_refunds_expenses_and_category_costs() {
        let conn = crate::db::open_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO warehouses (id, name) VALUES ('wh-revenue-test', 'Revenue test');
             INSERT INTO users (id, username, full_name, password_hash, created_at, updated_at)
                 VALUES ('user-revenue-test', 'revenue-test', 'Revenue test', 'hash', '2026-01-01', '2026-01-01');
             INSERT INTO categories (id, name, created_at, updated_at)
                 VALUES ('cat-revenue-test', 'Épicerie', '2026-01-01', '2026-01-01');
             INSERT INTO products (id, name, category_id, created_at, updated_at)
                 VALUES ('product-revenue-test', 'Riz', 'cat-revenue-test', '2026-01-01', '2026-01-01');
             INSERT INTO sales (id, sale_no, warehouse_id, user_id, status, sale_date, total, cost_total, created_at)
                 VALUES ('sale-2026', 'V-2026', 'wh-revenue-test', 'user-revenue-test', 'partially_refunded', '2026-05-12', 10000, 6000, '2026-05-12T10:00:00'),
                        ('sale-2025', 'V-2025', 'wh-revenue-test', 'user-revenue-test', 'completed', '2025-06-12', 5000, 3000, '2025-06-12T10:00:00');
             INSERT INTO sale_items (id, sale_id, product_id, name_snapshot, quantity, unit_price, line_ht, line_total, unit_cost)
                 VALUES ('item-2026', 'sale-2026', 'product-revenue-test', 'Riz', 1000, 10000, 10000, 10000, 6000),
                        ('item-2025', 'sale-2025', 'product-revenue-test', 'Riz', 1000, 5000, 5000, 5000, 3000);
             INSERT INTO refunds (id, refund_no, sale_id, amount, created_at)
                 VALUES ('refund-2026', 'R-2026', 'sale-2026', 2000, '2026-05-13T10:00:00');
             INSERT INTO refund_items (id, refund_id, sale_item_id, product_id, quantity, line_total, restocked)
                 VALUES ('return-2026', 'refund-2026', 'item-2026', 'product-revenue-test', 200, 2000, 1);
             INSERT INTO expenses (id, expense_date, amount, created_at)
                 VALUES ('expense-2026', '2026-05-14', 1000, '2026-05-14T10:00:00');",
        )
        .unwrap();

        let data = revenue_analytics(&conn, 2026).unwrap();
        assert_eq!(data.revenue, 8000);
        assert_eq!(data.gross_profit, 3200);
        assert_eq!(data.expenses, 1000);
        assert_eq!(data.net_result, 2200);
        assert_eq!(data.target_revenue, 5000);
        assert_eq!(data.monthly.len(), 12);
        assert_eq!(data.monthly[4].revenue, 8000);
        assert_eq!(data.monthly[4].expenses, 1000);
        assert_eq!(data.by_category[0].name, "Épicerie");
        assert_eq!(data.by_category[0].revenue, 8000);
        assert_eq!(data.by_category[0].margin, 3200);
        assert_eq!(data.by_category[0].margin_rate, 40.0);
    }
}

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
    pub series_hourly: Vec<(String, i64)>,
    pub by_category: Vec<(String, i64)>,
    pub by_payment: Vec<(String, i64)>,
    pub expense_by_category: Vec<(String, i64)>,
    pub top_products: Vec<(String, i64, i64)>,
}

fn scalar(conn: &Connection, sql: &str, params: &[&dyn rusqlite::types::ToSql], default: i64) -> i64 {
    conn.query_row(sql, params, |r| r.get(0)).unwrap_or(default)
}

pub fn dashboard(conn: &Connection, warehouse_id: &str, expiry_days: i64) -> CoreResult<DashboardData> {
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
    let avg_basket_today = if sales_count_today > 0 { sales_total_today / sales_count_today } else { 0 };
    let gross_profit_month = scalar(conn,
        "SELECT COALESCE(SUM(total - cost_total),0) FROM sales WHERE sale_date>=?1 AND sale_date<=?2 AND status='completed'", &[&month_start, &month_end], 0);

    let expenses_month = scalar(conn,
        "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2", &[&month_start, &month_end], 0);
    let losses_month = scalar(conn,
        "SELECT COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0) FROM losses WHERE loss_date>=?1 AND loss_date<=?2", &[&month_start, &month_end], 0);

    let stock_value = scalar(conn,
        "SELECT COALESCE(SUM(CASE WHEN quantity>0 THEN quantity*cump_cost/1000 ELSE 0 END),0) FROM stock_levels", &[], 0);
    let out_of_stock = scalar(conn,
        "SELECT COUNT(*) FROM stock_levels sl JOIN products p ON p.id=sl.product_id
         WHERE p.status='active' AND p.track_stock=1 AND sl.quantity<=0", &[], 0);
    let near_expiry = scalar(conn,
        "SELECT COUNT(*) FROM stock_lots l JOIN products p ON p.id=l.product_id
         WHERE p.status='active' AND l.status='available' AND l.quantity>0 AND l.expires_at IS NOT NULL AND l.expires_at<=?1",
        &[&expiry_limit], 0);
    let customer_debts = scalar(conn, "SELECT COALESCE(SUM(balance),0) FROM customers WHERE balance>0", &[], 0);
    let supplier_debts = scalar(conn, "SELECT COALESCE(SUM(balance),0) FROM suppliers WHERE balance>0", &[], 0);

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
            let v = rows.iter().find(|(date, _)| *date == d).map(|(_, v)| *v).unwrap_or(0);
            series_daily.push((d, v));
        }
    }

    // Ventes par heure du jour
    let mut series_hourly = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT SUBSTR(created_at,12,2), COALESCE(SUM(total),0) FROM sales
             WHERE sale_date=?1 AND status='completed' GROUP BY SUBSTR(created_at,12,2)",
        )?;
        let rows = stmt
            .query_map([&today], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>();
        for h in 0..24 {
            let key = format!("{:02}", h);
            let v = rows.iter().find(|(hh, _)| *hh == key).map(|(_, v)| *v).unwrap_or(0);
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
            .query_map([&since30], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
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
            .query_map([&since30], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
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
            .query_map(rusqlite::params![month_start, month_end], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .filter_map(|x| x.ok())
            .collect();
    }

    // Produits les plus vendus (30 jours)
    let top_products;
    {
        let mut stmt = conn.prepare(
            "SELECT si.name_snapshot, COALESCE(SUM(si.quantity),0), COALESCE(SUM(si.line_total),0)
             FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.status='completed' AND s.sale_date>=?1
             GROUP BY si.name_snapshot ORDER BY 3 DESC LIMIT 10",
        )?;
        top_products = stmt
            .query_map([&since30], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))?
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
        series_hourly,
        by_category,
        by_payment,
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

/// Produits vendus (quantité et chiffre) — tri décroissant ou croissant.
pub fn products_report(conn: &Connection, from: &str, to: &str, ascending: bool, limit: i64) -> CoreResult<Vec<serde_json::Value>> {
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
pub fn employee_performance(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<serde_json::Value>> {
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
pub fn margins_report(conn: &Connection, from: &str, to: &str, limit: i64) -> CoreResult<Vec<serde_json::Value>> {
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

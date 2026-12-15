//! Dépenses, revenus et pertes financières — module centralisé.
//! Les ventes sont comptabilisées par le moteur de vente : ce module enregistre
//! uniquement les recettes complémentaires, sans jamais dupliquer les ventes.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};

/// Compte comptable par code de catégorie de dépense.
fn expense_account_for(cat_code: Option<&str>) -> &'static str {
    match cat_code.unwrap_or("") {
        "RENT" => "622",
        "TRANSPORT" => "611",
        "SALARY" => "641",
        "INTERNET" => "628",
        "MAINT" => "624",
        "TAXES" => "659",
        "ELEC" | "WATER" | "SUPPLIES" => "605",
        _ => "658",
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseInput {
    pub category_id: Option<String>,
    pub expense_date: String,
    pub amount: i64,
    pub method_id: String,
    pub description: Option<String>,
    pub receipt_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseResult {
    pub id: String,
    pub expense_no: String,
    pub entry_id: String,
}

pub fn add_expense(
    tx: &Transaction,
    store_id: &str,
    input: &ExpenseInput,
    user_id: &str,
) -> CoreResult<ExpenseResult> {
    if input.amount <= 0 {
        return Err(CoreError::Invalid(
            "montant : valeur positive attendue".into(),
        ));
    }
    if input.expense_date.len() != 10 {
        return Err(CoreError::Invalid("date de dépense invalide".into()));
    }
    let (expense_no, _) = util::next_sequence(tx, store_id, "expense", "DEP")?;
    let id = util::new_id();
    tx.execute(
        "INSERT INTO expenses (id, expense_no, category_id, expense_date, amount, currency, method_id,
             description, receipt_path, user_id, created_at)
         VALUES (?1,?2,?3,?4,?5,'MGA',?6,?7,?8,?9,?10)",
        rusqlite::params![id, expense_no, input.category_id, input.expense_date, input.amount,
            input.method_id, input.description, input.receipt_path, user_id, util::now_iso()],
    )?;
    let cat_code: Option<String> = input.category_id.as_ref().and_then(|cid| {
        tx.query_row(
            "SELECT code FROM expense_categories WHERE id=?1",
            [cid],
            |r| r.get(0),
        )
        .ok()
    });
    let account = expense_account_for(cat_code.as_deref());
    let entry_id = crate::services::accounting::post_entry(
        tx,
        store_id,
        "s_j_div",
        &input.expense_date,
        Some(expense_no.clone()),
        input.description.clone().or(Some("Dépense".into())),
        "expense",
        Some(&id),
        vec![
            crate::models::EntryLine {
                account_code: account.into(),
                debit: input.amount,
                credit: 0,
                label: "Dépense".into(),
            },
            crate::models::EntryLine {
                account_code: "571".into(),
                debit: 0,
                credit: input.amount,
                label: "Paiement".into(),
            },
        ],
        user_id,
    )?;
    tx.execute(
        "UPDATE expenses SET entry_id=?1 WHERE id=?2",
        rusqlite::params![entry_id, id],
    )?;
    // caisse physique
    crate::services::cash::record_cash_movement(
        tx,
        None,
        &input.method_id,
        -input.amount,
        "expense",
        Some(&id),
        input.description.as_deref(),
        user_id,
    )?;
    Ok(ExpenseResult {
        id,
        expense_no,
        entry_id,
    })
}

/// Suppression d'une dépense : contre-passation explicite (jamais silencieuse).
pub fn delete_expense(
    conn: &mut Connection,
    store_id: &str,
    expense_id: &str,
    user_id: &str,
) -> CoreResult<()> {
    let (amount, entry_id, date): (i64, Option<String>, String) = conn.query_row(
        "SELECT amount, entry_id, expense_date FROM expenses WHERE id=?1",
        [expense_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let tx = conn.transaction()?;
    if let Some(eid) = entry_id {
        let lines: Vec<(String, i64, i64)> = {
            let mut stmt = tx.prepare(
                "SELECT a.code, l.debit, l.credit FROM accounting_entry_lines l
                 JOIN accounting_accounts a ON a.id=l.account_id WHERE l.entry_id=?1",
            )?;
            let rows: Vec<(String, i64, i64)> = stmt
                .query_map([&eid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .filter_map(|x| x.ok())
                .collect();
            rows
        };
        let reversed: Vec<crate::models::EntryLine> = lines
            .iter()
            .map(|(c, d, cr)| crate::models::EntryLine {
                account_code: c.clone(),
                debit: *cr,
                credit: *d,
                label: "Annulation dépense".into(),
            })
            .collect();
        crate::services::accounting::post_entry(
            &tx,
            store_id,
            "s_j_div",
            &date,
            None,
            Some("Annulation de dépense".to_string()),
            "reversal",
            Some(expense_id),
            reversed,
            user_id,
        )?;
        tx.execute(
            "UPDATE accounting_entries SET status='reversed' WHERE id=?1",
            [&eid],
        )?;
    }
    tx.execute("DELETE FROM expenses WHERE id=?1", [expense_id])?;
    tx.commit()?;
    let _ = amount;
    Ok(())
}

pub fn list_expenses(
    conn: &Connection,
    from: &str,
    to: &str,
    category_id: Option<&str>,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let mut where_sql = String::from("e.expense_date>=?1 AND e.expense_date<=?2");
    if category_id.is_some() {
        where_sql.push_str(" AND e.category_id=?3");
    }
    let count_sql = format!("SELECT COUNT(*) FROM expenses e WHERE {}", where_sql);
    let total: i64 = if let Some(category_id) = category_id {
        conn.query_row(&count_sql, rusqlite::params![from, to, category_id], |r| {
            r.get(0)
        })?
    } else {
        conn.query_row(&count_sql, rusqlite::params![from, to], |r| r.get(0))?
    };
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT e.id, e.expense_no, e.expense_date, e.amount, e.description, e.receipt_path, e.user_id,
                ec.name, e.category_id, pm.name, u.full_name
         FROM expenses e LEFT JOIN expense_categories ec ON ec.id=e.category_id
         LEFT JOIN payment_modes pm ON pm.id=e.method_id
         LEFT JOIN users u ON u.id=e.user_id
         WHERE {} ORDER BY e.expense_date DESC LIMIT ?{} OFFSET ?{}",
        where_sql,
        if category_id.is_some() { 4 } else { 3 },
        if category_id.is_some() { 5 } else { 4 }
    ))?;
    let offset = (page.max(1) - 1) * page_size;
    let map = |r: &rusqlite::Row| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::json!({
            "id": r.get::<_, String>(0)?,
            "expenseNo": r.get::<_, Option<String>>(1)?,
            "expenseDate": r.get::<_, String>(2)?,
            "amount": r.get::<_, i64>(3)?,
            "description": r.get::<_, Option<String>>(4)?,
            "receiptPath": r.get::<_, Option<String>>(5)?,
            "userName": r.get::<_, Option<String>>(10)?,
            "categoryName": r.get::<_, Option<String>>(7)?,
            "categoryId": r.get::<_, Option<String>>(8)?,
            "methodName": r.get::<_, Option<String>>(9)?,
        }))
    };
    let items = if let Some(cat) = category_id {
        stmt.query_map(rusqlite::params![from, to, cat, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    } else {
        stmt.query_map(rusqlite::params![from, to, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    };
    Ok(crate::models::Page::new(items, total, page, page_size))
}

pub fn expense_analytics(conn: &Connection, from: &str, to: &str) -> CoreResult<serde_json::Value> {
    let from_date = NaiveDate::parse_from_str(from, "%Y-%m-%d")
        .map_err(|_| CoreError::Invalid("date de début invalide".into()))?;
    let to_date = NaiveDate::parse_from_str(to, "%Y-%m-%d")
        .map_err(|_| CoreError::Invalid("date de fin invalide".into()))?;
    if to_date < from_date {
        return Err(CoreError::Invalid(
            "la date de fin précède la date de début".into(),
        ));
    }

    let period_days = (to_date - from_date).num_days() + 1;
    let (previous_from, previous_to) = if from_date < to_date
        && from_date.day() == 1
        && from_date.year() == to_date.year()
        && from_date.month() == to_date.month()
    {
        let last_previous_month = from_date - Duration::days(1);
        let previous_from = last_previous_month
            .with_day(1)
            .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        let previous_to = last_previous_month
            .with_day(to_date.day().min(last_previous_month.day()))
            .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        (previous_from, previous_to)
    } else if from_date < to_date
        && from_date.month() == 1
        && from_date.day() == 1
        && from_date.year() == to_date.year()
    {
        let previous_year = to_date.year() - 1;
        let previous_from = NaiveDate::from_ymd_opt(previous_year, 1, 1)
            .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        let previous_month_start = NaiveDate::from_ymd_opt(previous_year, to_date.month(), 1)
            .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        let next_month_start = if to_date.month() == 12 {
            NaiveDate::from_ymd_opt(previous_year + 1, 1, 1)
        } else {
            NaiveDate::from_ymd_opt(previous_year, to_date.month() + 1, 1)
        }
        .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        let last_day = (next_month_start - Duration::days(1)).day();
        let previous_to = previous_month_start
            .with_day(to_date.day().min(last_day))
            .ok_or_else(|| CoreError::Invalid("période précédente invalide".into()))?;
        (previous_from, previous_to)
    } else {
        let previous_to = from_date - Duration::days(1);
        let previous_from = previous_to - Duration::days(period_days - 1);
        (previous_from, previous_to)
    };
    let previous_total: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
        rusqlite::params![
            previous_from.format("%Y-%m-%d").to_string(),
            previous_to.format("%Y-%m-%d").to_string()
        ],
        |r| r.get(0),
    )?;
    let (total, count, receipt_count): (i64, i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(amount),0), COUNT(*), COALESCE(SUM(CASE WHEN receipt_path IS NOT NULL AND receipt_path!='' THEN 1 ELSE 0 END),0)
         FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
        rusqlite::params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    let mut category_stmt = conn.prepare(
        "SELECT COALESCE(ec.name,'Autres charges'), SUM(e.amount)
         FROM expenses e LEFT JOIN expense_categories ec ON ec.id=e.category_id
         WHERE e.expense_date>=?1 AND e.expense_date<=?2
         GROUP BY ec.id, ec.name ORDER BY SUM(e.amount) DESC",
    )?;
    let categories = category_stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok(serde_json::json!({ "name": r.get::<_, String>(0)?, "value": r.get::<_, i64>(1)? }))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let year_start = NaiveDate::from_ymd_opt(to_date.year(), 1, 1)
        .ok_or_else(|| CoreError::Invalid("année de période invalide".into()))?;
    let year_end = NaiveDate::from_ymd_opt(to_date.year(), 12, 31)
        .ok_or_else(|| CoreError::Invalid("année de période invalide".into()))?;
    let mut monthly_stmt = conn.prepare(
        "SELECT SUBSTR(expense_date,1,7), SUM(amount)
         FROM expenses WHERE expense_date>=?1 AND expense_date<=?2
         GROUP BY SUBSTR(expense_date,1,7) ORDER BY SUBSTR(expense_date,1,7)",
    )?;
    let monthly = monthly_stmt
        .query_map(
            rusqlite::params![
                year_start.format("%Y-%m-%d").to_string(),
                year_end.format("%Y-%m-%d").to_string()
            ],
            |r| {
            Ok(serde_json::json!({ "month": r.get::<_, String>(0)?, "value": r.get::<_, i64>(1)? }))
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;

    let recent = list_expenses(conn, from, to, None, 1, 4)?.items;
    Ok(serde_json::json!({
        "total": total,
        "previousTotal": previous_total,
        "count": count,
        "receiptCount": receipt_count,
        "categories": categories,
        "monthly": monthly,
        "recent": recent,
    }))
}

const REVENUE_EVENTS_CTE: &str = "
    WITH events AS (
        SELECT 'sale:' || s.id AS id, 'sale' AS event_type, s.sale_date AS revenue_date,
               s.sale_no AS label, s.total AS amount, c.name AS description,
               COALESCE((
                   SELECT GROUP_CONCAT(pm.name, ', ')
                   FROM sale_payments sp
                   JOIN payment_modes pm ON pm.id=sp.method_id
                   WHERE sp.sale_id=s.id
               ), '') AS method_name
        FROM sales s
        LEFT JOIN customers c ON c.id=s.customer_id
        WHERE s.status IN ('completed','partially_refunded','refunded')
          AND s.sale_date>=?1 AND s.sale_date<=?2

        UNION ALL

        SELECT 'refund:' || r.id, r.refund_type, SUBSTR(r.created_at,1,10),
               r.refund_no, -r.amount, r.reason,
               COALESCE((SELECT name FROM payment_modes WHERE id='s_p_cash'), '')
        FROM refunds r
        WHERE SUBSTR(r.created_at,1,10)>=?1 AND SUBSTR(r.created_at,1,10)<=?2
    )
";

fn revenue_events_summary(conn: &Connection, from: &str, to: &str) -> CoreResult<(i64, i64)> {
    Ok(conn.query_row(
        &format!("{REVENUE_EVENTS_CTE} SELECT COUNT(*), COALESCE(SUM(amount),0) FROM events"),
        rusqlite::params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

pub fn revenue_total(conn: &Connection, from: &str, to: &str) -> CoreResult<i64> {
    Ok(revenue_events_summary(conn, from, to)?.1)
}

pub fn list_revenues(
    conn: &Connection,
    from: &str,
    to: &str,
    page: i64,
    page_size: i64,
) -> CoreResult<serde_json::Value> {
    let (total, total_amount) = revenue_events_summary(conn, from, to)?;
    let page = page.max(1);
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "{REVENUE_EVENTS_CTE}
         SELECT id, event_type, revenue_date, label, amount, description, method_name
         FROM events ORDER BY revenue_date DESC, id DESC LIMIT ?3 OFFSET ?4"
    ))?;
    let items = stmt
        .query_map(
            rusqlite::params![from, to, page_size, (page - 1) * page_size],
            |r| {
                Ok(serde_json::json!({
                    "id": r.get::<_, String>(0)?,
                    "eventType": r.get::<_, String>(1)?,
                    "revenueDate": r.get::<_, String>(2)?,
                    "label": r.get::<_, String>(3)?,
                    "amount": r.get::<_, i64>(4)?,
                    "description": r.get::<_, Option<String>>(5)?,
                    "methodName": r.get::<_, String>(6)?,
                }))
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(serde_json::json!({
        "items": items,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalAmount": total_amount
    }))
}

pub fn list_losses(
    conn: &Connection,
    from: &str,
    to: &str,
    page: i64,
    page_size: i64,
) -> CoreResult<serde_json::Value> {
    let (total, total_amount): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0)
         FROM losses WHERE loss_date>=?1 AND loss_date<=?2",
        rusqlite::params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(
        "SELECT l.id, l.loss_no, l.loss_type, l.loss_date, l.quantity, l.total_cost, l.amount, l.reason,
                p.name, u.full_name
         FROM losses l LEFT JOIN products p ON p.id=l.product_id
         LEFT JOIN users u ON u.id=l.user_id
         WHERE l.loss_date>=?1 AND l.loss_date<=?2 ORDER BY l.loss_date DESC LIMIT ?3 OFFSET ?4",
    )?;
    let items = stmt
        .query_map(
            rusqlite::params![from, to, page_size, (page.max(1) - 1) * page_size],
            |r| {
                Ok(serde_json::json!({
                    "id": r.get::<_, String>(0)?,
                    "lossNo": r.get::<_, String>(1)?,
                    "lossType": r.get::<_, String>(2)?,
                    "lossDate": r.get::<_, String>(3)?,
                    "quantity": r.get::<_, Option<i64>>(4)?,
                    "totalCost": r.get::<_, i64>(5)?,
                    "amount": r.get::<_, i64>(6)?,
                    "reason": r.get::<_, Option<String>>(7)?,
                    "productName": r.get::<_, Option<String>>(8)?,
                    "userName": r.get::<_, Option<String>>(9)?,
                }))
            },
        )?
        .filter_map(|x| x.ok())
        .collect();
    let page = crate::models::Page::new(items, total, page, page_size);
    let mut value = serde_json::to_value(page).map_err(crate::models::map_serde_err)?;
    value["totalAmount"] = serde_json::json!(total_amount);
    let total_quantity_milli: i64 = conn.query_row(
        "SELECT COALESCE(SUM(quantity),0) FROM losses WHERE loss_date>=?1 AND loss_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let mut cause_stmt = conn.prepare(
        "SELECT loss_type, COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0)
         FROM losses WHERE loss_date>=?1 AND loss_date<=?2
         GROUP BY loss_type ORDER BY 2 DESC",
    )?;
    let by_cause = cause_stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut weekly_stmt = conn.prepare(
        "SELECT CAST((julianday(loss_date)-julianday(?1))/7 AS INTEGER),
                COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0)
         FROM losses WHERE loss_date>=?1 AND loss_date<=?2
         GROUP BY 1 ORDER BY 1",
    )?;
    let weekly_rows = weekly_stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let span_days: i64 = conn.query_row(
        "SELECT MAX(1, CAST(julianday(?2)-julianday(?1) AS INTEGER)+1)",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let week_count = ((span_days + 6) / 7).clamp(1, 53);
    let weekly = (0..week_count)
        .map(|index| {
            let amount = weekly_rows
                .iter()
                .find(|(week, _)| *week == index)
                .map(|(_, amount)| *amount)
                .unwrap_or(0);
            (format!("S{}", index + 1), amount)
        })
        .collect::<Vec<_>>();
    let revenue_total = revenue_total(conn, from, to)?;
    value["summary"] = serde_json::json!({
        "totalQuantityMilli": total_quantity_milli,
        "revenueTotal": revenue_total,
        "byCause": by_cause,
        "weekly": weekly,
    });
    Ok(value)
}

/// Totaux du module finance (pour le tableau de bord).
pub fn finance_totals(conn: &Connection, from: &str, to: &str) -> CoreResult<serde_json::Value> {
    let expenses: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>=?1 AND expense_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let revenues = revenue_total(conn, from, to)?;
    let losses: i64 = conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN total_cost>0 THEN total_cost ELSE amount END),0) FROM losses
         WHERE loss_date>=?1 AND loss_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    Ok(serde_json::json!({ "expenses": expenses, "revenues": revenues, "losses": losses }))
}

pub use money::div_round_half_up as _money_helper;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn list_expenses_without_category_filter() {
        let conn = open_memory().unwrap();

        let page = list_expenses(&conn, "2026-01-01", "2026-12-31", None, 1, 25).unwrap();

        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }

    #[test]
    fn expense_analytics_aggregates_full_period_and_returns_frontend_fields() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO expense_categories (id, name, sort, is_active) VALUES ('cat-rent','Loyer',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO payment_modes (id, code, name, sort, is_active) VALUES ('pay-cash','test-cash','Espèces test',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO expenses (id, expense_no, category_id, expense_date, amount, method_id, description, receipt_path, created_at)
             VALUES ('exp-1','DEP-1','cat-rent','2026-03-02',500,'pay-cash','Loyer','receipt.pdf','2026-03-02'),
                    ('exp-2','DEP-2','cat-rent','2026-03-10',150,'pay-cash','Complément',NULL,'2026-03-10'),
                    ('exp-prev','DEP-3','cat-rent','2026-02-15',300,'pay-cash','Ancien loyer',NULL,'2026-02-15'),
                    ('exp-out','DEP-4','cat-rent','2026-04-01',100,'pay-cash','Hors période',NULL,'2026-04-01')",
            [],
        )
        .unwrap();

        let analytics = expense_analytics(&conn, "2026-03-01", "2026-03-31").unwrap();

        assert_eq!(analytics["total"], 650);
        assert_eq!(analytics["previousTotal"], 300);
        assert_eq!(analytics["count"], 2);
        assert_eq!(analytics["receiptCount"], 1);
        assert_eq!(analytics["categories"][0]["name"], "Loyer");
        assert_eq!(analytics["categories"][0]["value"], 650);
        assert_eq!(analytics["monthly"].as_array().unwrap().len(), 3);
        assert_eq!(analytics["monthly"][1]["month"], "2026-03");
        assert_eq!(analytics["monthly"][1]["value"], 650);
        assert_eq!(analytics["monthly"][2]["month"], "2026-04");
        assert_eq!(analytics["monthly"][2]["value"], 100);
        assert_eq!(analytics["recent"][0]["expenseDate"], "2026-03-10");
        assert_eq!(analytics["recent"][0]["categoryName"], "Loyer");
        assert_eq!(analytics["recent"][0]["methodName"], "Espèces test");
    }

    #[test]
    fn revenues_are_derived_from_sales_and_refunds_on_event_dates() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES ('wh-1','Principal')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sales (id, sale_no, warehouse_id, user_id, status, sale_date, total, created_at)
             VALUES ('sale-1','VTE-1','wh-1','user-1','completed','2026-03-10',1000,'2026-03-10T10:00:00Z'),
                    ('sale-2','VTE-2','wh-1','user-1','partially_refunded','2026-03-20',2000,'2026-03-20T10:00:00Z'),
                    ('sale-3','VTE-3','wh-1','user-1','cancelled','2026-03-25',500,'2026-03-25T10:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO refunds (id, refund_no, sale_id, refund_type, amount, created_at)
             VALUES ('refund-1','RET-1','sale-2','return',400,'2026-04-02T09:00:00Z')",
            [],
        )
        .unwrap();

        let march = list_revenues(&conn, "2026-03-01", "2026-03-31", 1, 1).unwrap();
        assert_eq!(march["total"], 2);
        assert_eq!(march["totalAmount"], 3000);
        assert_eq!(march["items"].as_array().unwrap().len(), 1);
        let april = list_revenues(&conn, "2026-04-01", "2026-04-30", 1, 25).unwrap();
        assert_eq!(april["totalAmount"], -400);
        assert_eq!(april["items"][0]["eventType"], "return");
        assert_eq!(
            revenue_total(&conn, "2026-03-01", "2026-04-30").unwrap(),
            2600
        );
    }

    #[test]
    fn loss_page_total_covers_all_events_in_period() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO losses (id, loss_no, loss_type, loss_date, quantity, total_cost, amount, created_at)
             VALUES ('loss-1','PERT-1','expiry','2026-03-01',5000,100,0,'2026-03-01T10:00:00Z'),
                    ('loss-2','PERT-2','theft','2026-03-02',2000,200,0,'2026-03-02T10:00:00Z')",
            [],
        )
        .unwrap();

        let page = list_losses(&conn, "2026-03-01", "2026-03-31", 1, 1).unwrap();
        assert_eq!(page["total"], 2);
        assert_eq!(page["totalAmount"], 300);
        assert_eq!(page["summary"]["totalQuantityMilli"], 7000);
        assert_eq!(page["summary"]["byCause"][0][0], "theft");
        assert_eq!(page["summary"]["byCause"][0][1], 200);
        assert_eq!(page["summary"]["weekly"][0][0], "S1");
        assert_eq!(page["summary"]["weekly"][0][1], 300);
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
    }
}

//! Dépenses, revenus et pertes financières — module centralisé.
//! Les ventes sont comptabilisées par le moteur de vente : ce module enregistre
//! uniquement les recettes complémentaires, sans jamais dupliquer les ventes.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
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

pub fn add_expense(tx: &Transaction, store_id: &str, input: &ExpenseInput, user_id: &str) -> CoreResult<ExpenseResult> {
    if input.amount <= 0 {
        return Err(CoreError::Invalid("montant : valeur positive attendue".into()));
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
    let cat_code: Option<String> = input
        .category_id
        .as_ref()
        .and_then(|cid| tx.query_row("SELECT code FROM expense_categories WHERE id=?1", [cid], |r| r.get(0)).ok());
    let account = expense_account_for(cat_code.as_deref());
    let entry_id = crate::services::accounting::post_entry(
        tx, store_id, "s_j_div", &input.expense_date, Some(expense_no.clone()),
        input.description.clone().or(Some("Dépense".into())), "expense", Some(&id),
        vec![
            crate::models::EntryLine { account_code: account.into(), debit: input.amount, credit: 0, label: "Dépense".into() },
            crate::models::EntryLine { account_code: "571".into(), debit: 0, credit: input.amount, label: "Paiement".into() },
        ],
        user_id,
    )?;
    tx.execute("UPDATE expenses SET entry_id=?1 WHERE id=?2", rusqlite::params![entry_id, id])?;
    // caisse physique
    crate::services::cash::record_cash_movement(tx, None, &input.method_id, -input.amount, "expense", Some(&id), input.description.as_deref(), user_id)?;
    Ok(ExpenseResult { id, expense_no, entry_id })
}

/// Suppression d'une dépense : contre-passation explicite (jamais silencieuse).
pub fn delete_expense(conn: &mut Connection, store_id: &str, expense_id: &str, user_id: &str) -> CoreResult<()> {
    let (amount, entry_id, date): (i64, Option<String>, String) = conn.query_row(
        "SELECT amount, entry_id, expense_date FROM expenses WHERE id=?1",
        [expense_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let mut tx = conn.transaction()?;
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
            .map(|(c, d, cr)| crate::models::EntryLine { account_code: c.clone(), debit: *cr, credit: *d, label: "Annulation dépense".into() })
            .collect();
        crate::services::accounting::post_entry(&mut tx, store_id, "s_j_div", &date, None, Some("Annulation de dépense".to_string()), "reversal", Some(expense_id), reversed, user_id)?;
        tx.execute("UPDATE accounting_entries SET status='reversed' WHERE id=?1", [&eid])?;
    }
    tx.execute("DELETE FROM expenses WHERE id=?1", [expense_id])?;
    tx.commit()?;
    let _ = amount;
    Ok(())
}

pub fn list_expenses(conn: &Connection, from: &str, to: &str, category_id: Option<&str>, page: i64, page_size: i64) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let mut where_sql = String::from("e.expense_date>=?1 AND e.expense_date<=?2");
    if category_id.is_some() {
        where_sql.push_str(" AND e.category_id=?3");
    }
    let count_sql = format!("SELECT COUNT(*) FROM expenses e WHERE {}", where_sql);
    let total: i64 = if let Some(category_id) = category_id {
        conn.query_row(&count_sql, rusqlite::params![from, to, category_id], |r| r.get(0))?
    } else {
        conn.query_row(&count_sql, rusqlite::params![from, to], |r| r.get(0))?
    };
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT e.id, e.expense_no, e.expense_date, e.amount, e.description, e.receipt_path, e.user_id,
                COALESCE(ec.name,''), e.category_id
         FROM expenses e LEFT JOIN expense_categories ec ON ec.id=e.category_id
         WHERE {} ORDER BY e.expense_date DESC LIMIT ?{} OFFSET ?{}",
        where_sql,
        if category_id.is_some() { 4 } else { 3 },
        if category_id.is_some() { 5 } else { 4 }
    ))?;
    let offset = (page.max(1) - 1) * page_size;
    let map = |r: &rusqlite::Row| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::json!({
            "id": r.get::<_, String>(0)?,
            "expenseNo": r.get::<_, String>(1)?,
            "date": r.get::<_, String>(2)?,
            "amount": r.get::<_, i64>(3)?,
            "description": r.get::<_, Option<String>>(4)?,
            "receiptPath": r.get::<_, Option<String>>(5)?,
            "userId": r.get::<_, String>(6)?,
            "category": r.get::<_, String>(7)?,
            "categoryId": r.get::<_, Option<String>>(8)?,
        }))
    };
    let items = if category_id.is_some() {
        stmt.query_map(rusqlite::params![from, to, category_id.unwrap(), page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    } else {
        stmt.query_map(rusqlite::params![from, to, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    };
    Ok(crate::models::Page::new(items, total, page, page_size))
}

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
    fn revenues_are_derived_from_sales_and_refunds_on_event_dates() {
        let conn = open_memory().unwrap();
        conn.execute("INSERT INTO warehouses (id, name) VALUES ('wh-1','Principal')", []).unwrap();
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
        assert_eq!(revenue_total(&conn, "2026-03-01", "2026-04-30").unwrap(), 2600);
    }

    #[test]
    fn loss_page_total_covers_all_events_in_period() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO losses (id, loss_no, loss_type, loss_date, total_cost, amount, created_at)
             VALUES ('loss-1','PERT-1','expiry','2026-03-01',100,0,'2026-03-01T10:00:00Z'),
                    ('loss-2','PERT-2','theft','2026-03-02',200,0,'2026-03-02T10:00:00Z')",
            [],
        )
        .unwrap();

        let page = list_losses(&conn, "2026-03-01", "2026-03-31", 1, 1).unwrap();
        assert_eq!(page["total"], 2);
        assert_eq!(page["totalAmount"], 300);
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
    }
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

pub fn list_revenues(conn: &Connection, from: &str, to: &str, page: i64, page_size: i64) -> CoreResult<serde_json::Value> {
    let (total, total_amount) = revenue_events_summary(conn, from, to)?;
    let page = page.max(1);
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "{REVENUE_EVENTS_CTE}
         SELECT id, event_type, revenue_date, label, amount, description, method_name
         FROM events ORDER BY revenue_date DESC, id DESC LIMIT ?3 OFFSET ?4"
    ))?;
    let items = stmt
        .query_map(rusqlite::params![from, to, page_size, (page - 1) * page_size], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "eventType": r.get::<_, String>(1)?,
                "revenueDate": r.get::<_, String>(2)?,
                "label": r.get::<_, String>(3)?,
                "amount": r.get::<_, i64>(4)?,
                "description": r.get::<_, Option<String>>(5)?,
                "methodName": r.get::<_, String>(6)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(serde_json::json!({
        "items": items,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "totalAmount": total_amount
    }))
}

pub fn list_losses(conn: &Connection, from: &str, to: &str, page: i64, page_size: i64) -> CoreResult<serde_json::Value> {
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
        .query_map(rusqlite::params![from, to, page_size, (page.max(1) - 1) * page_size], |r| {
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
        })?
        .filter_map(|x| x.ok())
        .collect();
    let page = crate::models::Page::new(items, total, page, page_size);
    let mut value = serde_json::to_value(page).map_err(crate::models::map_serde_err)?;
    value["totalAmount"] = serde_json::json!(total_amount);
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

//! Fournisseurs et clients : fiches, dettes/créances, paiements, relevés de compte,
//! gestion documentaire (import local de PDF, images, CSV, Excel avec extraction).

use crate::errors::{CoreError, CoreResult};

use crate::util;
use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Fournisseurs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Supplier {
    pub id: Option<String>,
    pub name: String,
    pub contact_name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
    pub logo_path: Option<String>,
    pub nif: Option<String>,
    pub stat: Option<String>,
    pub payment_terms: Option<String>,
    pub credit_days: i64,
    pub notes: Option<String>,
}

pub fn list_suppliers(conn: &Connection, query: &str) -> CoreResult<Vec<serde_json::Value>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let mut stmt = conn.prepare(
        "SELECT id, name, contact_name, phone, email, address, city, country, logo_path, nif, stat,
                payment_terms, credit_days, notes, balance, is_active, created_at
         FROM suppliers WHERE (LOWER(name) LIKE ?1 OR LOWER(COALESCE(phone,'')) LIKE ?1)
         ORDER BY name",
    )?;
    let rows = stmt
        .query_map([like], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "contactName": r.get::<_, Option<String>>(2)?,
                "phone": r.get::<_, Option<String>>(3)?,
                "email": r.get::<_, Option<String>>(4)?,
                "address": r.get::<_, Option<String>>(5)?,
                "city": r.get::<_, Option<String>>(6)?,
                "country": r.get::<_, Option<String>>(7)?,
                "logoPath": r.get::<_, Option<String>>(8)?,
                "nif": r.get::<_, Option<String>>(9)?,
                "stat": r.get::<_, Option<String>>(10)?,
                "paymentTerms": r.get::<_, Option<String>>(11)?,
                "creditDays": r.get::<_, i64>(12)?,
                "notes": r.get::<_, Option<String>>(13)?,
                "balance": r.get::<_, i64>(14)?,
                "isActive": r.get::<_, i64>(15)? != 0,
                "createdAt": r.get::<_, String>(16)?,
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn list_suppliers_page(
    conn: &Connection,
    query: &str,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let query = query.trim().to_lowercase();
    let like = format!("%{query}%");
    let page = page.max(1);
    let page_size = page_size.clamp(1, 100);
    let offset = (page - 1) * page_size;
    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM suppliers
         WHERE ?1='' OR LOWER(name) LIKE ?2 OR LOWER(COALESCE(contact_name,'')) LIKE ?2
            OR LOWER(COALESCE(phone,'')) LIKE ?2 OR LOWER(COALESCE(email,'')) LIKE ?2
            OR LOWER(COALESCE(city,'')) LIKE ?2",
        rusqlite::params![query, like],
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(
        "SELECT id, name, contact_name, phone, email, address, city, country, logo_path, nif, stat,
                payment_terms, credit_days, notes, balance, is_active, created_at
         FROM suppliers
         WHERE ?1='' OR LOWER(name) LIKE ?2 OR LOWER(COALESCE(contact_name,'')) LIKE ?2
            OR LOWER(COALESCE(phone,'')) LIKE ?2 OR LOWER(COALESCE(email,'')) LIKE ?2
            OR LOWER(COALESCE(city,'')) LIKE ?2
         ORDER BY name, id
         LIMIT ?3 OFFSET ?4",
    )?;
    let items = stmt
        .query_map(rusqlite::params![query, like, page_size, offset], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "contactName": r.get::<_, Option<String>>(2)?,
                "phone": r.get::<_, Option<String>>(3)?,
                "email": r.get::<_, Option<String>>(4)?,
                "address": r.get::<_, Option<String>>(5)?,
                "city": r.get::<_, Option<String>>(6)?,
                "country": r.get::<_, Option<String>>(7)?,
                "logoPath": r.get::<_, Option<String>>(8)?,
                "nif": r.get::<_, Option<String>>(9)?,
                "stat": r.get::<_, Option<String>>(10)?,
                "paymentTerms": r.get::<_, Option<String>>(11)?,
                "creditDays": r.get::<_, i64>(12)?,
                "notes": r.get::<_, Option<String>>(13)?,
                "balance": r.get::<_, i64>(14)?,
                "isActive": r.get::<_, i64>(15)? != 0,
                "createdAt": r.get::<_, String>(16)?,
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(crate::models::Page::new(items, total, page, page_size))
}

pub fn supplier_dashboard_summary(
    conn: &Connection,
    from: &str,
    to: &str,
) -> CoreResult<serde_json::Value> {
    let (active_count, total_payable, suppliers_with_debt, average_credit_days): (
        i64,
        i64,
        i64,
        i64,
    ) = conn.query_row(
        "SELECT
             COALESCE(SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN balance>0 THEN balance ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN balance>0 THEN 1 ELSE 0 END),0),
             COALESCE(CAST(ROUND(AVG(CASE WHEN is_active=1 THEN credit_days END)) AS INTEGER),0)
         FROM suppliers",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let mut stmt = conn.prepare(
        "SELECT s.id, s.name, SUM(po.total_amount) AS amount
         FROM purchase_orders po
         JOIN suppliers s ON s.id=po.supplier_id
         WHERE po.status!='cancelled' AND po.order_date>=?1 AND po.order_date<=?2
         GROUP BY s.id, s.name
         ORDER BY amount DESC, s.name
         LIMIT 8",
    )?;
    let purchases_by_supplier = stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok(serde_json::json!({
                "supplierId": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "amount": r.get::<_, i64>(2)?,
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let month_purchases: i64 = conn.query_row(
        "SELECT COALESCE(SUM(total_amount),0)
         FROM purchase_orders
         WHERE status!='cancelled' AND order_date>=?1 AND order_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;

    Ok(serde_json::json!({
        "activeCount": active_count,
        "totalPayable": total_payable,
        "suppliersWithDebt": suppliers_with_debt,
        "averageCreditDays": average_credit_days,
        "monthPurchases": month_purchases,
        "purchasesBySupplier": purchases_by_supplier,
    }))
}

pub fn save_supplier(conn: &Connection, s: &Supplier) -> CoreResult<String> {
    if s.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du fournisseur requis".into()));
    }
    let now = util::now_iso();
    match &s.id {
        Some(id) => {
            conn.execute(
                "UPDATE suppliers SET name=?1, contact_name=?2, phone=?3, email=?4, address=?5, city=?6,
                     country=?7, logo_path=?8, nif=?9, stat=?10, payment_terms=?11, credit_days=?12,
                     notes=?13, updated_at=?14 WHERE id=?15",
                rusqlite::params![s.name, s.contact_name, s.phone, s.email, s.address, s.city, s.country,
                    s.logo_path, s.nif, s.stat, s.payment_terms, s.credit_days, s.notes, now, id],
            )?;
            Ok(id.clone())
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO suppliers (id, name, contact_name, phone, email, address, city, country, logo_path,
                     nif, stat, payment_terms, credit_days, notes, balance, is_active, created_at, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,0,1,?15,?15)",
                rusqlite::params![id, s.name, s.contact_name, s.phone, s.email, s.address, s.city, s.country,
                    s.logo_path, s.nif, s.stat, s.payment_terms, s.credit_days, s.notes, now],
            )?;
            Ok(id)
        }
    }
}

/// Paiement fournisseur : réduit la dette, mouvement de caisse, écriture comptable.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierPaymentInput {
    pub supplier_id: String,
    pub amount: i64,
    pub method_id: String,
    pub reference: Option<String>,
    pub notes: Option<String>,
    pub po_id: Option<String>,
}

pub fn pay_supplier(
    tx: &Transaction,
    store_id: &str,
    input: &SupplierPaymentInput,
    user_id: &str,
) -> CoreResult<String> {
    if input.amount <= 0 {
        return Err(CoreError::Invalid(
            "montant : valeur positive attendue".into(),
        ));
    }
    let now = util::now_iso();
    let debt: i64 = tx.query_row(
        "SELECT balance FROM suppliers WHERE id=?1",
        [&input.supplier_id],
        |r| r.get(0),
    )?;
    let applied = input.amount.min(debt);
    tx.execute(
        "UPDATE suppliers SET balance=balance-?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![applied, now, input.supplier_id],
    )?;
    let pid = util::new_id();
    tx.execute(
        "INSERT INTO supplier_payments (id, supplier_id, po_id, amount, currency, method_id, reference, paid_at, notes, user_id, created_at)
         VALUES (?1,?2,?3,?4,'MGA',?5,?6,?7,?8,?9,?7)",
        rusqlite::params![pid, input.supplier_id, input.po_id, input.amount, input.method_id, input.reference, now, input.notes, user_id],
    )?;
    // écriture : D 401 / C 571 ou 521 selon le mode ; excédent en avance (471)
    let cash_like: i64 = tx.query_row(
        "SELECT is_cash_like FROM payment_modes WHERE id=?1",
        [&input.method_id],
        |r| r.get(0),
    )?;
    let credit_account = if cash_like != 0 { "571" } else { "521" };
    let supplier_name: String = tx.query_row(
        "SELECT name FROM suppliers WHERE id=?1",
        [&input.supplier_id],
        |r| r.get(0),
    )?;
    let mut lines = vec![crate::models::EntryLine {
        account_code: "401".into(),
        debit: applied,
        credit: 0,
        label: supplier_name.clone(),
    }];
    if input.amount > applied {
        lines.push(crate::models::EntryLine {
            account_code: "471".into(),
            debit: input.amount - applied,
            credit: 0,
            label: "Avance fournisseur".into(),
        });
    }
    lines.push(crate::models::EntryLine {
        account_code: credit_account.into(),
        debit: 0,
        credit: input.amount,
        label: supplier_name.clone(),
    });
    let entry_id = super::accounting::post_entry(
        tx,
        store_id,
        if cash_like != 0 { "s_j_csq" } else { "s_j_ban" },
        &util::date_of(&now),
        input.reference.clone(),
        Some(format!("Paiement fournisseur : {supplier_name}")),
        "payment",
        Some(&pid),
        lines,
        user_id,
    )?;
    tx.execute(
        "UPDATE supplier_payments SET entry_id=?1 WHERE id=?2",
        rusqlite::params![entry_id, pid],
    )?;
    // mouvement de caisse si mode cash-like et session ouverte
    if cash_like != 0 {
        super::cash::record_cash_movement(
            tx,
            None,
            input.method_id.as_str(),
            -input.amount,
            "supplier_payment",
            Some(&pid),
            input.reference.as_deref(),
            user_id,
        )?;
    }
    Ok(pid)
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Customer {
    pub id: Option<String>,
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub notes: Option<String>,
    pub credit_limit: i64,
    #[serde(default = "default_customer_credit_days")]
    pub credit_days: i64,
}

fn default_customer_credit_days() -> i64 {
    30
}

pub fn list_customers(
    conn: &Connection,
    query: &str,
    with_debt_only: bool,
) -> CoreResult<Vec<serde_json::Value>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let debt_filter = if with_debt_only {
        " AND c.balance>0"
    } else {
        ""
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT c.id, c.name, c.phone, c.email, c.address, c.city, c.notes, c.credit_limit, c.balance, c.is_active, c.created_at,
                COALESCE((SELECT SUM(MAX(0, s.total - COALESCE((SELECT SUM(r.amount) FROM refunds r WHERE r.sale_id=s.id),0)))
                          FROM sales s WHERE s.customer_id=c.id AND s.status IN ('completed','partially_refunded')), 0) AS total_purchases,
                (SELECT COUNT(*) FROM sales s WHERE s.customer_id=c.id AND s.status IN ('completed','partially_refunded')) AS purchase_count,
                COALESCE((SELECT MAX(0,
                    COALESCE((SELECT SUM(s.total) FROM sales s
                              WHERE s.customer_id=c.id AND s.status IN ('completed','partially_refunded')
                                AND s.sale_date>=date('now','localtime','start of month')), 0)
                    - COALESCE((SELECT SUM(r.amount) FROM refunds r JOIN sales s ON s.id=r.sale_id
                                WHERE s.customer_id=c.id
                                  AND substr(r.created_at,1,10)>=date('now','localtime','start of month')
                                  AND substr(r.created_at,1,10)<=date('now','localtime')), 0)
                )), 0) AS month_purchases,
                c.credit_days
         FROM customers c
         WHERE (LOWER(c.name) LIKE ?1 OR LOWER(COALESCE(c.phone,'')) LIKE ?1){}
         ORDER BY c.name",
        debt_filter
    ))?;
    let rows = stmt
        .query_map([like], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "phone": r.get::<_, Option<String>>(2)?,
                "email": r.get::<_, Option<String>>(3)?,
                "address": r.get::<_, Option<String>>(4)?,
                "city": r.get::<_, Option<String>>(5)?,
                "notes": r.get::<_, Option<String>>(6)?,
                "creditLimit": r.get::<_, i64>(7)?,
                "balance": r.get::<_, i64>(8)?,
                "isActive": r.get::<_, i64>(9)? != 0,
                "createdAt": r.get::<_, String>(10)?,
                "totalPurchases": r.get::<_, i64>(11)?,
                "purchaseCount": r.get::<_, i64>(12)?,
                "monthPurchases": r.get::<_, i64>(13)?,
                "creditDays": r.get::<_, i64>(14)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_customer(conn: &Connection, c: &Customer) -> CoreResult<String> {
    if c.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du client requis".into()));
    }
    if c.credit_limit < 0 {
        return Err(CoreError::Invalid(
            "limite de crédit : valeur positive attendue".into(),
        ));
    }
    if !(0..=3650).contains(&c.credit_days) {
        return Err(CoreError::Invalid(
            "délai de paiement : valeur entière entre 0 et 3650 attendue".into(),
        ));
    }
    let now = util::now_iso();
    match &c.id {
        Some(id) => {
            conn.execute(
                "UPDATE customers SET name=?1, phone=?2, email=?3, address=?4, city=?5, notes=?6,
                     credit_limit=?7, credit_days=?8, updated_at=?9 WHERE id=?10",
                rusqlite::params![
                    c.name,
                    c.phone,
                    c.email,
                    c.address,
                    c.city,
                    c.notes,
                    c.credit_limit,
                    c.credit_days,
                    now,
                    id
                ],
            )?;
            Ok(id.clone())
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO customers (id, name, phone, email, address, city, notes, credit_limit, credit_days, balance, is_active, created_at, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,0,1,?10,?10)",
                rusqlite::params![id, c.name, c.phone, c.email, c.address, c.city, c.notes, c.credit_limit, c.credit_days, now],
            )?;
            Ok(id)
        }
    }
}

/// Paiement client : réduit le solde dû, mouvement de caisse, écriture comptable.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerPaymentInput {
    pub customer_id: String,
    pub amount: i64,
    pub method_id: String,
    pub reference: Option<String>,
    pub notes: Option<String>,
}

pub fn pay_customer(
    tx: &Transaction,
    store_id: &str,
    input: &CustomerPaymentInput,
    user_id: &str,
) -> CoreResult<String> {
    if input.amount <= 0 {
        return Err(CoreError::Invalid(
            "montant : valeur positive attendue".into(),
        ));
    }
    let now = util::now_iso();
    let debt: i64 = tx.query_row(
        "SELECT balance FROM customers WHERE id=?1",
        [&input.customer_id],
        |r| r.get(0),
    )?;
    let applied = input.amount.min(debt.max(0));
    tx.execute(
        "UPDATE customers SET balance=balance-?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![applied, now, input.customer_id],
    )?;
    let pid = util::new_id();
    tx.execute(
        "INSERT INTO customer_payments (id, customer_id, amount, currency, method_id, reference, paid_at, notes, user_id, created_at)
         VALUES (?1,?2,?3,'MGA',?4,?5,?6,?7,?8,?6)",
        rusqlite::params![pid, input.customer_id, input.amount, input.method_id, input.reference, now, input.notes, user_id],
    )?;
    let cash_like: i64 = tx.query_row(
        "SELECT is_cash_like FROM payment_modes WHERE id=?1",
        [&input.method_id],
        |r| r.get(0),
    )?;
    let credit_account = if cash_like != 0 { "571" } else { "521" };
    let name: String = tx.query_row(
        "SELECT name FROM customers WHERE id=?1",
        [&input.customer_id],
        |r| r.get(0),
    )?;
    let mut lines = vec![
        crate::models::EntryLine {
            account_code: credit_account.into(),
            debit: input.amount,
            credit: 0,
            label: name.clone(),
        },
        crate::models::EntryLine {
            account_code: "411".into(),
            debit: 0,
            credit: applied,
            label: name.clone(),
        },
    ];
    if input.amount > applied {
        lines.push(crate::models::EntryLine {
            account_code: "471".into(),
            debit: 0,
            credit: input.amount - applied,
            label: "Avance client".into(),
        });
    }
    let entry_id = super::accounting::post_entry(
        tx,
        store_id,
        if cash_like != 0 { "s_j_csq" } else { "s_j_ban" },
        &util::date_of(&now),
        input.reference.clone(),
        Some(format!("Encaissement client : {name}")),
        "payment",
        Some(&pid),
        lines,
        user_id,
    )?;
    tx.execute(
        "UPDATE customer_payments SET entry_id=?1 WHERE id=?2",
        rusqlite::params![entry_id, pid],
    )?;
    if cash_like != 0 {
        super::cash::record_cash_movement(
            tx,
            None,
            input.method_id.as_str(),
            input.amount,
            "customer_payment",
            Some(&pid),
            input.reference.as_deref(),
            user_id,
        )?;
    }
    Ok(pid)
}

/// Relevé de compte client : ventes à crédit, paiements, solde.
pub fn customer_statement(
    conn: &Connection,
    customer_id: &str,
    from: &str,
    to: &str,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT s.sale_date, s.sale_no,
                MAX(0, s.total - COALESCE((SELECT SUM(sp.amount_main) FROM sale_payments sp WHERE sp.sale_id=s.id),0)),
                s.sale_no, s.credit_due_date
         FROM sales s WHERE s.customer_id=?1 AND (?2='' OR s.sale_date>=?2) AND s.sale_date<=?3
           AND s.status IN ('completed','partially_refunded','refunded')
           AND s.total > COALESCE((SELECT COALESCE(SUM(sp.amount_main),0) FROM sale_payments sp WHERE sp.sale_id=s.id),0)",
    )?;
    let mut out = Vec::new();
    let rows = stmt
        .query_map(rusqlite::params![customer_id, from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "label": r.get::<_, String>(1)?,
                "debit": r.get::<_, i64>(2)?,
                "credit": 0,
                "kind": "sale_credit",
                "dueDate": r.get::<_, Option<String>>(4)?,
            }))
        })?
        .filter_map(|x| x.ok());
    out.extend(rows);
    let mut stmt = conn.prepare(
        "SELECT paid_at, COALESCE(reference, 'Paiement client'), amount FROM customer_payments
         WHERE customer_id=?1 AND (?2='' OR substr(paid_at,1,10)>=?2)
           AND substr(paid_at,1,10)<=?3 ORDER BY paid_at",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![customer_id, from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "label": r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                "debit": 0,
                "credit": r.get::<_, i64>(2)?,
                "kind": "payment",
                "dueDate": null,
            }))
        })?
        .filter_map(|x| x.ok());
    out.extend(rows);
    let mut stmt = conn.prepare(
        "SELECT substr(r.created_at,1,10), 'Remboursement ' || s.sale_no, r.amount
         FROM refunds r JOIN sales s ON s.id=r.sale_id
         WHERE s.customer_id=?1 AND (?2='' OR substr(r.created_at,1,10)>=?2)
           AND substr(r.created_at,1,10)<=?3
           AND s.total > COALESCE((SELECT SUM(sp.amount_main) FROM sale_payments sp WHERE sp.sale_id=s.id),0)
         ORDER BY r.created_at",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![customer_id, from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "label": r.get::<_, String>(1)?,
                "debit": 0,
                "credit": r.get::<_, i64>(2)?,
                "kind": "refund",
                "dueDate": null,
            }))
        })?
        .filter_map(|x| x.ok());
    out.extend(rows);
    out.sort_by(|a, b| a["date"].as_str().cmp(&b["date"].as_str()));
    Ok(out)
}

#[cfg(test)]
mod customer_tests {
    use super::*;

    #[test]
    fn customer_list_returns_net_sales_and_excludes_cancelled_sales() {
        let conn = crate::db::open_memory().unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES ('wh-1', 'Principal')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO customers (id, name, credit_limit, balance, created_at, updated_at)
             VALUES ('customer-1', 'Rakoto Jean', 0, 0, '2026-12-01', '2026-12-01')",
            [],
        )
        .unwrap();
        let today: String = conn
            .query_row("SELECT date('now','localtime')", [], |row| row.get(0))
            .unwrap();
        for (id, status, total) in [
            ("sale-1", "completed", 100_000),
            ("sale-2", "partially_refunded", 250_000),
            ("sale-cancelled", "cancelled", 999_000),
        ] {
            conn.execute(
                "INSERT INTO sales (id, sale_no, warehouse_id, customer_id, user_id, status, sale_date, total, created_at)
                 VALUES (?1, ?1, 'wh-1', 'customer-1', 'user-1', ?2, ?3, ?4, ?3)",
                rusqlite::params![id, status, today, total],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO refunds (id, refund_no, sale_id, amount, created_at)
             VALUES ('refund-1', 'R-1', 'sale-2', 50_000, ?1)",
            [&today],
        )
        .unwrap();

        let rows = list_customers(&conn, "", false).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["creditDays"], 30);
        assert_eq!(rows[0]["totalPurchases"], 300_000);
        assert_eq!(rows[0]["purchaseCount"], 2);
        assert_eq!(rows[0]["monthPurchases"], 300_000);
    }

    #[test]
    fn customer_debt_filter_uses_customer_balance() {
        let conn = crate::db::open_memory().unwrap();
        for (id, name, balance) in [("due", "Due", 100), ("clear", "Clear", 0)] {
            conn.execute(
                "INSERT INTO customers (id, name, credit_limit, balance, created_at, updated_at)
                 VALUES (?1, ?2, 0, ?3, '2026-12-01', '2026-12-01')",
                rusqlite::params![id, name, balance],
            )
            .unwrap();
        }

        let rows = list_customers(&conn, "", true).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "due");
    }

    #[test]
    fn customer_statement_returns_credit_due_dates_payments_and_refunds() {
        let conn = crate::db::open_memory().unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES ('wh-1', 'Principal')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO customers (id, name, credit_limit, balance, created_at, updated_at)
             VALUES ('customer-1', 'Rakoto Jean', 5000, 700, '2026-04-01', '2026-04-03')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sales (id, sale_no, warehouse_id, customer_id, user_id, status, sale_date, total, credit_due_date, created_at)
             VALUES ('sale-1', 'VTE-1', 'wh-1', 'customer-1', 'user-1', 'partially_refunded', '2026-04-01', 1000, '2026-05-01', '2026-04-01')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO customer_payments (id, customer_id, amount, paid_at, created_at)
             VALUES ('payment-1', 'customer-1', 200, '2026-04-02T10:00:00', '2026-04-02T10:00:00')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO refunds (id, refund_no, sale_id, amount, created_at)
             VALUES ('refund-1', 'RET-1', 'sale-1', 100, '2026-04-03T11:00:00')",
            [],
        )
        .unwrap();

        let rows = customer_statement(&conn, "customer-1", "", "2026-04-03").unwrap();

        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0]["kind"], "sale_credit");
        assert_eq!(rows[0]["dueDate"], "2026-05-01");
        assert_eq!(rows[1]["kind"], "payment");
        assert_eq!(rows[2]["kind"], "refund");
    }
}

pub fn supplier_statement(
    conn: &Connection,
    supplier_id: &str,
    from: &str,
    to: &str,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT receipt_date, receipt_no, total_amount FROM goods_receipts
         WHERE supplier_id=?1 AND receipt_date>=?2 AND receipt_date<=?3",
    )?;
    let mut out = stmt
        .query_map(rusqlite::params![supplier_id, from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "doc": r.get::<_, String>(1)?,
                "debit": 0,
                "credit": r.get::<_, i64>(2)?,
                "kind": "purchase",
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    let mut stmt = conn.prepare(
        "SELECT paid_at, reference, amount FROM supplier_payments
         WHERE supplier_id=?1 AND paid_at>=?2 AND paid_at<=?3 ORDER BY paid_at",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![supplier_id, from, to], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "doc": r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                "debit": r.get::<_, i64>(2)?,
                "credit": 0,
                "kind": "payment",
            }))
        })?
        .filter_map(|x| x.ok());
    out.extend(rows);
    out.sort_by(|a, b| a["date"].as_str().cmp(&b["date"].as_str()));
    Ok(out)
}

// ---------------------------------------------------------------------------
// Documents fournisseurs (import local : PDF, images, CSV, Excel)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierDocumentInput {
    pub supplier_id: Option<String>,
    pub doc_type: String,
    pub file_name: String,
    pub file_path: String,
    pub mime: Option<String>,
    pub doc_date: Option<String>,
    pub amount: Option<i64>,
    pub currency: Option<String>,
    pub notes: Option<String>,
}

pub fn import_supplier_document(
    conn: &Connection,
    input: &SupplierDocumentInput,
) -> CoreResult<String> {
    if input.file_path.trim().is_empty() {
        return Err(CoreError::Invalid("fichier requis".into()));
    }
    // extraction locale pour CSV / Excel : produits et montants proposés, JAMAIS enregistrés sans validation
    let extracted: Option<serde_json::Value> = match input.mime.as_deref() {
        Some("text/csv") | Some("application/csv") => {
            let content = std::fs::read_to_string(&input.file_path).unwrap_or_default();
            match super::catalog::parse_products_csv(&content) {
                Ok(rows) => Some(serde_json::json!({
                    "kind": "product_rows",
                    "rows": rows.iter().take(200).map(|r| serde_json::json!({
                        "sku": r.sku, "name": r.name, "costPrice": r.cost_price,
                        "salePrice": r.sale_price, "stockMilli": r.stock_milli
                    })).collect::<Vec<_>>()
                })),
                Err(_) => None,
            }
        }
        Some(m) if m.contains("spreadsheet") || m.ends_with(".xlsx") || m.ends_with(".xls") => {
            match super::catalog::parse_products_xlsx(&input.file_path) {
                Ok(rows) => Some(serde_json::json!({
                    "kind": "product_rows",
                    "rows": rows.iter().take(200).map(|r| serde_json::json!({
                        "sku": r.sku, "name": r.name, "costPrice": r.cost_price,
                        "salePrice": r.sale_price, "stockMilli": r.stock_milli
                    })).collect::<Vec<_>>()
                })),
                Err(_) => None,
            }
        }
        _ => None,
    };
    let id = util::new_id();
    conn.execute(
        "INSERT INTO supplier_documents (id, supplier_id, doc_type, file_name, file_path, mime, doc_date,
             amount, currency, extracted_json, status, notes, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'imported',?11,?12)",
        rusqlite::params![
            id, input.supplier_id, input.doc_type, input.file_name, input.file_path, input.mime,
            input.doc_date, input.amount, input.currency,
            extracted.as_ref().map(|e| e.to_string()), input.notes, util::now_iso()
        ],
    )?;
    Ok(id)
}

pub fn list_supplier_documents(
    conn: &Connection,
    supplier_id: Option<&str>,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut sql = "SELECT id, supplier_id, doc_type, file_name, file_path, mime, doc_date, amount, currency,
                          extracted_json, status, notes, created_at FROM supplier_documents WHERE 1=1".to_string();
    if supplier_id.is_some() {
        sql.push_str(" AND supplier_id=?1");
    }
    sql.push_str(" ORDER BY created_at DESC LIMIT 300");
    let mut stmt = conn.prepare(&sql)?;
    let map = |r: &rusqlite::Row| -> rusqlite::Result<serde_json::Value> {
        let extracted: Option<String> = r.get(9)?;
        Ok(serde_json::json!({
            "id": r.get::<_, String>(0)?,
            "supplierId": r.get::<_, Option<String>>(1)?,
            "docType": r.get::<_, String>(2)?,
            "fileName": r.get::<_, String>(3)?,
            "filePath": r.get::<_, String>(4)?,
            "mime": r.get::<_, Option<String>>(5)?,
            "docDate": r.get::<_, Option<String>>(6)?,
            "amount": r.get::<_, Option<i64>>(7)?,
            "currency": r.get::<_, Option<String>>(8)?,
            "extracted": extracted.and_then(|e| serde_json::from_str::<serde_json::Value>(&e).ok()),
            "status": r.get::<_, String>(10)?,
            "notes": r.get::<_, Option<String>>(11)?,
            "createdAt": r.get::<_, String>(12)?,
        }))
    };
    let rows = if let Some(sup) = supplier_id {
        stmt.query_map([sup], map)?.filter_map(|x| x.ok()).collect()
    } else {
        stmt.query_map([], map)?.filter_map(|x| x.ok()).collect()
    };
    Ok(rows)
}

/// Mark document as matched to a purchase (validation humaine explicite).
pub fn match_supplier_document(
    conn: &Connection,
    doc_id: &str,
    purchase_id: &str,
) -> CoreResult<()> {
    conn.execute(
        "UPDATE supplier_documents SET status='matched', matched_purchase_id=?1 WHERE id=?2",
        rusqlite::params![purchase_id, doc_id],
    )?;
    Ok(())
}

/// Dettes fournisseurs (rapport).
pub fn supplier_debts(conn: &Connection) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, balance, credit_days FROM suppliers WHERE balance>0 AND is_active=1 ORDER BY balance DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "balance": r.get::<_, i64>(2)?,
                "creditDays": r.get::<_, i64>(3)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Créances clients (rapport).
pub fn customer_debts(conn: &Connection) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, phone, balance, credit_limit, credit_days
         FROM customers WHERE balance>0 AND is_active=1 ORDER BY balance DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "phone": r.get::<_, Option<String>>(2)?,
                "balance": r.get::<_, i64>(3)?,
                "creditLimit": r.get::<_, i64>(4)?,
                "creditDays": r.get::<_, i64>(5)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

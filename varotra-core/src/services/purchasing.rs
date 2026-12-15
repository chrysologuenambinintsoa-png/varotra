//! Approvisionnement : commandes fournisseurs, réceptions partielles ou
//! complètes, contrôle des quantités et des prix, enregistrement des lots,
//! mise à jour du stock et des coûts d'achat, dettes fournisseurs.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

fn product_tax_rate(conn: &Connection, product_id: &str) -> CoreResult<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(t.rate_bp,0)
         FROM products p LEFT JOIN tax_rates t ON t.id=p.tax_rate_id
         WHERE p.id=?1",
        [product_id],
        |r| r.get(0),
    )?)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoItemInput {
    pub product_id: String,
    pub quantity_milli: i64,
    pub unit_cost: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoInput {
    pub supplier_id: String,
    pub warehouse_id: String,
    pub expected_date: Option<String>,
    pub currency: String,
    pub exchange_rate_scaled: i64,
    pub notes: Option<String>,
    pub items: Vec<PoItemInput>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoResult {
    pub id: String,
    pub po_no: String,
    pub total_amount: i64,
    pub tax_total: i64,
}

/// Crée une commande fournisseur (brouillon ou envoyée).
pub fn create_po(
    conn: &Connection,
    store_id: &str,
    input: &PoInput,
    user_id: &str,
) -> CoreResult<PoResult> {
    if input.items.is_empty() {
        return Err(CoreError::Invalid(
            "commande : au moins un article requis".into(),
        ));
    }
    for it in &input.items {
        if it.quantity_milli <= 0 || it.unit_cost < 0 {
            return Err(CoreError::Invalid(
                "article : quantité positive et coût positif requis".into(),
            ));
        }
    }
    let now = util::now_iso();
    let total: i64 = input
        .items
        .iter()
        .map(|i| money::line_amount(i.quantity_milli, i.unit_cost))
        .sum();
    let tax_total = input.items.iter().try_fold(0_i64, |sum, item| {
        let gross = money::line_amount(item.quantity_milli, item.unit_cost);
        let rate_bp = product_tax_rate(conn, &item.product_id)?;
        Ok::<i64, CoreError>(sum + money::tax_from_ttc(gross, rate_bp))
    })?;
    let id = util::new_id();
    let (po_no, _) = util::next_sequence(conn, store_id, "po", "CMD")?;
    conn.execute(
        "INSERT INTO purchase_orders (id, po_no, supplier_id, warehouse_id, status, order_date, expected_date,
             currency, exchange_rate_scaled, total_amount, tax_total, notes, created_by, created_at, updated_at)
         VALUES (?1,?2,?3,?4,'sent',?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)",
        rusqlite::params![
            id, po_no, input.supplier_id, input.warehouse_id, util::date_of(&now),
            input.expected_date, input.currency, input.exchange_rate_scaled, total, tax_total,
            input.notes, user_id, now
        ],
    )?;
    for it in &input.items {
        conn.execute(
            "INSERT INTO purchase_items (id, po_id, product_id, quantity, unit_cost, line_total)
             VALUES (?1,?2,?3,?4,?5,?6)",
            rusqlite::params![
                util::new_id(),
                id,
                it.product_id,
                it.quantity_milli,
                it.unit_cost,
                money::line_amount(it.quantity_milli, it.unit_cost)
            ],
        )?;
    }
    Ok(PoResult {
        id,
        po_no,
        total_amount: total,
        tax_total,
    })
}

pub fn cancel_po(conn: &Connection, po_id: &str) -> CoreResult<()> {
    let status: String = conn.query_row(
        "SELECT status FROM purchase_orders WHERE id=?1",
        [po_id],
        |r| r.get(0),
    )?;
    if status == "received" {
        return Err(CoreError::Conflict("commande déjà réceptionnée".into()));
    }
    conn.execute(
        "UPDATE purchase_orders SET status='cancelled', updated_at=?1 WHERE id=?2",
        rusqlite::params![util::now_iso(), po_id],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptItemInput {
    pub product_id: String,
    pub po_item_id: Option<String>,
    pub quantity_milli: i64,
    pub unit_cost: i64,
    pub lot_code: Option<String>,
    pub manufactured_at: Option<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptInput {
    pub po_id: Option<String>,
    pub supplier_id: String,
    pub warehouse_id: String,
    pub invoice_no: Option<String>,
    pub invoice_date: Option<String>,
    pub notes: Option<String>,
    pub items: Vec<ReceiptItemInput>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptResult {
    pub receipt_id: String,
    pub receipt_no: String,
    pub total_amount: i64,
    pub tax_total: i64,
    pub debt_created: i64,
}

/// Réception partielle ou complète : entrée de stock (lots, CUMP/FIFO), mise à jour
/// de la commande, dette fournisseur et écriture comptable — dans UNE transaction.
pub fn receive_goods(
    conn: &mut Connection,
    store_id: &str,
    input: &ReceiptInput,
    user_id: &str,
) -> CoreResult<ReceiptResult> {
    if input.items.is_empty() {
        return Err(CoreError::Invalid(
            "réception : au moins un article requis".into(),
        ));
    }
    for it in &input.items {
        if it.quantity_milli <= 0 || it.unit_cost < 0 {
            return Err(CoreError::Invalid(
                "article : quantité positive et coût requis".into(),
            ));
        }
    }
    let now = util::now_iso();
    let date = util::date_of(&now);
    let tx = conn.transaction()?;

    if let Some(po_id) = &input.po_id {
        let (supplier_id, warehouse_id, status): (String, String, String) = tx.query_row(
            "SELECT supplier_id, warehouse_id, status FROM purchase_orders WHERE id=?1",
            [po_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        if supplier_id != input.supplier_id || warehouse_id != input.warehouse_id {
            return Err(CoreError::Conflict(
                "fournisseur ou entrepôt différent de la commande".into(),
            ));
        }
        if !matches!(status.as_str(), "sent" | "partial") {
            return Err(CoreError::Conflict(
                "la commande n'est pas ouverte à la réception".into(),
            ));
        }
    }

    let total_amount: i64 = input
        .items
        .iter()
        .map(|i| money::line_amount(i.quantity_milli, i.unit_cost))
        .sum();
    let (receipt_id, receipt_no) = {
        let (no, _) = util::next_sequence(&tx, store_id, "receipt", "BL")?;
        (util::new_id(), no)
    };
    let mut debt_created = 0i64;
    let mut tax_total = 0i64;
    let mut net_total = 0i64;

    for item in &input.items {
        let gross_line_total = money::line_amount(item.quantity_milli, item.unit_cost);
        let tax_bp = product_tax_rate(&tx, &item.product_id)?;
        let tax_line_total = money::tax_from_ttc(gross_line_total, tax_bp);
        let net_line_total = gross_line_total - tax_line_total;
        tax_total += tax_line_total;
        net_total += net_line_total;

        match (&input.po_id, &item.po_item_id) {
            (Some(po_id), Some(po_item_id)) => {
                let (item_po_id, product_id, ordered, received): (String, String, i64, i64) = tx.query_row(
                    "SELECT po_id, product_id, quantity, received_quantity FROM purchase_items WHERE id=?1",
                    [po_item_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )?;
                if item_po_id != *po_id || product_id != item.product_id {
                    return Err(CoreError::Conflict(
                        "la ligne reçue ne correspond pas à la commande et au produit".into(),
                    ));
                }
                if received + item.quantity_milli > ordered {
                    let name: String = tx.query_row(
                        "SELECT name FROM products WHERE id=?1",
                        [&item.product_id],
                        |r| r.get(0),
                    )?;
                    return Err(CoreError::Conflict(format!(
                        "quantité reçue supérieure à la commande pour « {} »",
                        name
                    )));
                }
                tx.execute(
                    "UPDATE purchase_items SET received_quantity=received_quantity+?1 WHERE id=?2",
                    rusqlite::params![item.quantity_milli, po_item_id],
                )?;
            }
            (Some(_), None) => {
                return Err(CoreError::Invalid(
                    "chaque article d'une réception liée doit référencer sa ligne de commande"
                        .into(),
                ));
            }
            (None, Some(_)) => {
                return Err(CoreError::Invalid(
                    "une ligne de commande ne peut être fournie sans commande liée".into(),
                ));
            }
            (None, None) => {}
        }

        let pack_size: Option<i64> = tx.query_row(
            "SELECT pack_size FROM products WHERE id=?1",
            [&item.product_id],
            |r| r.get(0),
        )?;
        let stock_quantity = match pack_size {
            Some(size) => item
                .quantity_milli
                .checked_mul(size)
                .ok_or_else(|| CoreError::Invalid("quantité reçue hors limites".into()))?,
            None => item.quantity_milli,
        };
        if stock_quantity <= 0 {
            return Err(CoreError::Invalid(
                "quantité de stock reçue invalide".into(),
            ));
        }
        let stock_unit_cost =
            crate::money::div_round_half_up(net_line_total * 1000, stock_quantity);
        let product_cost = crate::money::div_round_half_up(gross_line_total * 1000, stock_quantity);
        // stock
        crate::services::inventory::add_stock(
            &tx,
            &item.product_id,
            "",
            &input.warehouse_id,
            stock_quantity,
            stock_unit_cost,
            "purchase",
            Some(&receipt_id),
            user_id,
            item.lot_code
                .clone()
                .map(|code| crate::services::inventory::LotInput {
                    lot_code: code,
                    manufactured_at: item.manufactured_at.clone(),
                    expires_at: item.expires_at.clone(),
                }),
        )?;
        // mise à jour du coût d'achat du produit (avec historique)
        let old_cost: i64 = tx.query_row(
            "SELECT cost_price FROM products WHERE id=?1",
            [&item.product_id],
            |r| r.get(0),
        )?;
        if old_cost != product_cost {
            tx.execute(
                "UPDATE products SET cost_price=?1, updated_at=?2 WHERE id=?3",
                rusqlite::params![product_cost, now, item.product_id],
            )?;
            tx.execute(
                "INSERT INTO price_history (id, product_id, field, old_value, new_value, changed_by, changed_at)
                 VALUES (?1,?2,'cost',?3,?4,?5,?6)",
                rusqlite::params![util::new_id(), item.product_id, old_cost, product_cost, user_id, now],
            )?;
        }
        debt_created += gross_line_total;
    }

    // statut de la commande
    if let Some(po_id) = &input.po_id {
        let open: i64 = tx.query_row(
            "SELECT COUNT(*) FROM purchase_items pi
             JOIN purchase_orders po ON po.id=pi.po_id
             WHERE pi.po_id=?1 AND po.status NOT IN ('cancelled') AND pi.received_quantity < pi.quantity",
            [po_id],
            |r| r.get(0),
        )?;
        let new_status = if open == 0 { "received" } else { "partial" };
        tx.execute(
            "UPDATE purchase_orders SET status=?1, updated_at=?2 WHERE id=?3",
            rusqlite::params![new_status, now, po_id],
        )?;
    }

    // dette fournisseur
    tx.execute(
        "UPDATE suppliers SET balance=balance+?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![debt_created, now, input.supplier_id],
    )?;

    tx.execute(
        "INSERT INTO goods_receipts (id, receipt_no, po_id, supplier_id, warehouse_id, receipt_date, invoice_no,
             invoice_date, total_amount, tax_total, currency, notes, created_by, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'MGA',?11,?12,?13)",
        rusqlite::params![
            receipt_id, receipt_no, input.po_id, input.supplier_id, input.warehouse_id, date,
            input.invoice_no, input.invoice_date, total_amount, tax_total, input.notes, user_id, now
        ],
    )?;
    for item in &input.items {
        tx.execute(
            "INSERT INTO goods_receipt_items (id, receipt_id, po_item_id, product_id, quantity, unit_cost,
                 lot_code, manufactured_at, expires_at, line_total)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            rusqlite::params![
                util::new_id(), receipt_id, item.po_item_id, item.product_id, item.quantity_milli,
                item.unit_cost, item.lot_code, item.manufactured_at, item.expires_at,
                money::line_amount(item.quantity_milli, item.unit_cost)
            ],
        )?;
    }

    // Les coûts reçus sont TTC : la TVA récupérable est isolée du coût d'achat.
    let supplier_name: String = tx.query_row(
        "SELECT name FROM suppliers WHERE id=?1",
        [&input.supplier_id],
        |r| r.get(0),
    )?;
    let mut entry_lines = vec![crate::models::EntryLine {
        account_code: "601".into(),
        debit: net_total,
        credit: 0,
        label: supplier_name.clone(),
    }];
    if tax_total > 0 {
        entry_lines.push(crate::models::EntryLine {
            account_code: "4452".into(),
            debit: tax_total,
            credit: 0,
            label: "TVA déductible".into(),
        });
    }
    entry_lines.push(crate::models::EntryLine {
        account_code: "401".into(),
        debit: 0,
        credit: total_amount,
        label: supplier_name.clone(),
    });
    let entry_id = crate::services::accounting::post_entry(
        &tx,
        store_id,
        "s_j_ach",
        &date,
        Some(receipt_no.clone()),
        Some(format!("Achat fournisseur : {supplier_name}")),
        "purchase",
        Some(&receipt_id),
        entry_lines,
        user_id,
    )?;
    tx.execute(
        "UPDATE goods_receipts SET entry_id=?1 WHERE id=?2",
        rusqlite::params![entry_id, receipt_id],
    )?;
    tx.commit()?;

    Ok(ReceiptResult {
        receipt_id,
        receipt_no,
        total_amount,
        tax_total,
        debt_created,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoRow {
    pub id: String,
    pub po_no: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub warehouse_id: String,
    pub status: String,
    pub order_date: String,
    pub expected_date: Option<String>,
    pub total_amount: i64,
    pub items_count: i64,
    pub received_items: i64,
}

pub fn list_pos(
    conn: &Connection,
    status: Option<&str>,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<PoRow>> {
    let mut where_sql = String::from("1=1");
    if let Some(st) = status {
        if st != "all" {
            where_sql.push_str(&format!(" AND po.status='{}'", st));
        }
    }
    let total: i64 = conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM purchase_orders po WHERE {}",
            where_sql
        ),
        [],
        |r| r.get(0),
    )?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT po.id, po.po_no, po.supplier_id, s.name, po.warehouse_id, po.status, po.order_date,
                po.expected_date, po.total_amount,
                (SELECT COUNT(*) FROM purchase_items pi WHERE pi.po_id=po.id),
                (SELECT COUNT(*) FROM purchase_items pi WHERE pi.po_id=po.id AND pi.received_quantity>=pi.quantity)
         FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id
         WHERE {} ORDER BY po.order_date DESC LIMIT ?1 OFFSET ?2",
        where_sql
    ))?;
    let items = stmt
        .query_map(
            rusqlite::params![page_size, (page.max(1) - 1) * page_size],
            |r| {
                Ok(PoRow {
                    id: r.get(0)?,
                    po_no: r.get(1)?,
                    supplier_id: r.get(2)?,
                    supplier_name: r.get(3)?,
                    warehouse_id: r.get(4)?,
                    status: r.get(5)?,
                    order_date: r.get(6)?,
                    expected_date: r.get(7)?,
                    total_amount: r.get(8)?,
                    items_count: r.get(9)?,
                    received_items: r.get(10)?,
                })
            },
        )?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

pub fn purchase_summary(
    conn: &Connection,
    month_from: &str,
    month_to: &str,
    series_from: &str,
    series_to: &str,
) -> CoreResult<serde_json::Value> {
    let month_order_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM purchase_orders
         WHERE status!='cancelled' AND order_date>=?1 AND order_date<=?2",
        rusqlite::params![month_from, month_to],
        |r| r.get(0),
    )?;
    let month_order_total: i64 = conn.query_row(
        "SELECT COALESCE(SUM(total_amount),0) FROM purchase_orders
         WHERE status!='cancelled' AND order_date>=?1 AND order_date<=?2",
        rusqlite::params![month_from, month_to],
        |r| r.get(0),
    )?;
    let in_transit_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM purchase_orders WHERE status IN ('sent','partial')",
        [],
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(
        "SELECT pi.quantity-pi.received_quantity, pi.unit_cost
         FROM purchase_items pi
         JOIN purchase_orders po ON po.id=pi.po_id
         WHERE po.status IN ('sent','partial') AND pi.received_quantity<pi.quantity",
    )?;
    let open_items = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let in_transit_total: i64 = open_items
        .iter()
        .map(|(quantity, unit_cost)| money::line_amount(*quantity, *unit_cost))
        .sum();
    let payable_total: i64 = conn.query_row(
        "SELECT COALESCE(SUM(balance),0) FROM suppliers WHERE balance>0",
        [],
        |r| r.get(0),
    )?;
    let payable_suppliers: i64 =
        conn.query_row("SELECT COUNT(*) FROM suppliers WHERE balance>0", [], |r| {
            r.get(0)
        })?;
    let mut stmt = conn.prepare(
        "SELECT SUBSTR(order_date,1,7), COALESCE(SUM(total_amount),0), COUNT(*)
         FROM purchase_orders
         WHERE status!='cancelled' AND order_date>=?1 AND order_date<=?2
         GROUP BY SUBSTR(order_date,1,7)
         ORDER BY SUBSTR(order_date,1,7)",
    )?;
    let monthly = stmt
        .query_map(rusqlite::params![series_from, series_to], |r| {
            Ok(serde_json::json!({
                "month": r.get::<_, String>(0)?,
                "amount": r.get::<_, i64>(1)?,
                "count": r.get::<_, i64>(2)?,
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(serde_json::json!({
        "monthOrderCount": month_order_count,
        "monthOrderTotal": month_order_total,
        "inTransitCount": in_transit_count,
        "inTransitTotal": in_transit_total,
        "payableTotal": payable_total,
        "payableSuppliers": payable_suppliers,
        "monthly": monthly,
    }))
}

pub fn get_po(conn: &Connection, po_id: &str) -> CoreResult<serde_json::Value> {
    let po: (String, String, String, String, String, String, Option<String>, i64, i64, Option<String>) = conn.query_row(
        "SELECT po.po_no, po.supplier_id, s.name, po.warehouse_id, po.status, po.order_date, po.expected_date,
                po.total_amount, po.tax_total, po.notes FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id WHERE po.id=?1",
        [po_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?)),
    )?;
    let mut stmt = conn.prepare(
        "SELECT pi.id, pi.product_id, p.name, pi.quantity, pi.received_quantity, pi.unit_cost, pi.line_total
         FROM purchase_items pi JOIN products p ON p.id=pi.product_id WHERE pi.po_id=?1",
    )?;
    let items = stmt
        .query_map([po_id], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "productId": r.get::<_, String>(1)?,
                "productName": r.get::<_, String>(2)?,
                "quantity": r.get::<_, i64>(3)?,
                "receivedQuantity": r.get::<_, i64>(4)?,
                "unitCost": r.get::<_, i64>(5)?,
                "lineTotal": r.get::<_, i64>(6)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::json!({
        "id": po_id,
        "poNo": po.0, "supplierId": po.1, "supplierName": po.2, "warehouseId": po.3,
        "status": po.4, "orderDate": po.5, "expectedDate": po.6, "totalAmount": po.7, "taxTotal": po.8, "notes": po.9,
        "items": items
    }))
}

pub fn list_receipts(
    conn: &Connection,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let total: i64 = conn.query_row("SELECT COUNT(*) FROM goods_receipts", [], |r| r.get(0))?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(
        "SELECT g.receipt_no, g.receipt_date, g.invoice_no, g.total_amount, g.tax_total, s.name, g.po_id
         FROM goods_receipts g JOIN suppliers s ON s.id=g.supplier_id
         ORDER BY g.created_at DESC LIMIT ?1 OFFSET ?2",
    )?;
    let items = stmt
        .query_map(
            rusqlite::params![page_size, (page.max(1) - 1) * page_size],
            |r| {
                Ok(serde_json::json!({
                    "receiptNo": r.get::<_, String>(0)?,
                    "receiptDate": r.get::<_, String>(1)?,
                    "invoiceNo": r.get::<_, Option<String>>(2)?,
                    "totalAmount": r.get::<_, i64>(3)?,
                    "taxTotal": r.get::<_, i64>(4)?,
                    "supplierName": r.get::<_, String>(5)?,
                    "poId": r.get::<_, Option<String>>(6)?,
                }))
            },
        )?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

/// Historique des achats par produit (pour l'onglet produit et les rapports).
pub fn product_purchase_history(
    conn: &Connection,
    product_id: &str,
) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT g.receipt_date, g.receipt_no, s.name, gri.quantity, gri.unit_cost, gri.line_total
         FROM goods_receipt_items gri
         JOIN goods_receipts g ON g.id=gri.receipt_id
         JOIN suppliers s ON s.id=g.supplier_id
         WHERE gri.product_id=?1 ORDER BY g.receipt_date DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([product_id], |r| {
            Ok(serde_json::json!({
                "date": r.get::<_, String>(0)?,
                "doc": r.get::<_, String>(1)?,
                "supplier": r.get::<_, String>(2)?,
                "quantity": r.get::<_, i64>(3)?,
                "unitCost": r.get::<_, i64>(4)?,
                "total": r.get::<_, i64>(5)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Rapport d'écarts de réception : commandes non annulées dont les lignes ne
/// sont pas toutes complètement reçues, avec quantité manquante et valeur
/// d'écart par ligne. `po_id` filtre sur une commande précise (sinon toutes).
pub fn po_gap_report(conn: &Connection, po_id: Option<&str>) -> CoreResult<serde_json::Value> {
    let mut head_sql = String::from(
        "SELECT po.id, po.po_no, po.status, s.name, po.created_at,
                SUM(pi.quantity), SUM(pi.received_quantity)
         FROM purchase_orders po
         JOIN suppliers s ON s.id=po.supplier_id
         JOIN purchase_items pi ON pi.po_id=po.id
         WHERE po.status NOT IN ('cancelled')",
    );
    let mut params: Vec<String> = Vec::new();
    if let Some(id) = po_id {
        head_sql.push_str(" AND po.id=?");
        params.push(id.to_string());
    }
    head_sql.push_str(
        " GROUP BY po.id
          HAVING SUM(pi.quantity) > SUM(pi.received_quantity)
          ORDER BY po.created_at DESC LIMIT 200",
    );
    let mut stmt = conn.prepare(&head_sql)?;
    let heads = stmt
        .query_map(rusqlite::params_from_iter(params.iter()), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let mut orders = Vec::new();
    let mut total_missing_value = 0i64;
    let mut line_stmt = conn.prepare(
        "SELECT pi.id, p.name, pi.quantity, pi.received_quantity, pi.unit_cost,
                pi.quantity - pi.received_quantity
         FROM purchase_items pi
         JOIN products p ON p.id=pi.product_id
         WHERE pi.po_id=?1 AND pi.received_quantity < pi.quantity
         ORDER BY p.name",
    )?;
    for (id, po_no, status, supplier, created_at, ordered, received) in heads {
        let lines = line_stmt
            .query_map([&id], |r| {
                let missing: i64 = r.get(5)?;
                let unit_cost: i64 = r.get(4)?;
                Ok(serde_json::json!({
                    "itemId": r.get::<_, String>(0)?,
                    "productName": r.get::<_, String>(1)?,
                    "ordered": r.get::<_, i64>(2)?,
                    "received": r.get::<_, i64>(3)?,
                    "missing": missing,
                    "unitCost": unit_cost,
                    "missingValue": money::line_amount(missing, unit_cost),
                }))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let missing = ordered - received;
        let order_missing_value: i64 = lines
            .iter()
            .map(|l| l["missingValue"].as_i64().unwrap_or(0))
            .sum();
        total_missing_value += order_missing_value;
        orders.push(serde_json::json!({
            "poId": id, "poNo": po_no, "status": status, "supplierName": supplier,
            "createdAt": created_at, "ordered": ordered, "received": received,
            "missing": missing, "missingValue": order_missing_value,
            "lines": lines,
        }));
    }
    drop(line_stmt);
    Ok(serde_json::json!({ "orders": orders, "totalMissingValue": total_missing_value }))
}

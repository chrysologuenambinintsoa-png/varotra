//! Approvisionnement : commandes fournisseurs, réceptions partielles ou
//! complètes, contrôle des quantités et des prix, enregistrement des lots,
//! mise à jour du stock et des coûts d'achat, dettes fournisseurs.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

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
}

/// Crée une commande fournisseur (brouillon ou envoyée).
pub fn create_po(conn: &Connection, store_id: &str, input: &PoInput, user_id: &str) -> CoreResult<PoResult> {
    if input.items.is_empty() {
        return Err(CoreError::Invalid("commande : au moins un article requis".into()));
    }
    for it in &input.items {
        if it.quantity_milli <= 0 || it.unit_cost < 0 {
            return Err(CoreError::Invalid("article : quantité positive et coût positif requis".into()));
        }
    }
    let now = util::now_iso();
    let total: i64 = input.items.iter().map(|i| money::line_amount(i.quantity_milli, i.unit_cost)).sum();
    let id = util::new_id();
    let (po_no, _) = util::next_sequence(conn, store_id, "po", "CMD")?;
    conn.execute(
        "INSERT INTO purchase_orders (id, po_no, supplier_id, warehouse_id, status, order_date, expected_date,
             currency, exchange_rate_scaled, total_amount, notes, created_by, created_at, updated_at)
         VALUES (?1,?2,?3,?4,'sent',?5,?6,?7,?8,?9,?10,?11,?12,?12)",
        rusqlite::params![
            id, po_no, input.supplier_id, input.warehouse_id, util::date_of(&now),
            input.expected_date, input.currency, input.exchange_rate_scaled, total,
            input.notes, user_id, now
        ],
    )?;
    for it in &input.items {
        conn.execute(
            "INSERT INTO purchase_items (id, po_id, product_id, quantity, unit_cost, line_total)
             VALUES (?1,?2,?3,?4,?5,?6)",
            rusqlite::params![util::new_id(), id, it.product_id, it.quantity_milli, it.unit_cost,
                money::line_amount(it.quantity_milli, it.unit_cost)],
        )?;
    }
    Ok(PoResult { id, po_no, total_amount: total })
}

pub fn cancel_po(conn: &Connection, po_id: &str) -> CoreResult<()> {
    let status: String = conn.query_row("SELECT status FROM purchase_orders WHERE id=?1", [po_id], |r| r.get(0))?;
    if status == "received" {
        return Err(CoreError::Conflict("commande déjà réceptionnée".into()));
    }
    conn.execute("UPDATE purchase_orders SET status='cancelled', updated_at=?1 WHERE id=?2", rusqlite::params![util::now_iso(), po_id])?;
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
    pub debt_created: i64,
}

/// Réception partielle ou complète : entrée de stock (lots, CUMP/FIFO), mise à jour
/// de la commande, dette fournisseur et écriture comptable — dans UNE transaction.
pub fn receive_goods(conn: &mut Connection, store_id: &str, input: &ReceiptInput, user_id: &str) -> CoreResult<ReceiptResult> {
    if input.items.is_empty() {
        return Err(CoreError::Invalid("réception : au moins un article requis".into()));
    }
    for it in &input.items {
        if it.quantity_milli <= 0 || it.unit_cost < 0 {
            return Err(CoreError::Invalid("article : quantité positive et coût requis".into()));
        }
    }
    let now = util::now_iso();
    let date = util::date_of(&now);
    let tx = conn.transaction()?;

    let total_amount: i64 = input.items.iter().map(|i| money::line_amount(i.quantity_milli, i.unit_cost)).sum();
    let (receipt_id, receipt_no) = {
        let (no, _) = util::next_sequence(&tx, store_id, "receipt", "BL")?;
        (util::new_id(), no)
    };
    let mut debt_created = 0i64;

    for item in &input.items {
        let pack_size: Option<i64> = tx.query_row(
            "SELECT pack_size FROM products WHERE id=?1",
            [&item.product_id],
            |r| r.get(0),
        )?;
        let stock_quantity = match pack_size {
            Some(size) => item.quantity_milli.checked_mul(size)
                .ok_or_else(|| CoreError::Invalid("quantité reçue hors limites".into()))?,
            None => item.quantity_milli,
        };
        let stock_unit_cost = pack_size
            .map(|size| crate::money::div_round_half_up(item.unit_cost, size))
            .unwrap_or(item.unit_cost);
        // stock
        crate::services::inventory::add_stock(
            &tx, &item.product_id, "", &input.warehouse_id, stock_quantity, stock_unit_cost,
            "purchase", Some(&receipt_id), user_id,
            item.lot_code.clone().map(|code| crate::services::inventory::LotInput {
                lot_code: code,
                manufactured_at: item.manufactured_at.clone(),
                expires_at: item.expires_at.clone(),
            }),
        )?;
        // mise à jour de la commande + contrôle quantitatif
        if let Some(po_item_id) = &item.po_item_id {
            let (ordered, received): (i64, i64) = tx.query_row(
                "SELECT quantity, received_quantity FROM purchase_items WHERE id=?1",
                [po_item_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if received + item.quantity_milli > ordered {
                let name: String = tx.query_row("SELECT name FROM products WHERE id=?1", [&item.product_id], |r| r.get(0))?;
                return Err(CoreError::Conflict(format!(
                    "quantité reçue supérieure à la commande pour « {} »", name
                )));
            }
            tx.execute(
                "UPDATE purchase_items SET received_quantity=received_quantity+?1 WHERE id=?2",
                rusqlite::params![item.quantity_milli, po_item_id],
            )?;
        }
        // mise à jour du coût d'achat du produit (avec historique)
        let old_cost: i64 = tx.query_row("SELECT cost_price FROM products WHERE id=?1", [&item.product_id], |r| r.get(0))?;
        if old_cost != stock_unit_cost {
            tx.execute(
                "UPDATE products SET cost_price=?1, updated_at=?2 WHERE id=?3",
                rusqlite::params![stock_unit_cost, now, item.product_id],
            )?;
            tx.execute(
                "INSERT INTO price_history (id, product_id, field, old_value, new_value, changed_by, changed_at)
                 VALUES (?1,?2,'cost',?3,?4,?5,?6)",
                rusqlite::params![util::new_id(), item.product_id, old_cost, stock_unit_cost, user_id, now],
            )?;
        }
        debt_created += money::line_amount(item.quantity_milli, item.unit_cost);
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
             invoice_date, total_amount, currency, notes, created_by, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'MGA',?10,?11,?12)",
        rusqlite::params![
            receipt_id, receipt_no, input.po_id, input.supplier_id, input.warehouse_id, date,
            input.invoice_no, input.invoice_date, total_amount, input.notes, user_id, now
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

    // écriture comptable : D 601 Achats / C 401 Fournisseurs (méthode des achats)
    let supplier_name: String = tx.query_row("SELECT name FROM suppliers WHERE id=?1", [&input.supplier_id], |r| r.get(0))?;
    let entry_id = crate::services::accounting::post_entry(
        &tx, store_id, "s_j_ach", &date, Some(receipt_no.clone()),
        Some(format!("Achat fournisseur : {supplier_name}")), "purchase", Some(&receipt_id),
        vec![
            crate::models::EntryLine { account_code: "601".into(), debit: total_amount, credit: 0, label: supplier_name.clone() },
            crate::models::EntryLine { account_code: "401".into(), debit: 0, credit: total_amount, label: supplier_name },
        ],
        user_id,
    )?;
    tx.execute("UPDATE goods_receipts SET entry_id=?1 WHERE id=?2", rusqlite::params![entry_id, receipt_id])?;
    tx.commit()?;

    Ok(ReceiptResult { receipt_id, receipt_no, total_amount, debt_created })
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

pub fn list_pos(conn: &Connection, status: Option<&str>, page: i64, page_size: i64) -> CoreResult<crate::models::Page<PoRow>> {
    let mut where_sql = String::from("1=1");
    if status.is_some() && status != Some("all") {
        where_sql.push_str(&format!(" AND po.status='{}'", status.unwrap()));
    }
    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM purchase_orders po WHERE {}", where_sql),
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
        .query_map(rusqlite::params![page_size, (page.max(1) - 1) * page_size], |r| {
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
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

pub fn get_po(conn: &Connection, po_id: &str) -> CoreResult<serde_json::Value> {
    let po: (String, String, String, String, String, String, Option<String>, i64, Option<String>) = conn.query_row(
        "SELECT po.po_no, po.supplier_id, s.name, po.warehouse_id, po.status, po.order_date, po.expected_date,
                po.total_amount, po.notes FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id WHERE po.id=?1",
        [po_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)),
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
        "status": po.4, "orderDate": po.5, "expectedDate": po.6, "totalAmount": po.7, "notes": po.8,
        "items": items
    }))
}

pub fn list_receipts(conn: &Connection, page: i64, page_size: i64) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let total: i64 = conn.query_row("SELECT COUNT(*) FROM goods_receipts", [], |r| r.get(0))?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(
        "SELECT g.receipt_no, g.receipt_date, g.invoice_no, g.total_amount, s.name, g.po_id
         FROM goods_receipts g JOIN suppliers s ON s.id=g.supplier_id
         ORDER BY g.created_at DESC LIMIT ?1 OFFSET ?2",
    )?;
    let items = stmt
        .query_map(rusqlite::params![page_size, (page.max(1) - 1) * page_size], |r| {
            Ok(serde_json::json!({
                "receiptNo": r.get::<_, String>(0)?,
                "receiptDate": r.get::<_, String>(1)?,
                "invoiceNo": r.get::<_, Option<String>>(2)?,
                "totalAmount": r.get::<_, i64>(3)?,
                "supplierName": r.get::<_, String>(4)?,
                "poId": r.get::<_, Option<String>>(5)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

/// Historique des achats par produit (pour l'onglet produit et les rapports).
pub fn product_purchase_history(conn: &Connection, product_id: &str) -> CoreResult<Vec<serde_json::Value>> {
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

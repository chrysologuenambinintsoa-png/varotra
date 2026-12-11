//! Caisse / POS : moteur de vente transactionnel.
//! Chaque vente validée = UNE transaction SQLite unique qui :
//!   1. calcule exactement sous-total, remises, taxes, total (entiers),
//!   2. consomme le stock valorisé (FIFO/FEFO/CUMP),
//!   3. enregistre les paiements (multi-modes, multidevise, mixte),
//!   4. gère la monnaie à rendre, le crédit client et la caisse,
//!   5. génère l'écriture comptable et la facture.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleItemInput {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub quantity_milli: i64,
    /// Prix saisi (remplace le prix catalogue si fourni — permission pos.price_edit requise côté UI)
    pub unit_price: Option<i64>,
    pub discount_bp: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentInput {
    pub method_id: String,
    pub amount: i64,
    pub currency: String,
    pub exchange_rate_scaled: i64,
    pub reference: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSaleInput {
    pub warehouse_id: String,
    pub register_id: Option<String>,
    pub customer_id: Option<String>,
    pub items: Vec<SaleItemInput>,
    pub payments: Vec<PaymentInput>,
    pub note: Option<String>,
    pub held_basket_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleResult {
    pub sale_id: String,
    pub sale_no: String,
    pub invoice_id: Option<String>,
    pub invoice_no: Option<String>,
    pub subtotal_ht: i64,
    pub discount_total: i64,
    pub tax_total: i64,
    pub total: i64,
    pub paid_total: i64,
    pub change_due: i64,
    pub credit_added: i64,
    pub cost_total: i64,
}

struct ComputedItem {
    product_id: String,
    variant_id: String,
    name: String,
    unit_id: Option<String>,
    sale_type: String,
    quantity_milli: i64,
    unit_price: i64,
    discount_bp: i64,
    discount_amount: i64,
    tax_bp: i64,
    tax_amount: i64,
    line_ht: i64,
    line_total: i64,
    cogs: i64,
    track_stock: bool,
    deposit: i64,
    notes: Option<String>,
}

/// Calcule les lignes exactement (entiers uniquement).
fn compute_lines(tx: &Transaction, input: &NewSaleInput, tax_inclusive: bool) -> CoreResult<Vec<ComputedItem>> {
    let mut out = Vec::new();
    for item in &input.items {
        if item.quantity_milli <= 0 {
            return Err(CoreError::Invalid("quantité : valeur positive attendue".into()));
        }
        let variant = item.variant_id.as_deref().unwrap_or("");
        let row: (String, Option<String>, i64, i64, Option<i64>, Option<String>, Option<String>, Option<String>, String, bool, i64, i64) = tx.query_row(
            "SELECT p.name, p.sale_unit_id, p.cost_price, p.sale_price, p.promo_price, p.promo_starts,
                    p.promo_ends, p.tax_rate_id, p.sale_type, p.track_stock, p.deposit,
                    COALESCE((SELECT rate_bp FROM tax_rates t WHERE t.id=p.tax_rate_id),0)
             FROM products p WHERE p.id=?1 AND p.status='active'",
            [&item.product_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get::<_, i64>(9)? != 0, r.get(10)?, r.get(11)?)),
        )
        .map_err(|_| CoreError::NotFound("produit actif".into()))?;
        let (name, unit_id, _cost, sale_price, promo_price, promo_starts, promo_ends, _tax_id, sale_type, track_stock, deposit, tax_bp) = row;
        let now = util::now_iso();
        let catalog_price = crate::services::catalog::effective_price(sale_price, promo_price, promo_starts.as_deref(), promo_ends.as_deref(), &now);
        let unit_price = item.unit_price.unwrap_or(catalog_price);
        if unit_price < 0 {
            return Err(CoreError::Invalid("prix unitaire : valeur positive attendue".into()));
        }
        let gross = money::line_amount(item.quantity_milli, unit_price);
        let discount = money::discount_amount(gross, item.discount_bp);
        let (line_total, tax_amount, line_ht) = if tax_inclusive {
            let ttc = gross - discount;
            let tax = money::tax_from_ttc(ttc, tax_bp);
            (ttc, tax, ttc - tax)
        } else {
            let ht = gross - discount;
            let tax = money::tax_from_ht(ht, tax_bp);
            (ht + tax, tax, ht)
        };
        out.push(ComputedItem {
            product_id: item.product_id.clone(),
            variant_id: variant.into(),
            name: name.clone(),
            unit_id,
            sale_type,
            quantity_milli: item.quantity_milli,
            unit_price,
            discount_bp: item.discount_bp,
            discount_amount: discount,
            tax_bp,
            tax_amount,
            line_ht,
            line_total,
            cogs: 0, // rempli à la consommation du stock
            track_stock,
            deposit,
            notes: item.notes.clone(),
        });
    }
    if out.is_empty() {
        return Err(CoreError::Invalid("vente : au moins un article requis".into()));
    }
    Ok(out)
}

/// Crée la vente complète — UNE transaction, cohérence garantie.
pub fn create_sale(
    tx: &Transaction,
    store_id: &str,
    input: &NewSaleInput,
    user_id: &str,
    tax_inclusive: bool,
) -> CoreResult<SaleResult> {
    let mut items = compute_lines(tx, input, tax_inclusive)?;

    // Consommation de stock valorisée — COGS par article
    let mut cogs_total = 0i64;
    for item in items.iter_mut() {
        if item.track_stock {
            let cost = crate::services::inventory::consume_stock(
                tx, &item.product_id, &item.variant_id, &input.warehouse_id,
                item.quantity_milli, "out", "sale", None, user_id, None,
            )?;
            item.cogs = cost;
            cogs_total += cost;
        }
    }

    let subtotal_ht: i64 = items.iter().map(|i| i.line_ht).sum();
    let discount_total: i64 = items.iter().map(|i| i.discount_amount).sum();
    let tax_total: i64 = items.iter().map(|i| i.tax_amount).sum();
    let deposit_total: i64 = items.iter().map(|i| money::line_amount(i.quantity_milli, i.deposit)).sum();
    let total: i64 = items.iter().map(|i| i.line_total).sum::<i64>() + deposit_total;

    // Paiements : allocation séquentielle, monnaie à rendre pour le dernier paiement cash
    let mut paid_total = 0i64;
    let mut allocated_total = 0i64;
    let mut cash_movements: Vec<(String, i64)> = Vec::new();
    let mut payments_rows: Vec<(String, i64, String, i64, i64, Option<String>)> = Vec::new(); // method, amount, currency, rate, amount_main, ref
    for p in &input.payments {
        if p.amount <= 0 {
            return Err(CoreError::Invalid("paiement : montant positif requis".into()));
        }
        let amount_main = money::convert_to_main(p.amount, p.exchange_rate_scaled);
        paid_total += amount_main;
        let remaining = total - allocated_total;
        if remaining <= 0 {
            break; // excédent ignoré (monnaie rendue)
        }
        let applied_main = amount_main.min(remaining);
        allocated_total += applied_main;
        payments_rows.push((p.method_id.clone(), p.amount, p.currency.clone(), p.exchange_rate_scaled, applied_main, p.reference.clone()));
        // caisse physique pour les modes cash
        if let Some(rid) = &input.register_id {
            let is_cash: i64 = tx.query_row("SELECT is_cash_like FROM payment_modes WHERE id=?1", [&p.method_id], |r| r.get(0))?;
            if is_cash != 0 {
                cash_movements.push((rid.clone(), applied_main));
            }
        }
    }
    let change_due = (paid_total - total).max(0);
    let credit_added = (total - allocated_total).max(0);

    // Crédit client : client requis + limite vérifiée
    if credit_added > 0 {
        let customer = input
            .customer_id
            .as_ref()
            .ok_or_else(|| CoreError::Invalid("montant insuffisant — sélectionnez un client pour une vente à crédit".into()))?;
        let (balance, limit): (i64, i64) = tx.query_row(
            "SELECT balance, credit_limit FROM customers WHERE id=?1",
            [customer],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if limit <= 0 {
            return Err(CoreError::PermissionDenied(format!("crédit non autorisé pour ce client (limite : 0)")));
        }
        if balance + credit_added > limit {
            return Err(CoreError::PermissionDenied(format!(
                "limite de crédit dépassée : dû {} + {} > limite {}",
                money::format_minor(balance, 0),
                money::format_minor(credit_added, 0),
                money::format_minor(limit, 0)
            )));
        }
    }

    // Enregistrement de la vente
    let now = util::now_iso();
    let (sale_no, _) = util::next_sequence(tx, store_id, "sale", "VTE")?;
    let sale_id = util::new_id();
    tx.execute(
        "INSERT INTO sales (id, sale_no, register_id, session_id, warehouse_id, customer_id, user_id, status,
             sale_date, subtotal_ht, discount_total, tax_total, total, total_currency, cost_total,
             exchange_rate_scaled, note, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,'completed',?8,?9,?10,?11,?12,'MGA',?13,1000000,?14,?15)",
        rusqlite::params![
            sale_id, sale_no, input.register_id, input.register_id.as_deref().and_then(|rid| {
                tx.query_row("SELECT id FROM cash_sessions WHERE register_id=?1 AND status='open'", [rid], |r| r.get::<_, String>(0)).ok()
            }),
            input.warehouse_id, input.customer_id, user_id, util::date_of(&now),
            subtotal_ht, discount_total, tax_total, total, cogs_total, input.note, now
        ],
    )?;

    for item in &items {
        tx.execute(
            "INSERT INTO sale_items (id, sale_id, product_id, variant_id, name_snapshot, unit_id, sale_type,
                 quantity, unit_price, discount_bp, discount_amount, tax_bp, tax_amount, line_ht, line_total,
                 unit_cost, notes)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            rusqlite::params![
                util::new_id(), sale_id, item.product_id, item.variant_id, item.name, item.unit_id,
                item.sale_type, item.quantity_milli, item.unit_price, item.discount_bp, item.discount_amount,
                item.tax_bp, item.tax_amount, item.line_ht, item.line_total,
                if item.quantity_milli > 0 { money::div_round_half_up(item.cogs, item.quantity_milli) } else { 0 },
                item.notes
            ],
        )?;
    }

    for (method, amount, currency, rate, applied_main, reference) in &payments_rows {
        tx.execute(
            "INSERT INTO sale_payments (id, sale_id, method_id, amount, currency, exchange_rate_scaled, amount_main, reference, paid_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            rusqlite::params![util::new_id(), sale_id, method, amount, currency, rate, applied_main, reference, now],
        )?;
    }
    for (rid, amount) in &cash_movements {
        if *amount > 0 {
            crate::services::cash::record_cash_movement(tx, Some(rid), "s_p_cash", *amount, "sale", Some(&sale_id), Some(&sale_no), user_id)?;
        }
    }

    if credit_added > 0 {
        tx.execute(
            "UPDATE customers SET balance=balance+?1, updated_at=?2 WHERE id=?3",
            rusqlite::params![credit_added, now, input.customer_id],
        )?;
    }

    // Panier en attente consommé
    if let Some(hb) = &input.held_basket_id {
        tx.execute("DELETE FROM held_baskets WHERE id=?1", [hb])?;
    }

    // Facture si client identifié
    let mut invoice_id: Option<String> = None;
    let mut invoice_no: Option<String> = None;
    if input.customer_id.is_some() {
        let (ino, _) = util::next_sequence(tx, store_id, "invoice", "FAC")?;
        let iid = util::new_id();
        tx.execute(
            "INSERT INTO invoices (id, invoice_no, sale_id, customer_id, format, status, issued_at, total, currency, created_at)
             VALUES (?1,?2,?3,?4,'a4','issued',?5,?6,'MGA',?5)",
            rusqlite::params![iid, ino, sale_id, input.customer_id, now, total],
        )?;
        invoice_id = Some(iid);
        invoice_no = Some(ino);
    }

    // Écriture comptable : D 571 cash + D 521 autres / D 411 crédit ; C 701 HT ; C 4431 TVA
    let mut lines = Vec::new();
    let mut cash_paid = 0i64;
    let mut bank_paid = 0i64;
    for (method, _amount, _cur, _rate, applied_main, _reference) in &payments_rows {
        let is_cash: i64 = tx.query_row("SELECT is_cash_like FROM payment_modes WHERE id=?1", [method], |r| r.get(0))?;
        if is_cash != 0 {
            cash_paid += applied_main;
        } else {
            bank_paid += applied_main;
        }
    }
    if cash_paid > 0 {
        lines.push(crate::models::EntryLine { account_code: "571".into(), debit: cash_paid, credit: 0, label: "Encaissement caisse".into() });
    }
    if bank_paid > 0 {
        lines.push(crate::models::EntryLine { account_code: "521".into(), debit: bank_paid, credit: 0, label: "Encaissement banque".into() });
    }
    if credit_added > 0 {
        lines.push(crate::models::EntryLine { account_code: "411".into(), debit: credit_added, credit: 0, label: "Vente à crédit".into() });
    }
    if subtotal_ht > 0 {
        lines.push(crate::models::EntryLine { account_code: "701".into(), debit: 0, credit: subtotal_ht, label: "Ventes de marchandises".into() });
    }
    if tax_total > 0 {
        lines.push(crate::models::EntryLine { account_code: "4431".into(), debit: 0, credit: tax_total, label: "TVA facturée".into() });
    }
    if deposit_total > 0 {
        lines.push(crate::models::EntryLine { account_code: "471".into(), debit: 0, credit: deposit_total, label: "Consignes".into() });
    }
    if !lines.is_empty() {
        crate::services::accounting::post_entry(
            tx, store_id, "s_j_vte", &util::date_of(&now), Some(sale_no.clone()),
            Some("Vente comptoir".to_string()), "sale", Some(&sale_id), lines, user_id,
        )?;
    }

    Ok(SaleResult {
        sale_id,
        sale_no,
        invoice_id,
        invoice_no,
        subtotal_ht,
        discount_total,
        tax_total,
        total,
        paid_total,
        change_due,
        credit_added,
        cost_total: cogs_total,
    })
}

impl ComputedItem {}

// ---------------------------------------------------------------------------
// Paniers en attente (persistés)
// ---------------------------------------------------------------------------

pub fn hold_basket(conn: &Connection, name: &str, register_id: &str, user_id: &str, payload: &serde_json::Value) -> CoreResult<String> {
    let id = util::new_id();
    conn.execute(
        "INSERT INTO held_baskets (id, name, register_id, user_id, payload, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        rusqlite::params![id, name, register_id, user_id, payload.to_string(), util::now_iso()],
    )?;
    Ok(id)
}

pub fn list_held_baskets(conn: &Connection, register_id: &str) -> CoreResult<Vec<serde_json::Value>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, user_id, payload, created_at FROM held_baskets WHERE register_id=?1 ORDER BY created_at DESC",
    )?;
    let rows = stmt
        .query_map([register_id], |r| {
            let payload: String = r.get(3)?;
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "userId": r.get::<_, String>(2)?,
                "payload": serde_json::from_str::<serde_json::Value>(&payload).ok(),
                "createdAt": r.get::<_, String>(4)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

pub fn delete_held_basket(conn: &Connection, id: &str) -> CoreResult<()> {
    conn.execute("DELETE FROM held_baskets WHERE id=?1", [id])?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Retours, remboursements et annulations contrôlées
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundItemInput {
    pub sale_item_id: String,
    pub quantity_milli: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundInput {
    pub sale_id: String,
    pub refund_type: String, // return | cancellation
    pub items: Vec<RefundItemInput>,
    pub reason: String,
    pub restock: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundResult {
    pub refund_id: String,
    pub refund_no: String,
    pub amount: i64,
    pub restocked: bool,
}

pub fn refund_sale(conn: &mut Connection, store_id: &str, input: &RefundInput, user_id: &str) -> CoreResult<RefundResult> {
    if !["return", "cancellation"].contains(&input.refund_type.as_str()) {
        return Err(CoreError::Invalid("type de retour : return | cancellation".into()));
    }
    if input.items.is_empty() {
        return Err(CoreError::Invalid("retour : au moins un article requis".into()));
    }
    let tx = conn.transaction()?;
    let (sale_no, sale_status, warehouse_id, customer_id): (String, String, String, Option<String>) = tx.query_row(
        "SELECT sale_no, status, warehouse_id, customer_id FROM sales WHERE id=?1",
        [&input.sale_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    if sale_status != "completed" && sale_status != "partially_refunded" {
        return Err(CoreError::Conflict(format!("vente {} non remboursable (statut {})", sale_no, sale_status)));
    }
    let now = util::now_iso();
    let date = util::date_of(&now);
    let (refund_id, refund_no) = {
        let (no, _) = util::next_sequence(&tx, store_id, "refund", "RET")?;
        (util::new_id(), no)
    };
    let mut refund_total = 0i64;
    let mut refund_ht = 0i64;
    let mut refund_tax = 0i64;
    let mut any_restocked = false;

    for ri in &input.items {
        let (qty, unit_price, line_total, tax_bp, unit_cost, product_id, variant_id, original_sale): (i64, i64, i64, i64, i64, String, String, String) = tx.query_row(
            "SELECT quantity, unit_price, line_total, tax_bp, unit_cost, product_id, variant_id, sale_id
             FROM sale_items WHERE id=?1",
            [&ri.sale_item_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
        )?;
        if original_sale != input.sale_id {
            return Err(CoreError::Invalid("article ne faisant pas partie de la vente".into()));
        }
        // quantité déjà retournée
        let already: i64 = tx.query_row(
            "SELECT COALESCE(SUM(quantity),0) FROM refund_items WHERE sale_item_id=?1",
            [&ri.sale_item_id],
            |r| r.get(0),
        )?;
        if ri.quantity_milli <= 0 || already + ri.quantity_milli > qty {
            return Err(CoreError::Invalid(format!(
                "quantité retournée invalide (déjà retourné {} / {})",
                money::qty_milli_to_string(already),
                money::qty_milli_to_string(qty)
            )));
        }
        let line_refund = money::div_round_half_up(line_total * ri.quantity_milli, qty);
        let tax_part = money::tax_from_ttc(line_refund, tax_bp);
        let ht_part = line_refund - tax_part;
        refund_total += line_refund;
        refund_ht += ht_part;
        refund_tax += tax_part;

        tx.execute(
            "INSERT INTO refund_items (id, refund_id, sale_item_id, product_id, quantity, unit_price, line_total, restocked)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            rusqlite::params![util::new_id(), refund_id, ri.sale_item_id, product_id, ri.quantity_milli, unit_price, line_refund, input.restock as i64],
        )?;
        if input.restock {
            crate::services::inventory::add_stock(
                &tx, &product_id, &variant_id, &warehouse_id, ri.quantity_milli,
                unit_cost.max(1), "refund", Some(&refund_id), user_id, None,
            )?;
            any_restocked = true;
        }
    }

    tx.execute(
        "INSERT INTO refunds (id, refund_no, sale_id, refund_type, amount, currency, reason, restocked, user_id, created_at)
         VALUES (?1,?2,?3,?4,?5,'MGA',?6,?7,?8,?9)",
        rusqlite::params![refund_id, refund_no, input.sale_id, input.refund_type, refund_total, input.reason, input.restock as i64, user_id, now],
    )?;

    // statut de la vente
    let fully: i64 = tx.query_row(
        "SELECT COALESCE(SUM(ri.quantity),0) FROM refund_items ri
         JOIN refunds r ON r.id=ri.refund_id
         JOIN sale_items si ON si.id=ri.sale_item_id
         WHERE si.sale_id=?1",
        [&input.sale_id],
        |r| r.get(0),
    )?;
    let total_qty: i64 = tx.query_row(
        "SELECT COALESCE(SUM(quantity),0) FROM sale_items WHERE sale_id=?1",
        [&input.sale_id],
        |r| r.get(0),
    )?;
    let new_status = if fully >= total_qty { "refunded" } else { "partially_refunded" };
    tx.execute(
        "UPDATE sales SET status=?1 WHERE id=?2",
        rusqlite::params![new_status, input.sale_id],
    )?;

    // crédit client réduit si la vente était à crédit
    if let Some(cust) = &customer_id {
        tx.execute(
            "UPDATE customers SET balance=balance-?1, updated_at=?2 WHERE id=?3",
            rusqlite::params![refund_total, now, cust],
        )?;
    }

    // écriture comptable : D 701 HT + D 4431 TVA / C 571 (remboursement en caisse)
    crate::services::accounting::post_entry(
        &tx, store_id, "s_j_vte", &date, Some(refund_no.clone()),
        Some(format!("{} : {}", if input.refund_type == "cancellation" { "Annulation" } else { "Retour" }, sale_no)),
        "refund", Some(&refund_id),
        vec![
            crate::models::EntryLine { account_code: "701".into(), debit: refund_ht, credit: 0, label: "Retour marchandise".into() },
            crate::models::EntryLine { account_code: "4431".into(), debit: refund_tax, credit: 0, label: "TVA sur retour".into() },
            crate::models::EntryLine { account_code: "571".into(), debit: 0, credit: refund_total, label: "Remboursement".into() },
        ],
        user_id,
    )?;
    // mouvement de caisse négatif
    crate::services::cash::record_cash_movement(
        &tx, None, "s_p_cash", -refund_total, "refund", Some(&refund_id), Some(&refund_no), user_id,
    )?;
    tx.commit()?;
    let _ = any_restocked;
    Ok(RefundResult { refund_id, refund_no, amount: refund_total, restocked: input.restock })
}

// ---------------------------------------------------------------------------
// Historique des ventes
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleRow {
    pub id: String,
    pub sale_no: String,
    pub sale_date: String,
    pub total: i64,
    pub status: String,
    pub customer_name: Option<String>,
    pub user_id: String,
    pub items_count: i64,
    pub payment_methods: String,
}

pub fn list_sales(conn: &Connection, from: &str, to: &str, status: Option<&str>, user_id: Option<&str>, query: &str, page: i64, page_size: i64) -> CoreResult<crate::models::Page<SaleRow>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let mut where_sql = String::from("s.sale_date>=?1 AND s.sale_date<=?2 AND (LOWER(s.sale_no) LIKE ?3 OR LOWER(COALESCE(c.name,'')) LIKE ?3)");
    if status.is_some() && status != Some("all") {
        where_sql.push_str(&format!(" AND s.status='{}'", status.unwrap()));
    }
    if user_id.is_some() {
        where_sql.push_str(" AND s.user_id=?4");
    }
    let count_sql = format!(
        "SELECT COUNT(*) FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE {}",
        where_sql
    );
    let total: i64 = if let Some(user_id) = user_id {
        conn.query_row(&count_sql, rusqlite::params![from, to, like, user_id], |r| r.get(0))?
    } else {
        conn.query_row(&count_sql, rusqlite::params![from, to, like], |r| r.get(0))?
    };
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT s.id, s.sale_no, s.sale_date, s.total, s.status, c.name, s.user_id,
                (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id=s.id),
                COALESCE((SELECT GROUP_CONCAT(m.name, ', ') FROM sale_payments sp
                          LEFT JOIN payment_modes m ON m.id=sp.method_id WHERE sp.sale_id=s.id),'')
         FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
         WHERE {} ORDER BY s.sale_date DESC, s.created_at DESC LIMIT ?{} OFFSET ?{}",
        where_sql,
        if user_id.is_some() { 5 } else { 4 },
        if user_id.is_some() { 6 } else { 5 }
    ))?;
    let offset = (page.max(1) - 1) * page_size;
    let map = |r: &rusqlite::Row| -> rusqlite::Result<SaleRow> {
        Ok(SaleRow {
            id: r.get(0)?,
            sale_no: r.get(1)?,
            sale_date: r.get(2)?,
            total: r.get(3)?,
            status: r.get(4)?,
            customer_name: r.get(5)?,
            user_id: r.get(6)?,
            items_count: r.get(7)?,
            payment_methods: r.get(8)?,
        })
    };
    let items = if user_id.is_some() {
        stmt.query_map(rusqlite::params![from, to, like, user_id.unwrap(), page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    } else {
        stmt.query_map(rusqlite::params![from, to, like, page_size, offset], map)?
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
    fn list_sales_without_user_filter() {
        let conn = open_memory().unwrap();

        let page = list_sales(&conn, "2026-01-01", "2026-12-31", None, None, "", 1, 25).unwrap();

        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }
}

pub fn get_sale(conn: &Connection, sale_id: &str) -> CoreResult<serde_json::Value> {
    let sale = conn.query_row(
        "SELECT s.id, s.sale_no, s.sale_date, s.created_at, s.subtotal_ht, s.discount_total, s.tax_total,
                s.total, s.status, s.cost_total, s.note, s.warehouse_id, s.customer_id, c.name,
                s.user_id, u.full_name, s.register_id, s.session_id
         FROM sales s
         LEFT JOIN customers c ON c.id=s.customer_id
         LEFT JOIN users u ON u.id=s.user_id
         WHERE s.id=?1",
        [sale_id],
        |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "saleNo": r.get::<_, String>(1)?,
                "saleDate": r.get::<_, String>(2)?,
                "createdAt": r.get::<_, String>(3)?,
                "subtotalHt": r.get::<_, i64>(4)?,
                "discountTotal": r.get::<_, i64>(5)?,
                "taxTotal": r.get::<_, i64>(6)?,
                "total": r.get::<_, i64>(7)?,
                "status": r.get::<_, String>(8)?,
                "costTotal": r.get::<_, i64>(9)?,
                "note": r.get::<_, Option<String>>(10)?,
                "warehouseId": r.get::<_, String>(11)?,
                "customerId": r.get::<_, Option<String>>(12)?,
                "customerName": r.get::<_, Option<String>>(13)?,
                "userId": r.get::<_, String>(14)?,
                "userName": r.get::<_, Option<String>>(15)?,
                "registerId": r.get::<_, Option<String>>(16)?,
                "sessionId": r.get::<_, Option<String>>(17)?,
            }))
        },
    )?;
    let mut stmt = conn.prepare(
        "SELECT si.id, si.product_id, si.name_snapshot, si.quantity, si.unit_price, si.discount_bp,
                si.discount_amount, si.tax_bp, si.tax_amount, si.line_ht, si.line_total, si.unit_cost,
                p.sale_type
         FROM sale_items si LEFT JOIN products p ON p.id=si.product_id
         WHERE si.sale_id=?1",
    )?;
    let items = stmt
        .query_map([sale_id], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "productId": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "quantity": r.get::<_, i64>(3)?,
                "unitPrice": r.get::<_, i64>(4)?,
                "discountBp": r.get::<_, i64>(5)?,
                "discountAmount": r.get::<_, i64>(6)?,
                "taxBp": r.get::<_, i64>(7)?,
                "taxAmount": r.get::<_, i64>(8)?,
                "lineHt": r.get::<_, i64>(9)?,
                "lineTotal": r.get::<_, i64>(10)?,
                "unitCost": r.get::<_, i64>(11)?,
                "saleType": r.get::<_, Option<String>>(12)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    let mut stmt = conn.prepare(
        "SELECT sp.method_id, m.name, sp.amount, sp.currency, sp.amount_main, sp.reference
         FROM sale_payments sp LEFT JOIN payment_modes m ON m.id=sp.method_id
         WHERE sp.sale_id=?1",
    )?;
    let payments = stmt
        .query_map([sale_id], |r| {
            Ok(serde_json::json!({
                "methodId": r.get::<_, Option<String>>(0)?,
                "methodName": r.get::<_, Option<String>>(1)?,
                "amount": r.get::<_, i64>(2)?,
                "currency": r.get::<_, String>(3)?,
                "amountMain": r.get::<_, i64>(4)?,
                "reference": r.get::<_, Option<String>>(5)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    let refunds: Vec<serde_json::Value> = {
        let mut stmt = conn.prepare(
            "SELECT refund_no, refund_type, amount, reason, created_at FROM refunds WHERE sale_id=?1",
        )?;
        let rows: Vec<serde_json::Value> = stmt
            .query_map([sale_id], |r| {
                Ok(serde_json::json!({
                    "refundNo": r.get::<_, String>(0)?,
                    "type": r.get::<_, String>(1)?,
                    "amount": r.get::<_, i64>(2)?,
                    "reason": r.get::<_, Option<String>>(3)?,
                    "createdAt": r.get::<_, String>(4)?,
                }))
            })?
            .filter_map(|x| x.ok())
            .collect();
        rows
    };
    let invoice: Option<String> = conn
        .query_row("SELECT invoice_no FROM invoices WHERE sale_id=?1 AND status='issued'", [sale_id], |r| r.get(0))
        .ok();
    let mut out = sale;
    out["items"] = serde_json::Value::Array(items);
    out["payments"] = serde_json::Value::Array(payments);
    out["refunds"] = serde_json::Value::Array(refunds);
    out["invoiceNo"] = serde_json::json!(invoice);
    Ok(out)
}

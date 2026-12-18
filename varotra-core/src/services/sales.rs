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
    #[serde(default)]
    pub allow_credit: bool,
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
    pub credit_due_date: Option<String>,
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
fn compute_lines(
    tx: &Transaction,
    input: &NewSaleInput,
    tax_inclusive: bool,
) -> CoreResult<Vec<ComputedItem>> {
    let mut out = Vec::new();
    for item in &input.items {
        if item.quantity_milli <= 0 {
            return Err(CoreError::Invalid(
                "quantité : valeur positive attendue".into(),
            ));
        }
        let variant = item.variant_id.as_deref().unwrap_or("");
        let row: ProductPriceRow = tx.query_row(
            "SELECT p.name, p.sale_unit_id, p.cost_price, p.sale_price, p.promo_price, p.promo_starts,
                    p.promo_ends, p.tax_rate_id, p.sale_type, p.track_stock, p.deposit,
                    COALESCE((SELECT rate_bp FROM tax_rates t WHERE t.id=p.tax_rate_id),0)
             FROM products p WHERE p.id=?1 AND p.status='active'",
            [&item.product_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get::<_, i64>(9)? != 0, r.get(10)?, r.get(11)?)),
        )
        .map_err(|_| CoreError::NotFound("produit actif".into()))?;
        let (
            name,
            unit_id,
            _cost,
            sale_price,
            promo_price,
            promo_starts,
            promo_ends,
            _tax_id,
            sale_type,
            track_stock,
            deposit,
            tax_bp,
        ) = row;
        let now = util::now_iso();
        let catalog_price = crate::services::catalog::effective_price(
            sale_price,
            promo_price,
            promo_starts.as_deref(),
            promo_ends.as_deref(),
            &now,
        );
        let unit_price = item.unit_price.unwrap_or(catalog_price);
        if unit_price < 0 {
            return Err(CoreError::Invalid(
                "prix unitaire : valeur positive attendue".into(),
            ));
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
        return Err(CoreError::Invalid(
            "vente : au moins un article requis".into(),
        ));
    }
    Ok(out)
}

/// Crée la vente complète — UNE transaction, cohérence garantie.
/// Ligne tarif/promo/taxe du produit (requête de vente, colonnes ordonnées).
type ProductPriceRow = (
    String,
    Option<String>,
    i64,
    i64,
    Option<i64>,
    Option<String>,
    Option<String>,
    Option<String>,
    String,
    bool,
    i64,
    i64,
);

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
                tx,
                &item.product_id,
                &item.variant_id,
                &input.warehouse_id,
                item.quantity_milli,
                "out",
                "sale",
                None,
                user_id,
                None,
            )?;
            item.cogs = cost;
            cogs_total += cost;
        }
    }

    let subtotal_ht: i64 = items.iter().map(|i| i.line_ht).sum();
    let discount_total: i64 = items.iter().map(|i| i.discount_amount).sum();
    let tax_total: i64 = items.iter().map(|i| i.tax_amount).sum();
    let deposit_total: i64 = items
        .iter()
        .map(|i| money::line_amount(i.quantity_milli, i.deposit))
        .sum();
    let total: i64 = items.iter().map(|i| i.line_total).sum::<i64>() + deposit_total;

    // Paiements : allocation séquentielle, monnaie à rendre pour le dernier paiement cash
    let mut paid_total = 0i64;
    let mut allocated_total = 0i64;
    let mut cash_movements: Vec<(String, i64)> = Vec::new();
    let mut payments_rows: Vec<(String, i64, String, i64, i64, Option<String>)> = Vec::new(); // method, amount, currency, rate, amount_main, ref
    for p in &input.payments {
        if p.amount <= 0 {
            return Err(CoreError::Invalid(
                "paiement : montant positif requis".into(),
            ));
        }
        let amount_main = money::convert_to_main(p.amount, p.exchange_rate_scaled);
        paid_total += amount_main;
        let remaining = total - allocated_total;
        if remaining <= 0 {
            break; // excédent ignoré (monnaie rendue)
        }
        let applied_main = amount_main.min(remaining);
        allocated_total += applied_main;
        payments_rows.push((
            p.method_id.clone(),
            p.amount,
            p.currency.clone(),
            p.exchange_rate_scaled,
            applied_main,
            p.reference.clone(),
        ));
        // caisse physique pour les modes cash
        if let Some(rid) = &input.register_id {
            let is_cash: i64 = tx.query_row(
                "SELECT is_cash_like FROM payment_modes WHERE id=?1",
                [&p.method_id],
                |r| r.get(0),
            )?;
            if is_cash != 0 {
                cash_movements.push((rid.clone(), applied_main));
            }
        }
    }
    let change_due = (paid_total - total).max(0);
    let credit_added = (total - allocated_total).max(0);

    // Crédit client : action explicite, client requis et limite vérifiée.
    let credit_days = if credit_added > 0 {
        if !input.allow_credit {
            return Err(CoreError::PermissionDenied(
                "activez le bouton crédit pour enregistrer un solde client".to_string(),
            ));
        }
        let customer = input.customer_id.as_ref().ok_or_else(|| {
            CoreError::Invalid(
                "montant insuffisant — sélectionnez un client pour une vente à crédit".into(),
            )
        })?;
        let (balance, limit, credit_days): (i64, i64, i64) = tx.query_row(
            "SELECT balance, credit_limit, credit_days FROM customers WHERE id=?1",
            [customer],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        if limit <= 0 {
            return Err(CoreError::PermissionDenied(
                "crédit non autorisé pour ce client (limite : 0)".to_string(),
            ));
        }
        if balance + credit_added > limit {
            return Err(CoreError::PermissionDenied(format!(
                "limite de crédit dépassée : dû {} + {} > limite {}",
                money::format_minor(balance, 0),
                money::format_minor(credit_added, 0),
                money::format_minor(limit, 0)
            )));
        }
        Some(credit_days)
    } else {
        None
    };

    // Enregistrement de la vente
    let now = util::now_iso();
    let credit_due_date = credit_days.map(|days| util::add_days(&util::date_of(&now), days));
    let (sale_no, _) = util::next_sequence(tx, store_id, "sale", "VTE")?;
    let sale_id = util::new_id();
    tx.execute(
        "INSERT INTO sales (id, sale_no, register_id, session_id, warehouse_id, customer_id, user_id, status,
             sale_date, subtotal_ht, discount_total, tax_total, total, total_currency, cost_total,
             exchange_rate_scaled, note, credit_due_date, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,'completed',?8,?9,?10,?11,?12,'MGA',?13,1000000,?14,?15,?16)",
        rusqlite::params![
            sale_id, sale_no, input.register_id, input.register_id.as_deref().and_then(|rid| {
                tx.query_row("SELECT id FROM cash_sessions WHERE register_id=?1 AND status='open'", [rid], |r| r.get::<_, String>(0)).ok()
            }),
            input.warehouse_id, input.customer_id, user_id, util::date_of(&now),
            subtotal_ht, discount_total, tax_total, total, cogs_total, input.note, credit_due_date, now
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
            crate::services::cash::record_cash_movement(
                tx,
                Some(rid),
                "s_p_cash",
                *amount,
                "sale",
                Some(&sale_id),
                Some(&sale_no),
                user_id,
            )?;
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
        let is_cash: i64 = tx.query_row(
            "SELECT is_cash_like FROM payment_modes WHERE id=?1",
            [method],
            |r| r.get(0),
        )?;
        if is_cash != 0 {
            cash_paid += applied_main;
        } else {
            bank_paid += applied_main;
        }
    }
    if cash_paid > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "571".into(),
            debit: cash_paid,
            credit: 0,
            label: "Encaissement caisse".into(),
        });
    }
    if bank_paid > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "521".into(),
            debit: bank_paid,
            credit: 0,
            label: "Encaissement banque".into(),
        });
    }
    if credit_added > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "411".into(),
            debit: credit_added,
            credit: 0,
            label: "Vente à crédit".into(),
        });
    }
    if subtotal_ht > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "701".into(),
            debit: 0,
            credit: subtotal_ht,
            label: "Ventes de marchandises".into(),
        });
    }
    if tax_total > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "4431".into(),
            debit: 0,
            credit: tax_total,
            label: "TVA facturée".into(),
        });
    }
    if deposit_total > 0 {
        lines.push(crate::models::EntryLine {
            account_code: "471".into(),
            debit: 0,
            credit: deposit_total,
            label: "Consignes".into(),
        });
    }
    if !lines.is_empty() {
        crate::services::accounting::post_entry(
            tx,
            store_id,
            "s_j_vte",
            &util::date_of(&now),
            Some(sale_no.clone()),
            Some("Vente comptoir".to_string()),
            "sale",
            Some(&sale_id),
            lines,
            user_id,
        )?;
    }

    crate::services::sync::enqueue_sale(
        tx,
        &sale_id,
        &sale_no,
        &now,
        subtotal_ht,
        discount_total,
        tax_total,
        total,
        cogs_total,
        input.register_id.as_deref(),
        user_id,
    )?;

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
        credit_due_date,
        cost_total: cogs_total,
    })
}

impl ComputedItem {}

// ---------------------------------------------------------------------------
// Paniers en attente (persistés)
// ---------------------------------------------------------------------------

pub fn hold_basket(
    conn: &Connection,
    name: &str,
    register_id: &str,
    user_id: &str,
    payload: &serde_json::Value,
) -> CoreResult<String> {
    let id = util::new_id();
    conn.execute(
        "INSERT INTO held_baskets (id, name, register_id, user_id, payload, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        rusqlite::params![id, name, register_id, user_id, payload.to_string(), util::now_iso()],
    )?;
    Ok(id)
}

pub fn list_held_baskets(
    conn: &Connection,
    register_id: &str,
) -> CoreResult<Vec<serde_json::Value>> {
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

pub fn refund_sale(
    conn: &mut Connection,
    store_id: &str,
    input: &RefundInput,
    user_id: &str,
) -> CoreResult<RefundResult> {
    if !["return", "cancellation"].contains(&input.refund_type.as_str()) {
        return Err(CoreError::Invalid(
            "type de retour : return | cancellation".into(),
        ));
    }
    if input.items.is_empty() {
        return Err(CoreError::Invalid(
            "retour : au moins un article requis".into(),
        ));
    }
    let tx = conn.transaction()?;
    let (sale_no, sale_status, warehouse_id, customer_id): (
        String,
        String,
        String,
        Option<String>,
    ) = tx.query_row(
        "SELECT sale_no, status, warehouse_id, customer_id FROM sales WHERE id=?1",
        [&input.sale_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    if sale_status != "completed" && sale_status != "partially_refunded" {
        return Err(CoreError::Conflict(format!(
            "vente {} non remboursable (statut {})",
            sale_no, sale_status
        )));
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
            return Err(CoreError::Invalid(
                "article ne faisant pas partie de la vente".into(),
            ));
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
                &tx,
                &product_id,
                &variant_id,
                &warehouse_id,
                ri.quantity_milli,
                unit_cost.max(1),
                "refund",
                Some(&refund_id),
                user_id,
                None,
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
    let new_status = if fully >= total_qty {
        "refunded"
    } else {
        "partially_refunded"
    };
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
        &tx,
        store_id,
        "s_j_vte",
        &date,
        Some(refund_no.clone()),
        Some(format!(
            "{} : {}",
            if input.refund_type == "cancellation" {
                "Annulation"
            } else {
                "Retour"
            },
            sale_no
        )),
        "refund",
        Some(&refund_id),
        vec![
            crate::models::EntryLine {
                account_code: "701".into(),
                debit: refund_ht,
                credit: 0,
                label: "Retour marchandise".into(),
            },
            crate::models::EntryLine {
                account_code: "4431".into(),
                debit: refund_tax,
                credit: 0,
                label: "TVA sur retour".into(),
            },
            crate::models::EntryLine {
                account_code: "571".into(),
                debit: 0,
                credit: refund_total,
                label: "Remboursement".into(),
            },
        ],
        user_id,
    )?;
    // mouvement de caisse négatif
    crate::services::cash::record_cash_movement(
        &tx,
        None,
        "s_p_cash",
        -refund_total,
        "refund",
        Some(&refund_id),
        Some(&refund_no),
        user_id,
    )?;
    crate::services::sync::enqueue_refund(
        &tx,
        &refund_id,
        &refund_no,
        &input.sale_id,
        refund_total,
        &input.refund_type,
        &now,
        user_id,
    )?;
    tx.commit()?;
    let _ = any_restocked;
    Ok(RefundResult {
        refund_id,
        refund_no,
        amount: refund_total,
        restocked: input.restock,
    })
}

// ---------------------------------------------------------------------------
// Historique des ventes
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleRow {
    pub id: String,
    pub sale_no: String,
    pub invoice_no: Option<String>,
    pub sale_date: String,
    pub created_at: String,
    pub total: i64,
    pub cost_total: i64,
    pub status: String,
    pub customer_name: Option<String>,
    pub user_name: Option<String>,
    pub items_count: i64,
    pub payment_summary: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesSummary {
    pub sales_total: i64,
    pub ticket_count: i64,
    pub items_sold_milli: i64,
    pub refund_count: i64,
    pub refund_total: i64,
    pub previous_total: i64,
    pub payment_breakdown: Vec<(String, i64)>,
    pub series: Vec<(String, i64)>,
    pub series_type: String,
}

pub fn sales_summary(conn: &Connection, from: &str, to: &str) -> CoreResult<SalesSummary> {
    let (ticket_count, sales_total): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(total),0) FROM sales
         WHERE sale_date>=?1 AND sale_date<=?2
           AND status IN ('completed','partially_refunded','refunded')",
        rusqlite::params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let items_sold_milli = conn.query_row(
        "SELECT COALESCE(SUM(si.quantity),0) FROM sale_items si
         JOIN sales s ON s.id=si.sale_id
         WHERE s.sale_date>=?1 AND s.sale_date<=?2
           AND s.status IN ('completed','partially_refunded','refunded')",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let (refund_count, refund_total): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(amount),0) FROM refunds
         WHERE SUBSTR(created_at,1,10)>=?1 AND SUBSTR(created_at,1,10)<=?2",
        rusqlite::params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let span_days: i64 = conn.query_row(
        "SELECT MAX(1, CAST(julianday(?2)-julianday(?1) AS INTEGER)+1)",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let previous_to = util::add_days(from, -1);
    let previous_from = util::add_days(&previous_to, -(span_days - 1));
    let previous_total = conn.query_row(
        "SELECT COALESCE(SUM(total),0) FROM sales
         WHERE sale_date>=?1 AND sale_date<=?2
           AND status IN ('completed','partially_refunded','refunded')",
        rusqlite::params![previous_from, previous_to],
        |r| r.get(0),
    )?;

    let mut payment_stmt = conn.prepare(
        "SELECT COALESCE(m.name,'—'), COALESCE(SUM(sp.amount_main),0)
         FROM sale_payments sp
         JOIN sales s ON s.id=sp.sale_id
         LEFT JOIN payment_modes m ON m.id=sp.method_id
         WHERE s.sale_date>=?1 AND s.sale_date<=?2
           AND s.status IN ('completed','partially_refunded','refunded')
         GROUP BY m.name ORDER BY 2 DESC",
    )?;
    let payment_breakdown = payment_stmt
        .query_map(rusqlite::params![from, to], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    let (series_type, series_sql) = if from == to {
        (
            "hour",
            "SELECT SUBSTR(created_at,12,2), COALESCE(SUM(total),0) FROM sales
             WHERE sale_date>=?1 AND sale_date<=?2
               AND status IN ('completed','partially_refunded','refunded')
             GROUP BY SUBSTR(created_at,12,2) ORDER BY 1",
        )
    } else {
        (
            "day",
            "SELECT sale_date, COALESCE(SUM(total),0) FROM sales
             WHERE sale_date>=?1 AND sale_date<=?2
               AND status IN ('completed','partially_refunded','refunded')
             GROUP BY sale_date ORDER BY sale_date",
        )
    };
    let mut series_stmt = conn.prepare(series_sql)?;
    let series = series_stmt
        .query_map(rusqlite::params![from, to], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(SalesSummary {
        sales_total,
        ticket_count,
        items_sold_milli,
        refund_count,
        refund_total,
        previous_total,
        payment_breakdown,
        series,
        series_type: series_type.into(),
    })
}

#[allow(clippy::too_many_arguments)] // filtres combinés (dates, statut, caissier, recherche)
pub fn list_sales(
    conn: &Connection,
    from: &str,
    to: &str,
    status: Option<&str>,
    user_id: Option<&str>,
    query: &str,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<SaleRow>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let mut where_sql = String::from("s.sale_date>=?1 AND s.sale_date<=?2 AND (LOWER(s.sale_no) LIKE ?3 OR LOWER(COALESCE(c.name,'')) LIKE ?3)");
    if let Some(st) = status {
        if st != "all" {
            where_sql.push_str(&format!(" AND s.status='{}'", st));
        }
    }
    if user_id.is_some() {
        where_sql.push_str(" AND s.user_id=?4");
    }
    let count_sql = format!(
        "SELECT COUNT(*) FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE {}",
        where_sql
    );
    let total: i64 = if let Some(user_id) = user_id {
        conn.query_row(
            &count_sql,
            rusqlite::params![from, to, like, user_id],
            |r| r.get(0),
        )?
    } else {
        conn.query_row(&count_sql, rusqlite::params![from, to, like], |r| r.get(0))?
    };
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT s.id, s.sale_no,
                (SELECT invoice_no FROM invoices i WHERE i.sale_id=s.id AND i.status='issued' LIMIT 1),
                s.sale_date, s.created_at, s.total, s.cost_total, s.status, c.name, u.full_name,
                (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id=s.id),
                COALESCE((SELECT GROUP_CONCAT(m.name, ', ') FROM sale_payments sp
                          LEFT JOIN payment_modes m ON m.id=sp.method_id WHERE sp.sale_id=s.id),'')
         FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
         LEFT JOIN users u ON u.id=s.user_id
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
            invoice_no: r.get(2)?,
            sale_date: r.get(3)?,
            created_at: r.get(4)?,
            total: r.get(5)?,
            cost_total: r.get(6)?,
            status: r.get(7)?,
            customer_name: r.get(8)?,
            user_name: r.get(9)?,
            items_count: r.get(10)?,
            payment_summary: r.get(11)?,
        })
    };
    let items = if let Some(uid) = user_id {
        stmt.query_map(
            rusqlite::params![from, to, like, uid, page_size, offset],
            map,
        )?
        .filter_map(|x| x.ok())
        .collect()
    } else {
        stmt.query_map(rusqlite::params![from, to, like, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect()
    };
    Ok(crate::models::Page::new(items, total, page, page_size))
}

pub fn get_sale(conn: &Connection, sale_id: &str) -> CoreResult<serde_json::Value> {
    let sale = conn.query_row(
        "SELECT s.id, s.sale_no, s.sale_date, s.created_at, s.subtotal_ht, s.discount_total, s.tax_total,
                s.total, s.status, s.cost_total, s.note, s.warehouse_id, s.customer_id, c.name,
                s.user_id, u.full_name, s.register_id, s.session_id, s.credit_due_date,
                MAX(0, s.total
                    - COALESCE((SELECT SUM(sp.amount_main) FROM sale_payments sp WHERE sp.sale_id=s.id),0)
                    - COALESCE((SELECT SUM(r.amount) FROM refunds r WHERE r.sale_id=s.id),0))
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
                "creditDueDate": r.get::<_, Option<String>>(18)?,
                "creditAmount": r.get::<_, i64>(19)?,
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
        .query_row(
            "SELECT invoice_no FROM invoices WHERE sale_id=?1 AND status='issued'",
            [sale_id],
            |r| r.get(0),
        )
        .ok();
    let mut out = sale;
    out["items"] = serde_json::Value::Array(items);
    out["payments"] = serde_json::Value::Array(payments);
    out["refunds"] = serde_json::Value::Array(refunds);
    out["invoiceNo"] = serde_json::json!(invoice);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;
    use rusqlite::Connection;

    #[test]
    fn list_sales_returns_frontend_detail_fields_without_user_filter() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES ('wh-1','Principal')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sales (id, sale_no, warehouse_id, user_id, status, sale_date, total, cost_total, created_at)
             VALUES ('sale-1','VTE-1','wh-1','user-1','completed','2026-03-10',1200,700,'2026-03-10T10:42:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO invoices (id, invoice_no, sale_id, issued_at, total, created_at)
             VALUES ('invoice-1','FAC-1','sale-1','2026-03-10T10:42:00Z',1200,'2026-03-10T10:42:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO payment_modes (id, code, name) VALUES ('cash','CASH','Espèces')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sale_payments (id, sale_id, method_id, amount, amount_main, paid_at)
             VALUES ('payment-1','sale-1','cash',1200,1200,'2026-03-10T10:42:00Z')",
            [],
        )
        .unwrap();

        let page = list_sales(&conn, "2026-01-01", "2026-12-31", None, None, "", 1, 25).unwrap();

        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].invoice_no.as_deref(), Some("FAC-1"));
        assert_eq!(page.items[0].created_at, "2026-03-10T10:42:00Z");
        assert_eq!(page.items[0].cost_total, 700);
        assert_eq!(page.items[0].payment_summary, "Espèces");
        assert_eq!(page.items[0].user_name, None);
    }

    #[test]
    fn sales_summary_uses_ticket_refund_payment_and_hour_data_for_the_period() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sales (id TEXT, sale_date TEXT, created_at TEXT, status TEXT, total INTEGER);
             CREATE TABLE sale_items (sale_id TEXT, quantity INTEGER);
             CREATE TABLE refunds (created_at TEXT, amount INTEGER);
             CREATE TABLE sale_payments (sale_id TEXT, method_id TEXT, amount_main INTEGER);
             CREATE TABLE payment_modes (id TEXT, name TEXT);
             INSERT INTO sales VALUES
               ('previous','2026-03-09','2026-03-09T15:00:00Z','completed',500),
               ('sale-1','2026-03-10','2026-03-10T09:00:00Z','completed',1000),
               ('sale-2','2026-03-10','2026-03-10T10:00:00Z','partially_refunded',2000),
               ('cancelled','2026-03-10','2026-03-10T11:00:00Z','cancelled',9000);
             INSERT INTO sale_items VALUES ('sale-1',3000),('sale-2',1000);
             INSERT INTO refunds VALUES ('2026-03-10T12:00:00Z',250);
             INSERT INTO payment_modes VALUES ('cash','Espèces'),('card','Carte');
             INSERT INTO sale_payments VALUES ('sale-1','cash',1000),('sale-2','card',2000);",
        )
        .unwrap();

        let summary = sales_summary(&conn, "2026-03-10", "2026-03-10").unwrap();

        assert_eq!(summary.sales_total, 3000);
        assert_eq!(summary.ticket_count, 2);
        assert_eq!(summary.items_sold_milli, 4000);
        assert_eq!(summary.refund_count, 1);
        assert_eq!(summary.refund_total, 250);
        assert_eq!(summary.previous_total, 500);
        assert_eq!(summary.series_type, "hour");
        assert_eq!(
            summary.payment_breakdown,
            vec![("Carte".into(), 2000), ("Espèces".into(), 1000)]
        );
        assert_eq!(
            summary.series,
            vec![("09".into(), 1000), ("10".into(), 2000)]
        );
    }
}

//! Gestion intelligente du stock : niveaux, mouvements, valorisation FIFO/FEFO/CUMP,
//! lots et péremptions, ajustements, transferts, inventaire physique, pertes,
//! alertes automatiques et prévision de réapprovisionnement.

use crate::errors::{CoreError, CoreResult};
use crate::money;
use crate::util;
use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockLevelRow {
    pub product_id: String,
    pub variant_id: String,
    pub product_name: String,
    pub sku: Option<String>,
    pub unit_code: Option<String>,
    pub warehouse_id: String,
    pub quantity: i64,
    pub cump_cost: i64,
    pub min_stock: i64,
    pub max_stock: i64,
    pub cost_price: i64,
    pub sale_price: i64,
    pub valuation_method: String,
    pub stock_value: i64,
}

/// Valorisation : FIFO → lots disponibles ; CUMP → coût moyen courant.
fn stock_value_of(qty: i64, cump: i64) -> i64 {
    money::line_amount(qty.max(0), cump)
}

/// Entrée de stock : met à jour le niveau, le CUMP et crée le lot éventuel.
/// À appeler DANS la transaction de l'opération métier (achat, ajustement, retour...).
#[allow(clippy::too_many_arguments)]
pub fn add_stock(
    tx: &Transaction,
    product_id: &str,
    variant_id: &str,
    warehouse_id: &str,
    qty_milli: i64,
    unit_cost: i64,
    ref_type: &str,
    ref_id: Option<&str>,
    user_id: &str,
    lot: Option<LotInput>,
) -> CoreResult<()> {
    if qty_milli <= 0 {
        return Err(CoreError::Invalid("quantité entrante : valeur positive attendue".into()));
    }
    let now = util::now_iso();
    // niveau courant
    let existing: Option<(String, i64, i64)> = tx
        .query_row(
            "SELECT id, quantity, cump_cost FROM stock_levels WHERE product_id=?1 AND variant_id=?2 AND warehouse_id=?3",
            rusqlite::params![product_id, variant_id, warehouse_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    let (level_id, new_qty, _new_cump) = match existing {
        Some((id, qty, cump)) => {
            let total_qty = qty + qty_milli;
            let c = if total_qty > 0 {
                money::div_round_half_up(qty * cump + qty_milli * unit_cost, total_qty)
            } else {
                unit_cost
            };
            tx.execute("UPDATE stock_levels SET quantity=?1, cump_cost=?2 WHERE id=?3", rusqlite::params![qty + qty_milli, c, id])?;
            (id, qty + qty_milli, c)
        }
        None => {
            let id = util::new_id();
            tx.execute(
                "INSERT INTO stock_levels (id, product_id, variant_id, warehouse_id, quantity, cump_cost) VALUES (?1,?2,?3,?4,?5,?6)",
                rusqlite::params![id, product_id, variant_id, warehouse_id, qty_milli, unit_cost],
            )?;
            (id, qty_milli, unit_cost)
        }
    };

    // lot périssable
    let mut lot_id: Option<String> = None;
    if let Some(l) = &lot {
        let lid = util::new_id();
        tx.execute(
            "INSERT INTO stock_lots (id, product_id, warehouse_id, lot_code, quantity, unit_cost,
                 manufactured_at, expires_at, received_at, status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'available')",
            rusqlite::params![lid, product_id, warehouse_id, l.lot_code, qty_milli, unit_cost, l.manufactured_at, l.expires_at, now],
        )?;
        lot_id = Some(lid);
    }

    tx.execute(
        "INSERT INTO stock_movements (id, product_id, variant_id, warehouse_id, lot_id, movement_type, quantity,
             unit_cost, total_cost, ref_type, ref_id, balance_after, user_id, occurred_at, created_at)
         VALUES (?1,?2,?3,?4,?5,'in',?6,?7,?8,?9,?10,?11,?12,?13,?13)",
        rusqlite::params![
            util::new_id(), product_id, variant_id, warehouse_id, lot_id, qty_milli,
            unit_cost, money::line_amount(qty_milli, unit_cost), ref_type, ref_id, new_qty, user_id, now
        ],
    )?;
    let _ = level_id;
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotInput {
    pub lot_code: String,
    pub manufactured_at: Option<String>,
    pub expires_at: Option<String>,
}

/// Sortie de stock valorisée (FIFO/FEFO sur lots, sinon CUMP).
/// Retourne le coût total consommé (COGS). À appeler DANS une transaction.
#[allow(clippy::too_many_arguments)]
pub fn consume_stock(
    tx: &Transaction,
    product_id: &str,
    variant_id: &str,
    warehouse_id: &str,
    qty_milli: i64,
    movement_type: &str,
    ref_type: &str,
    ref_id: Option<&str>,
    user_id: &str,
    preferred_lot: Option<&str>,
) -> CoreResult<i64> {
    if qty_milli <= 0 {
        return Err(CoreError::Invalid("quantité sortante : valeur positive attendue".into()));
    }
    let level: (i64, i64, String, bool) = tx
        .query_row(
            "SELECT sl.quantity, sl.cump_cost, p.valuation_method, p.track_stock
             FROM stock_levels sl JOIN products p ON p.id=sl.product_id
             WHERE sl.product_id=?1 AND sl.variant_id=?2 AND sl.warehouse_id=?3",
            rusqlite::params![product_id, variant_id, warehouse_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0)),
        )
        .map_err(|_| CoreError::NotFound("niveau de stock".into()))?;
    let (qty, cump, method, track_stock) = level;
    if track_stock && qty < qty_milli {
        let name: String = tx.query_row("SELECT name FROM products WHERE id=?1", [product_id], |r| r.get(0))?;
        return Err(CoreError::InsufficientStock(name, money::qty_milli_to_string(qty)));
    }

    let mut remaining = qty_milli;
    let mut total_cost = 0i64;
    let mut lot_movements: Vec<(Option<String>, i64, i64)> = Vec::new(); // (lot_id, qty, cost)

    // FEFO/FIFO sur les lots disponibles
    if method == "fifo" {
        let mut stmt = tx.prepare(
            "SELECT id, quantity, unit_cost FROM stock_lots
             WHERE product_id=?1 AND warehouse_id=?2 AND quantity>0 AND status='available'
             ORDER BY (expires_at IS NULL), expires_at, received_at, id",
        )?;
        let lots = stmt
            .query_map(rusqlite::params![product_id, warehouse_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
            })?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>();
        drop(stmt);
        for (lot_id, lot_qty, lot_cost) in lots {
            if remaining <= 0 {
                break;
            }
            let take = lot_qty.min(remaining);
            let new_lot_qty = lot_qty - take;
            let status = if new_lot_qty == 0 { "depleted" } else { "available" };
            tx.execute(
                "UPDATE stock_lots SET quantity=?1, status=?2 WHERE id=?3",
                rusqlite::params![new_lot_qty, status, lot_id],
            )?;
            total_cost += money::line_amount(take, lot_cost);
            lot_movements.push((Some(lot_id), take, lot_cost));
            remaining -= take;
        }
    }

    // reliquat consommé au coût moyen (produits sans lots ou FIFO épuisé)
    if remaining > 0 {
        total_cost += money::line_amount(remaining, cump);
        lot_movements.push((None, remaining, cump));
        let _ = remaining;
        remaining = 0;
    }

    let new_qty = qty - qty_milli;
    tx.execute(
        "UPDATE stock_levels SET quantity=?1 WHERE product_id=?2 AND variant_id=?3 AND warehouse_id=?4",
        rusqlite::params![new_qty, product_id, variant_id, warehouse_id],
    )?;

    for (lot_id, take, cost) in &lot_movements {
        tx.execute(
            "INSERT INTO stock_movements (id, product_id, variant_id, warehouse_id, lot_id, movement_type, quantity,
                 unit_cost, total_cost, ref_type, ref_id, balance_after, user_id, occurred_at, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?14)",
            rusqlite::params![
                util::new_id(), product_id, variant_id, warehouse_id, lot_id, movement_type,
                -take, cost, money::line_amount(*take, *cost), ref_type, ref_id,
                new_qty + take, user_id, util::now_iso()
            ],
        )?;
    }
    let _ = preferred_lot;
    Ok(total_cost)
}

/// Ajustement manuel (±) avec raison traçable. Coût au CUMP courant.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustInput {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub warehouse_id: String,
    pub new_quantity_milli: i64,
    pub reason: String,
}

pub fn adjust(tx: &Transaction, input: &AdjustInput, user_id: &str) -> CoreResult<i64> {
    let variant = input.variant_id.as_deref().unwrap_or("");
    let current: (i64, i64) = tx
        .query_row(
            "SELECT quantity, cump_cost FROM stock_levels WHERE product_id=?1 AND variant_id=?2 AND warehouse_id=?3",
            rusqlite::params![input.product_id, variant, input.warehouse_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| CoreError::NotFound("niveau de stock (créer d'abord un stock initial)".into()))?;
    let (qty, cump) = current;
    let delta = input.new_quantity_milli - qty;
    if delta == 0 {
        return Ok(0);
    }
    let now = util::now_iso();
    if delta < 0 {
        // sortie au CUMP
        let cost = money::line_amount(-delta, cump);
        tx.execute(
            "UPDATE stock_levels SET quantity=?1 WHERE product_id=?2 AND variant_id=?3 AND warehouse_id=?4",
            rusqlite::params![input.new_quantity_milli, input.product_id, variant, input.warehouse_id],
        )?;
        tx.execute(
            "INSERT INTO stock_movements (id, product_id, variant_id, warehouse_id, movement_type, quantity,
                 unit_cost, total_cost, reason, ref_type, balance_after, user_id, occurred_at, created_at)
             VALUES (?1,?2,?3,?4,'adjust',?5,?6,?7,?8,'adjustment',?9,?10,?11,?11)",
            rusqlite::params![
                util::new_id(), input.product_id, variant, input.warehouse_id, delta, cump, cost,
                input.reason, input.new_quantity_milli, user_id, now
            ],
        )?;
        Ok(cost)
    } else {
        add_stock(tx, &input.product_id, variant, &input.warehouse_id, delta, cump.max(1), "adjustment", None, user_id, None)?;
        Ok(0)
    }
}

/// Transfert entre emplacements (sortie au coût, entrée au même coût).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferInput {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub from_warehouse_id: String,
    pub to_warehouse_id: String,
    pub quantity_milli: i64,
    pub reason: Option<String>,
}

pub fn transfer(tx: &Transaction, input: &TransferInput, user_id: &str) -> CoreResult<()> {
    if input.from_warehouse_id == input.to_warehouse_id {
        return Err(CoreError::Invalid("les emplacements source et destination doivent différer".into()));
    }
    let variant = input.variant_id.as_deref().unwrap_or("");
    let cost: i64 = tx.query_row(
        "SELECT cump_cost FROM stock_levels WHERE product_id=?1 AND variant_id=?2 AND warehouse_id=?3",
        rusqlite::params![input.product_id, variant, input.from_warehouse_id],
        |r| r.get(0),
    )?;
    consume_stock(tx, &input.product_id, variant, &input.from_warehouse_id, input.quantity_milli, "transfer_out", "transfer", None, user_id, None)?;
    add_stock(tx, &input.product_id, variant, &input.to_warehouse_id, input.quantity_milli, cost, "transfer", None, user_id, None)?;
    let _ = input.reason;
    Ok(())
}

// ---------------------------------------------------------------------------
// Pertes (casse, vol, péremption) — mouvement + registre + écriture comptable
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LossInput {
    pub loss_type: String,
    pub product_id: String,
    pub variant_id: Option<String>,
    pub warehouse_id: String,
    pub lot_id: Option<String>,
    pub quantity_milli: i64,
    pub reason: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LossResult {
    pub loss_id: String,
    pub loss_no: String,
    pub total_cost: i64,
    pub entry_id: String,
}

pub fn register_loss(conn: &mut Connection, store_id: &str, input: &LossInput, user_id: &str) -> CoreResult<LossResult> {
    if !["damage", "expiry", "theft", "inventory", "other"].contains(&input.loss_type.as_str()) {
        return Err(CoreError::Invalid("type de perte invalide".into()));
    }
    let variant = input.variant_id.as_deref().unwrap_or("");
    let (store_id_owned, user_id_owned) = (store_id.to_string(), user_id.to_string());
    let tx = conn.transaction()?;
    let total_cost = consume_stock(
        &tx, &input.product_id, variant, &input.warehouse_id, input.quantity_milli,
        if input.loss_type == "expiry" { "expiry" } else { "loss" }, "loss", None, &user_id_owned, input.lot_id.as_deref(),
    )?;
    let now = util::now_iso();
    let (loss_id, loss_no) = {
        let (no, _) = crate::util::next_sequence(&tx, &store_id_owned, "loss", "PERT")?;
        (util::new_id(), no)
    };
    tx.execute(
        "INSERT INTO losses (id, loss_no, loss_type, product_id, variant_id, warehouse_id, lot_id, quantity,
             unit_cost, total_cost, amount, loss_date, reason, user_id, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11,?12,?13,?11)",
        rusqlite::params![
            loss_id, loss_no, input.loss_type, input.product_id, variant, input.warehouse_id,
            input.lot_id, input.quantity_milli,
            money::div_round_half_up(total_cost, money::line_amount(input.quantity_milli, 1).max(1)),
            total_cost, util::date_of(&now), input.reason, user_id_owned
        ],
    )?;
    // écriture comptable : D 6581 Pertes sur stocks / C 601 Achats
    let entry_id = super::accounting::post_entry(
        &tx, &store_id_owned, "s_j_div", &util::date_of(&now),
        Some(loss_no.clone()), Some(format!("Perte de stock : {}", input.reason)), "loss", Some(&loss_id),
        vec![crate::models::EntryLine { account_code: "6581".into(), debit: total_cost, credit: 0, label: "Perte sur stock".into() },
             crate::models::EntryLine { account_code: "601".into(), debit: 0, credit: total_cost, label: "Annulation coût".into() }],
        &user_id_owned,
    )?;
    tx.execute("UPDATE losses SET entry_id=?1 WHERE id=?2", rusqlite::params![entry_id, loss_id])?;
    tx.commit()?;
    Ok(LossResult { loss_id, loss_no, total_cost, entry_id })
}

// ---------------------------------------------------------------------------
// Inventaire physique
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountItem {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub counted_milli: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CountResult {
    pub adjusted: i64,
    pub loss_total: i64,
    pub gain_total: i64,
    pub details: Vec<serde_json::Value>,
    pub entry_id: Option<String>,
}

/// Inventaire physique : compare le compté au théorique, ajuste chaque produit,
/// agrège les écarts négatifs en perte comptabilisée.
pub fn inventory_count(conn: &mut Connection, store_id: &str, warehouse_id: &str, items: &[CountItem], user_id: &str) -> CoreResult<CountResult> {
    let mut adjusted = 0i64;
    let mut loss_total = 0i64;
    let mut gain_total = 0i64;
    let mut details = Vec::new();
    let mut entry_id: Option<String> = None;
    {
        let tx = conn.transaction()?;
        let now = util::now_iso();
        for item in items {
            let variant = item.variant_id.as_deref().unwrap_or("");
            let current: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT quantity, cump_cost FROM stock_levels WHERE product_id=?1 AND variant_id=?2 AND warehouse_id=?3",
                    rusqlite::params![item.product_id, variant, warehouse_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let (qty, cump) = current.unwrap_or((0, 0));
            let delta = item.counted_milli - qty;
            if delta == 0 {
                continue;
            }
            adjusted += 1;
            let cost_delta = money::line_amount(delta.abs(), cump);
            if delta < 0 {
                loss_total += cost_delta;
            } else {
                gain_total += cost_delta;
            }
            let name: String = tx.query_row("SELECT name FROM products WHERE id=?1", [&item.product_id], |r| r.get(0))?;
            details.push(serde_json::json!({
                "productId": item.product_id, "name": name,
                "theoretical": qty, "counted": item.counted_milli, "delta": delta,
                "valueDelta": if delta < 0 { -cost_delta } else { cost_delta }
            }));
            if delta < 0 {
                consume_stock(&tx, &item.product_id, variant, warehouse_id, -delta, "inventory", "inventory", None, user_id, None)?;
            } else {
                add_stock(&tx, &item.product_id, variant, warehouse_id, delta, cump.max(1), "inventory", None, user_id, None)?;
            }
        }
        if loss_total > 0 {
            let (loss_no, _) = crate::util::next_sequence(&tx, store_id, "loss", "INV")?;
            let eid = super::accounting::post_entry(
                &tx, store_id, "s_j_div", &util::date_of(&now), Some(loss_no),
                Some("Écart négatif d'inventaire physique".to_string()), "loss", None,
                vec![
                    crate::models::EntryLine { account_code: "6581".into(), debit: loss_total, credit: 0, label: "Écart d'inventaire".into() },
                    crate::models::EntryLine { account_code: "601".into(), debit: 0, credit: loss_total, label: "Annulation coût".into() },
                ],
                user_id,
            )?;
            entry_id = Some(eid);
        }
        tx.commit()?;
    }
    Ok(CountResult { adjusted, loss_total, gain_total, details, entry_id })
}

// ---------------------------------------------------------------------------
// Listes, alertes et suggestions
// ---------------------------------------------------------------------------

pub fn stock_levels(conn: &Connection, warehouse_id: Option<&str>, query: &str, filter: &str, page: i64, page_size: i64) -> CoreResult<crate::models::Page<StockLevelRow>> {
    let like = format!("%{}%", query.to_lowercase().trim());
    let mut sql_where = String::from("(LOWER(p.name) LIKE ?1 OR LOWER(COALESCE(p.sku,'')) LIKE ?1)");
    match filter {
        "low" => sql_where.push_str(" AND sl.quantity>0 AND sl.quantity<=p.min_stock"),
        "zero" | "out" => sql_where.push_str(" AND sl.quantity<=0"),
        "overstock" | "over" => sql_where.push_str(" AND p.max_stock>0 AND sl.quantity>p.max_stock"),
        _ => {}
    }
    let mut params: Vec<Box<dyn rusqlite::types::ToSql>> = vec![Box::new(like)];
    if let Some(w) = warehouse_id {
        params.push(Box::new(w.to_string()));
        sql_where.push_str(&format!(" AND sl.warehouse_id=?{}", params.len()));
    }
    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM stock_levels sl JOIN products p ON p.id=sl.product_id WHERE {}", sql_where),
        rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())),
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(&format!(
        "SELECT sl.product_id, sl.variant_id, p.name, p.sku, u.code, sl.warehouse_id, sl.quantity, sl.cump_cost,
                p.min_stock, p.max_stock, p.cost_price, p.sale_price, p.valuation_method
         FROM stock_levels sl
         JOIN products p ON p.id=sl.product_id
         LEFT JOIN units u ON u.id=p.sale_unit_id
         WHERE {}
         ORDER BY p.name LIMIT ?{} OFFSET ?{}",
        sql_where,
        params.len() + 1,
        params.len() + 2
    ))?;
    let page_size = page_size.max(1);
    params.push(Box::new(page_size));
    params.push(Box::new((page.max(1) - 1) * page_size));
    let items = stmt
        .query_map(rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())), |r| {
            Ok(StockLevelRow {
                product_id: r.get(0)?,
                variant_id: r.get(1)?,
                product_name: r.get(2)?,
                sku: r.get(3)?,
                unit_code: r.get(4)?,
                warehouse_id: r.get(5)?,
                quantity: r.get(6)?,
                cump_cost: r.get(7)?,
                min_stock: r.get(8)?,
                max_stock: r.get(9)?,
                cost_price: r.get(10)?,
                sale_price: r.get(11)?,
                valuation_method: r.get(12)?,
                stock_value: 0,
            })
        })?
        .filter_map(|x| x.ok())
        .map(|mut row| {
            row.stock_value = stock_value_of(row.quantity, row.cump_cost);
            row
        })
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    pub kind: String, // out_of_stock | low | overstock | near_expiry | expired | no_movement
    pub severity: String, // info | warning | danger
    pub product_id: String,
    pub product_name: String,
    pub message: String,
}

pub fn alerts(conn: &Connection, warehouse_id: &str, expiry_days: i64) -> CoreResult<Vec<Alert>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name, sl.quantity, p.min_stock, p.max_stock FROM stock_levels sl
         JOIN products p ON p.id=sl.product_id AND p.status='active' AND p.track_stock=1
         WHERE sl.warehouse_id=?1",
    )?;
    let rows = stmt
        .query_map([warehouse_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?))
        })?
        .filter_map(|x| x.ok());
    for (pid, name, qty, min, max) in rows {
        if qty <= 0 {
            out.push(Alert { kind: "out_of_stock".into(), severity: "danger".into(), product_id: pid.clone(), product_name: name.clone(), message: format!("{} : rupture de stock", name) });
        } else if min > 0 && qty <= min {
            out.push(Alert { kind: "low".into(), severity: "warning".into(), product_id: pid.clone(), product_name: name.clone(), message: format!("{} : stock faible ({} restant)", name, money::qty_milli_to_string(qty)) });
        }
        if max > 0 && qty > max {
            out.push(Alert { kind: "overstock".into(), severity: "info".into(), product_id: pid.clone(), product_name: name.clone(), message: format!("{} : surstock", name) });
        }
    }
    // péremptions
    let today = util::today();
    let limit = util::add_days(&today, expiry_days);
    let mut stmt = conn.prepare(
        "SELECT l.product_id, p.name, l.lot_code, l.expires_at, l.quantity FROM stock_lots l
         JOIN products p ON p.id=l.product_id
         WHERE l.warehouse_id=?1 AND l.status='available' AND l.quantity>0 AND l.expires_at IS NOT NULL AND l.expires_at<=?2",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![warehouse_id, limit], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?))
        })?
        .filter_map(|x| x.ok());
    for (pid, name, lot_code, exp, qty) in rows {
        let expired = exp.as_str() < today.as_str();
        let expiry_label = if expired { "PÉRIMÉ".to_string() } else { format!("expire le {}", exp) };
        out.push(Alert {
            kind: if expired { "expired".into() } else { "near_expiry".into() },
            severity: if expired { "danger".into() } else { "warning".into() },
            product_id: pid,
            product_name: name.clone(),
            message: format!("{} : lot {} {} ({} restant)", name, lot_code, expiry_label, money::qty_milli_to_string(qty)),
        });
    }
    // produits sans mouvement depuis 30 jours
    let cutoff = util::add_days(&today, -30);
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name FROM products p
         WHERE p.status='active' AND p.track_stock=1
           AND NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.product_id=p.id AND sm.occurred_at>=?2)
           AND EXISTS (SELECT 1 FROM stock_levels sl WHERE sl.product_id=p.id AND sl.warehouse_id=?1 AND sl.quantity>0)",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![warehouse_id, cutoff], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .filter_map(|x| x.ok());
    for (pid, name) in rows {
        out.push(Alert { kind: "no_movement".into(), severity: "info".into(), product_id: pid, product_name: name.clone(), message: format!("{} : aucun mouvement depuis 30 jours", name) });
    }
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestockSuggestion {
    pub product_id: String,
    pub product_name: String,
    pub current_qty: i64,
    pub avg_daily_sold_milli: f64,
    pub suggested_qty_milli: i64,
    pub reorder_point_milli: i64,
    pub default_supplier_id: Option<String>,
}

/// Prévision de réapprovisionnement : ventes moyennes des 30 derniers jours,
/// point de commande = seuil + couverture du délai (7 jours par défaut).
pub fn restock_suggestions(conn: &Connection, warehouse_id: &str, lead_days: i64) -> CoreResult<Vec<RestockSuggestion>> {
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name, COALESCE(sl.quantity,0), p.min_stock, p.default_supplier_id,
                COALESCE((SELECT SUM(si.quantity) FROM sale_items si
                          JOIN sales s ON s.id=si.sale_id
                          WHERE si.product_id=p.id AND s.sale_date>=?2 AND s.status='completed'),0)
         FROM products p
         LEFT JOIN stock_levels sl ON sl.product_id=p.id AND sl.variant_id='' AND sl.warehouse_id=?1
         WHERE p.status='active' AND p.track_stock=1
           AND COALESCE(sl.quantity,0) <= p.min_stock * 2
         ORDER BY p.name",
    )?;
    let mut out = Vec::new();
    let since = util::add_days(&util::today(), -30);
    let rows = stmt
        .query_map(rusqlite::params![warehouse_id, since], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })?
        .filter_map(|x| x.ok());
    for (pid, name, qty, min, supplier, sold_30d) in rows {
        let avg_daily = sold_30d as f64 / 30.0;
        let reorder_point = min.max((avg_daily * lead_days as f64) as i64);
        if qty > reorder_point {
            continue;
        }
        let cover = avg_daily * (lead_days as f64 + 14.0); // 14 jours de couverture
        let suggested = (reorder_point - qty).max((cover - qty as f64) as i64).max(1);
        out.push(RestockSuggestion {
            product_id: pid,
            product_name: name,
            current_qty: qty,
            avg_daily_sold_milli: avg_daily,
            suggested_qty_milli: suggested,
            reorder_point_milli: reorder_point,
            default_supplier_id: supplier,
        });
    }
    Ok(out)
}

pub fn lots(conn: &Connection, product_id: Option<&str>, warehouse_id: Option<&str>) -> CoreResult<Vec<serde_json::Value>> {
    let mut sql = "SELECT l.id, l.product_id, p.name, l.warehouse_id, l.lot_code, l.quantity, l.unit_cost,
                          l.manufactured_at, l.expires_at, l.received_at, l.status, l.supplier_id
                   FROM stock_lots l JOIN products p ON p.id=l.product_id WHERE l.quantity>0".to_string();
    let mut params: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();
    if let Some(product_id) = product_id {
        params.push(Box::new(product_id.to_string()));
        sql.push_str(&format!(" AND l.product_id=?{}", params.len()));
    }
    if let Some(warehouse_id) = warehouse_id {
        params.push(Box::new(warehouse_id.to_string()));
        sql.push_str(&format!(" AND l.warehouse_id=?{}", params.len()));
    }
    sql.push_str(" ORDER BY (l.expires_at IS NULL), l.expires_at");
    let mut stmt = conn.prepare(&sql)?;
    let map = |r: &rusqlite::Row| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::json!({
            "id": r.get::<_, String>(0)?,
            "productId": r.get::<_, String>(1)?,
            "productName": r.get::<_, String>(2)?,
            "warehouseId": r.get::<_, String>(3)?,
            "lotCode": r.get::<_, String>(4)?,
            "quantity": r.get::<_, i64>(5)?,
            "unitCost": r.get::<_, i64>(6)?,
            "manufacturedAt": r.get::<_, Option<String>>(7)?,
            "expiresAt": r.get::<_, Option<String>>(8)?,
            "receivedAt": r.get::<_, String>(9)?,
            "status": r.get::<_, String>(10)?,
            "supplierId": r.get::<_, Option<String>>(11)?,
        }))
    };
    let items = stmt
        .query_map(rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())), map)?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(items)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovementRow {
    pub id: String,
    pub product_name: String,
    pub warehouse_id: String,
    pub movement_type: String,
    pub quantity: i64,
    pub unit_cost: i64,
    pub total_cost: i64,
    pub ref_type: Option<String>,
    pub ref_id: Option<String>,
    pub reason: Option<String>,
    pub user_id: Option<String>,
    pub occurred_at: String,
}

pub fn movements(conn: &Connection, product_id: Option<&str>, warehouse_id: Option<&str>, page: i64, page_size: i64) -> CoreResult<crate::models::Page<MovementRow>> {
    let mut sql_where = String::from("1=1");
    let mut params: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();
    if let Some(product_id) = product_id {
        params.push(Box::new(product_id.to_string()));
        sql_where.push_str(&format!(" AND sm.product_id=?{}", params.len()));
    }
    if let Some(w) = warehouse_id {
        params.push(Box::new(w.to_string()));
        sql_where.push_str(&format!(" AND sm.warehouse_id=?{}", params.len()));
    }
    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM stock_movements sm WHERE {}", sql_where),
        rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())),
        |r| r.get(0),
    )?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT sm.id, p.name, sm.warehouse_id, sm.movement_type, sm.quantity, sm.unit_cost, sm.total_cost,
                sm.ref_type, sm.ref_id, sm.reason, sm.user_id, sm.occurred_at
         FROM stock_movements sm JOIN products p ON p.id=sm.product_id
         WHERE {} ORDER BY sm.occurred_at DESC LIMIT ?{} OFFSET ?{}",
        sql_where,
        params.len() + 1,
        params.len() + 2
    ))?;
    let offset = (page.max(1) - 1) * page_size;
    params.push(Box::new(page_size));
    params.push(Box::new(offset));
    let map = |r: &rusqlite::Row| -> rusqlite::Result<MovementRow> {
        Ok(MovementRow {
            id: r.get(0)?,
            product_name: r.get(1)?,
            warehouse_id: r.get(2)?,
            movement_type: r.get(3)?,
            quantity: r.get(4)?,
            unit_cost: r.get(5)?,
            total_cost: r.get(6)?,
            ref_type: r.get(7)?,
            ref_id: r.get(8)?,
            reason: r.get(9)?,
            user_id: r.get(10)?,
            occurred_at: r.get(11)?,
        })
    };
    let items = stmt
        .query_map(rusqlite::params_from_iter(params.iter().map(|b| b.as_ref())), map)?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

/// Valorisation globale du stock par entrepôt (pour rapports).
pub fn stock_valuation(conn: &Connection, warehouse_id: Option<&str>) -> CoreResult<serde_json::Value> {
    let mut sql = "SELECT COALESCE(SUM(CASE WHEN sl.quantity>0 THEN sl.quantity*sl.cump_cost/1000 ELSE 0 END),0),
                          COALESCE(SUM(CASE WHEN sl.quantity>0 THEN sl.quantity ELSE 0 END),0),
                          COUNT(DISTINCT sl.product_id)
                   FROM stock_levels sl".to_string();
    if warehouse_id.is_some() {
        sql.push_str(" WHERE sl.warehouse_id=?1");
    }
    let mut stmt = conn.prepare(&sql)?;
    let (value, qty, products): (i64, i64, i64) = if warehouse_id.is_some() {
        stmt.query_row([warehouse_id.unwrap()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
    } else {
        stmt.query_row([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
    };
    Ok(serde_json::json!({
        "totalValue": value,
        "totalQuantity": qty,
        "productCount": products
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn stock_levels_accepts_warehouse_filter() {
        let conn = open_memory().unwrap();

        let page = stock_levels(&conn, Some("warehouse-1"), "", "all", 1, 25).unwrap();

        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }

    #[test]
    fn movements_accepts_warehouse_without_product_filter() {
        let conn = open_memory().unwrap();

        let page = movements(&conn, None, Some("warehouse-1"), 1, 25).unwrap();

        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }

    #[test]
    fn lots_accepts_warehouse_without_product_filter() {
        let conn = open_memory().unwrap();

        let items = lots(&conn, None, Some("warehouse-1")).unwrap();

        assert!(items.is_empty());
    }

    #[test]
    fn lots_accepts_product_and_warehouse_filters() {
        let conn = open_memory().unwrap();

        let items = lots(&conn, Some("product-1"), Some("warehouse-1")).unwrap();

        assert!(items.is_empty());
    }

    #[test]
    fn stock_level_filters_match_inventory_menu_values() {
        let conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO warehouses (id, name) VALUES ('warehouse-1', 'Principal')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO products (id, name, min_stock, max_stock, created_at, updated_at)
             VALUES ('out-product', 'Rupture', 0, 0, '2026-01-01', '2026-01-01'),
                    ('over-product', 'Surstock', 0, 100, '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stock_levels (id, product_id, warehouse_id, quantity)
             VALUES ('out-level', 'out-product', 'warehouse-1', 0),
                    ('over-level', 'over-product', 'warehouse-1', 200)",
            [],
        )
        .unwrap();

        let out = stock_levels(&conn, Some("warehouse-1"), "", "out", 1, 25).unwrap();
        let over = stock_levels(&conn, Some("warehouse-1"), "", "over", 1, 25).unwrap();

        assert_eq!(out.total, 1);
        assert_eq!(out.items[0].product_id, "out-product");
        assert_eq!(over.total, 1);
        assert_eq!(over.items[0].product_id, "over-product");
    }
}

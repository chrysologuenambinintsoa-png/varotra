//! Commandes Tauri — catalogue et stock.

use crate::state::{err, AppState};
use tauri::State;
use varotra_core::services::{auth, catalog, inventory};
use varotra_core::util;

type R<T> = Result<T, crate::state::CommandError>;

fn ctx(state: &State<AppState>, token: &str) -> R<auth::AuthContext> {
    Ok(state.session(token)?)
}

fn conn<'a>(state: &'a State<AppState>) -> R<parking_lot::MutexGuard<'a, Option<rusqlite::Connection>>> {
    Ok(state.conn()?)
}

fn store_id(c: &rusqlite::Connection) -> R<String> {
    Ok(c.query_row("SELECT value FROM application_settings WHERE key='app.store_id'", [], |r| r.get::<_, String>(0))
        .map_err(|_| "NOT_FOUND|magasin non configuré".to_string())?)
}

// ---------------------------------------------------------------------------
// Catégories / marques / unités / entrepôts
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn categories_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = catalog::list_categories(c).map_err(err)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn category_save(state: State<AppState>, token: String, category: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let cat: catalog::Category = serde_json::from_value(category).map_err(|e| format!("INVALID|{e}"))?;
    catalog::save_category(c, &cat).map_err(err)
}

#[tauri::command]
pub fn category_delete(state: State<AppState>, token: String, id: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    catalog::delete_category(c, &id).map_err(err)
}

#[tauri::command]
pub fn brands_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = catalog::list_brands(c).map_err(err)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn brand_save(state: State<AppState>, token: String, brand: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let b: catalog::Brand = serde_json::from_value(brand).map_err(|e| format!("INVALID|{e}"))?;
    catalog::save_brand(c, &b).map_err(err)
}

// ---------------------------------------------------------------------------
// Produits
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn products_list(state: State<AppState>, token: String, query: Option<String>, category_id: Option<String>, status: Option<String>, warehouse_id: Option<String>, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = catalog::list_products(
        c,
        &query.unwrap_or_default(),
        category_id.as_deref(),
        &status.unwrap_or_else(|| "active".into()),
        warehouse_id.as_deref(),
        page.unwrap_or(1),
        page_size.unwrap_or(50),
    )?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn product_get(state: State<AppState>, token: String, id: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let p = catalog::get_product(c, &id, None)?;
    Ok(serde_json::to_value(&p).unwrap())
}

#[tauri::command]
pub fn product_save(state: State<AppState>, token: String, product: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.manage").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: catalog::ProductInput = serde_json::from_value(product).map_err(|e| format!("INVALID|{e}"))?;
    catalog::save_product(c, &input, &auth_ctx.user_id).map_err(err)
}

#[tauri::command]
pub fn product_archive(state: State<AppState>, token: String, id: String, archive: bool) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.archive").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    catalog::archive_product(c, &id, archive).map_err(err)?;
    varotra_core::audit::log(c, Some(&auth_ctx.user_id), Some(&auth_ctx.username), if archive { "products.archived" } else { "products.restored" }, "products", Some("products"), Some(&id), None);
    Ok(())
}

#[tauri::command]
pub fn product_delete(state: State<AppState>, token: String, id: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.archive").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    catalog::delete_product(c, &id).map_err(err)
}

#[tauri::command]
pub fn product_duplicate(state: State<AppState>, token: String, id: String) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.manage").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    catalog::duplicate_product(c, &id, &auth_ctx.user_id).map_err(err)
}

#[tauri::command]
pub fn product_price_history(state: State<AppState>, token: String, id: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = catalog::price_history(c, &id)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn product_movements(state: State<AppState>, token: String, id: String, page: Option<i64>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = inventory::movements(c, Some(&id), None, page.unwrap_or(1), 50)?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn product_purchase_history(state: State<AppState>, token: String, id: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::purchasing::product_purchase_history(c, &id)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn barcode_generate(state: State<AppState>, token: String, prefix: Option<String>) -> R<String> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "products.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    catalog::generate_barcode(c, &prefix.unwrap_or_default()).map_err(err)
}

#[tauri::command]
pub fn products_import_csv(state: State<AppState>, token: String, content: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.import").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let rows = catalog::parse_products_csv(&content)?;
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .ok_or("NOT_FOUND|entrepôt par défaut")?;
    let (created, skipped) = catalog::import_products(c, &rows, &wh, &auth_ctx.user_id)?;
    Ok(serde_json::json!({ "created": created, "skipped": skipped }))
}

#[tauri::command]
pub fn products_import_excel(state: State<AppState>, token: String, path: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.import").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let rows = catalog::parse_products_xlsx(&path)?;
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .ok_or("NOT_FOUND|entrepôt par défaut")?;
    let (created, skipped) = catalog::import_products(c, &rows, &wh, &auth_ctx.user_id)?;
    Ok(serde_json::json!({ "created": created, "skipped": skipped }))
}

#[tauri::command]
pub fn products_export_csv(state: State<AppState>, token: String) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "products.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    catalog::export_products_csv(c).map_err(err)
}

#[tauri::command]
pub fn pos_search(state: State<AppState>, token: String, query: Option<String>, category_id: Option<String>, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .ok_or("NOT_FOUND|entrepôt par défaut")?;
    let rows = catalog::pos_search(c, &query.unwrap_or_default(), category_id.as_deref(), &wh, 60)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn stock_levels(state: State<AppState>, token: String, warehouse_id: Option<String>, query: Option<String>, filter: Option<String>, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = inventory::stock_levels(c, warehouse_id.as_deref(), &query.unwrap_or_default(), &filter.unwrap_or_else(|| "all".into()), page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn stock_adjust(state: State<AppState>, token: String, input: serde_json::Value) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.adjust").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: inventory::AdjustInput = serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let tx = c.transaction().map_err(err)?;
    let cost = inventory::adjust(&tx, &input, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(serde_json::json!({ "costDelta": cost }))
}

#[tauri::command]
pub fn stock_transfer(state: State<AppState>, token: String, input: serde_json::Value) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.transfer").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: inventory::TransferInput = serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let tx = c.transaction().map_err(err)?;
    inventory::transfer(&tx, &input, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn stock_loss(state: State<AppState>, token: String, input: serde_json::Value) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.loss").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: inventory::LossInput = serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let result = inventory::register_loss(c, &sid, &input, &auth_ctx.user_id)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn inventory_count(state: State<AppState>, token: String, warehouse_id: String, items: serde_json::Value) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.count").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let items: Vec<inventory::CountItem> = serde_json::from_value(items).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let result = inventory::inventory_count(c, &sid, &warehouse_id, &items, &auth_ctx.user_id)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn stock_alerts(state: State<AppState>, token: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .ok_or("NOT_FOUND|entrepôt par défaut")?;
    let days: i64 = c
        .query_row("SELECT value FROM application_settings WHERE key='app.inventory.expiry_alert_days'", [], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|v| serde_json::from_str::<i64>(&v).ok())
        .unwrap_or(30);
    let rows = inventory::alerts(c, &wh, days)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn restock_suggestions(state: State<AppState>, token: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .ok_or("NOT_FOUND|entrepôt par défaut")?;
    let rows = inventory::restock_suggestions(c, &wh, 7)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn stock_lots(state: State<AppState>, token: String, product_id: Option<String>, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    inventory::lots(c, product_id.as_deref(), warehouse_id.as_deref())
        .map(|lots| serde_json::Value::Array(lots))
        .map_err(err)
}

#[tauri::command]
pub fn stock_movements(state: State<AppState>, token: String, product_id: Option<String>, warehouse_id: Option<String>, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = inventory::movements(c, product_id.as_deref(), warehouse_id.as_deref(), page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn stock_valuation(state: State<AppState>, token: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    inventory::stock_valuation(c, warehouse_id.as_deref()).map_err(err)
}

#[tauri::command]
pub fn stock_add_initial(state: State<AppState>, token: String, product_id: String, warehouse_id: String, quantity_milli: i64, unit_cost: i64) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "inventory.adjust").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let tx = c.transaction().map_err(err)?;
    inventory::add_stock(&tx, &product_id, "", &warehouse_id, quantity_milli, unit_cost, "initial", None, &auth_ctx.user_id, None)?;
    tx.commit().map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn _unused_marker() {}

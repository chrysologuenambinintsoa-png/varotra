//! Commandes Tauri — finance, comptabilité, rapports, employés, sauvegardes, PDF.

use crate::state::{err, AppState};
use tauri::State;
use varotra_core::services::{accounting, auth, backup, finance, inventory, partners, reports};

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
// Finance : dépenses, revenus, pertes
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn expense_add(state: State<AppState>, token: String, input: serde_json::Value) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "expenses.manage").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: finance::ExpenseInput = serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let tx = c.transaction().map_err(err)?;
    let result = finance::add_expense(&tx, &sid, &input, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn expense_delete(state: State<AppState>, token: String, expense_id: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "expenses.manage").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let sid = store_id(c)?;
    finance::delete_expense(c, &sid, &expense_id, &auth_ctx.user_id).map_err(err)
}

#[tauri::command]
pub fn expenses_list(state: State<AppState>, token: String, from: String, to: String, category_id: Option<String>, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "expenses.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = finance::list_expenses(c, &from, &to, category_id.as_deref(), page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn expense_analytics(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "expenses.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    finance::expense_analytics(c, &from, &to).map_err(err)
}

#[tauri::command]
pub fn revenues_list(state: State<AppState>, token: String, from: String, to: String, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "revenues.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = finance::list_revenues(c, &from, &to, page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn revenue_analytics(state: State<AppState>, token: String, year: i32) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "revenues.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let data = reports::revenue_analytics(c, year).map_err(err)?;
    Ok(serde_json::to_value(data).unwrap())
}

#[tauri::command]
pub fn losses_list(state: State<AppState>, token: String, from: String, to: String, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "losses.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = finance::list_losses(c, &from, &to, page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn finance_totals(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    finance::finance_totals(c, &from, &to).map_err(err)
}

// ---------------------------------------------------------------------------
// Comptabilité
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn accounting_accounts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::list_accounts(c).map_err(err)
}

#[tauri::command]
pub fn accounting_journals(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::list_journals(c).map_err(err)
}

#[tauri::command]
pub fn entries_list(state: State<AppState>, token: String, from: String, to: String, journal_id: Option<String>, page: Option<i64>, page_size: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = accounting::list_entries(c, &from, &to, journal_id.as_deref(), page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn entry_manual_create(state: State<AppState>, token: String, input: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.manage").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: accounting::ManualEntryInput = serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    accounting::create_manual_entry(c, &sid, &input, &auth_ctx.user_id).map_err(err)
}

#[tauri::command]
pub fn entry_validate(state: State<AppState>, token: String, entry_id: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.validate").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::validate_entry(c, &auth_ctx.user_id, &entry_id).map_err(err)
}

#[tauri::command]
pub fn entry_reverse(state: State<AppState>, token: String, entry_id: String) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.validate").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let sid = store_id(c)?;
    accounting::reverse_entry(c, &sid, &auth_ctx.user_id, &entry_id).map_err(err)
}

#[tauri::command]
pub fn trial_balance(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = accounting::trial_balance(c, &from, &to)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn accounting_position(state: State<AppState>, token: String, as_of: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = accounting::accounting_position(c, &as_of)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn ledger(state: State<AppState>, token: String, account_code: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = accounting::ledger(c, &account_code, &from, &to)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn income_statement(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::income_statement(c, &from, &to).map_err(err)
}

#[tauri::command]
pub fn vat_report(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::vat_report(c, &from, &to).map_err(err)
}

#[tauri::command]
pub fn period_close(state: State<AppState>, token: String, year: i64) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.close_period").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    accounting::close_period(c, year, &auth_ctx.user_id).map_err(err)
}

#[tauri::command]
pub fn periods_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "accounting.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let mut stmt = c.prepare("SELECT year, start_date, end_date, status, closed_at FROM accounting_periods ORDER BY year DESC")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "year": r.get::<_, i64>(0)?,
                "startDate": r.get::<_, String>(1)?,
                "endDate": r.get::<_, String>(2)?,
                "status": r.get::<_, String>(3)?,
                "closedAt": r.get::<_, Option<String>>(4)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(rows))
}

// ---------------------------------------------------------------------------
// Rapports
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn dashboard(state: State<AppState>, token: String, warehouse_id: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let wh = warehouse_id
        .or_else(|| {
            c.query_row("SELECT id FROM warehouses WHERE is_default=1 LIMIT 1", [], |r| r.get::<_, String>(0)).ok()
        })
        .unwrap_or_default();
    let days: i64 = c
        .query_row("SELECT value FROM application_settings WHERE key='app.inventory.expiry_alert_days'", [], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|v| serde_json::from_str::<i64>(&v).ok())
        .unwrap_or(30);
    let data = reports::dashboard(c, &wh, days)?;
    Ok(serde_json::to_value(&data).unwrap())
}

#[tauri::command]
pub fn report_sales(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = reports::sales_report(c, &from, &to)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn report_payment_methods(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = reports::payment_methods_report(c, &from, &to)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn report_products(state: State<AppState>, token: String, from: String, to: String, ascending: Option<bool>, limit: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = reports::products_report(c, &from, &to, ascending.unwrap_or(false), limit.unwrap_or(50))?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn report_margins(state: State<AppState>, token: String, from: String, to: String, limit: Option<i64>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = reports::margins_report(c, &from, &to, limit.unwrap_or(50))?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn report_employees(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = reports::employee_performance(c, &from, &to)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn report_stock(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let valuation = inventory::stock_valuation(c, None)?;
    let levels = inventory::stock_levels(c, None, "", "all", 1, 1_000)?;
    Ok(serde_json::json!({
        "valuation": valuation,
        "items": levels.items,
        "total": levels.total,
    }))
}

#[tauri::command]
pub fn report_customer_debts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    Ok(serde_json::Value::Array(partners::customer_debts(c)?))
}

#[tauri::command]
pub fn report_supplier_debts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    Ok(serde_json::Value::Array(partners::supplier_debts(c)?))
}

#[tauri::command]
pub fn report_losses(state: State<AppState>, token: String, from: String, to: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    finance::list_losses(c, &from, &to, 1, 10_000).map_err(err)
}


#[tauri::command]
pub fn notifications_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let mut stmt = c.prepare(
        "SELECT id, level, title, message, module, entity_id, is_read, created_at
         FROM notifications ORDER BY created_at DESC LIMIT 100",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "level": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "message": r.get::<_, Option<String>>(3)?,
                "module": r.get::<_, Option<String>>(4)?,
                "entityId": r.get::<_, Option<String>>(5)?,
                "isRead": r.get::<_, i64>(6)? != 0,
                "createdAt": r.get::<_, String>(7)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn notifications_mark_read(state: State<AppState>, token: String, id: Option<String>) -> R<()> {
    let _auth_ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    match id {
        Some(id) => c.execute("UPDATE notifications SET is_read=1 WHERE id=?1", [&id]).map_err(err)?,
        None => c.execute("UPDATE notifications SET is_read=1", []).map_err(err)?,
    };
    Ok(())
}

// ---------------------------------------------------------------------------
// Sauvegardes
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn backup_create(state: State<AppState>, token: String, dest_dir: String, kind: Option<String>) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "backup.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let info = backup::create_backup(c, &dest_dir, &kind.unwrap_or_else(|| "manual".into()), &state.app_version)?;
    Ok(serde_json::to_value(&info).unwrap())
}

#[tauri::command]
pub fn backups_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "backup.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = backup::list_backups(c)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn backup_verify(state: State<AppState>, token: String, path: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "backup.manage").map_err(err)?;
    let result = backup::verify_backup_file(&path)?;
    Ok(serde_json::json!({ "integrity": result }))
}

/// Restauration : vérifie la sauvegarde, crée une copie de sécurité,
/// remplace la base et rouvre la connexion.
#[tauri::command]
pub fn backup_restore(state: State<AppState>, app: tauri::AppHandle, token: String, backup_path: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "backup.manage").map_err(err)?;
    let verify = backup::verify_backup_file(&backup_path).map_err(err)?;
    let db_path = state.db_path();
    let safety = backup::pre_restore_safety_copy(&db_path).map_err(err)?;
    // ferme la connexion
    {
        let mut guard = state.db.lock();
        *guard = None;
    }
    let result = (|| -> Result<String, crate::state::CommandError> {
        // supprime WAL/SHM
        for ext in ["-wal", "-shm"] {
            let p = format!("{db_path}{ext}");
            let _ = std::fs::remove_file(&p);
        }
        std::fs::copy(&backup_path, &db_path)
            .map_err(|e| crate::state::CommandError::from(format!("BACKUP|copie : {e}")))?;
        let mut conn = varotra_core::db::open(&db_path).map_err(err)?;
        varotra_core::db::migrate(&mut conn).map_err(err)?;
        varotra_core::db::seed_baseline(&conn).map_err(err)?;
        let integrity = varotra_core::db::integrity_check(&conn).map_err(err)?;
        let mut guard = state.db.lock();
        *guard = Some(conn);
        Ok(integrity)
    })();
    match result {
        Ok(integrity) => {
            let guard = state.db.lock();
            if let Some(c) = guard.as_ref() {
                varotra_core::audit::log(c, Some(&auth_ctx.user_id), Some(&auth_ctx.username), "backup.restored", "backup", None, None, Some(&serde_json::json!({"from": backup_path, "safety": safety})));
            }
            Ok(serde_json::json!({ "integrity": integrity, "safetyCopy": safety, "verify": verify }))
        }
        Err(e) => {
            // restaure la copie de sécurité en cas d'échec
            if std::path::Path::new(&safety).exists() {
                let _ = std::fs::copy(&safety, &db_path);
            }
            let mut conn = varotra_core::db::open(&db_path).map_err(err)?;
            varotra_core::db::migrate(&mut conn).map_err(err)?;
            varotra_core::db::seed_baseline(&conn).map_err(err)?;
            *state.db.lock() = Some(conn);
            Err(e)
        }
    }
    .map(|v| {
        let _ = app;
        v
    })
}

// ---------------------------------------------------------------------------
// PDF (factures, tickets, rapports) — export local
// ---------------------------------------------------------------------------

fn load_store(c: &rusqlite::Connection) -> R<varotra_core::models::StoreInfo> {
    varotra_core::services::store::get_store(c)?
        .ok_or_else(|| crate::state::CommandError::from("NOT_FOUND|magasin non configuré"))
}

#[tauri::command]
pub fn invoice_pdf(state: State<AppState>, token: String, sale_id: String, format: Option<String>) -> R<String> {
    use base64::Engine;
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let store = load_store(c)?;
    let sale = varotra_core::services::sales::get_sale(c, &sale_id)?;
    let items: Vec<varotra_core::services::pdf::InvoiceItem> = sale["items"]
        .as_array()
        .unwrap_or(&vec![])
        .iter()
        .map(|it| {
            let qty = it["quantity"].as_i64().unwrap_or(0);
            varotra_core::services::pdf::InvoiceItem {
                name: it["name"].as_str().unwrap_or("").to_string(),
                qty: varotra_core::money::qty_milli_to_string(qty),
                unit_price: varotra_core::money::format_minor(it["unitPrice"].as_i64().unwrap_or(0), 0),
                discount: varotra_core::money::format_minor(it["discountAmount"].as_i64().unwrap_or(0), 0),
                tax: varotra_core::money::format_minor(it["taxAmount"].as_i64().unwrap_or(0), 0),
                line_total: varotra_core::money::format_minor(it["lineTotal"].as_i64().unwrap_or(0), 0),
            }
        })
        .collect();
    let payments: Vec<String> = sale["payments"]
        .as_array()
        .unwrap_or(&vec![])
        .iter()
        .map(|p| format!("{} : {}", p["methodName"].as_str().unwrap_or("—"), varotra_core::money::format_minor(p["amountMain"].as_i64().unwrap_or(0), 0)))
        .collect();
    let data = varotra_core::services::pdf::InvoiceData {
        store_name: &store.name,
        store_lines: vec![
            store.address.clone().unwrap_or_default(),
            format!("Tél : {}", store.phone.clone().unwrap_or_default()),
            format!("Email : {}", store.email.clone().unwrap_or_default()),
        ],
        legal_lines: vec![
            format!("NIF : {}", store.nif.clone().unwrap_or_default()),
            format!("STAT : {}", store.stat.clone().unwrap_or_default()),
            format!("RCS : {}", store.rcs.clone().unwrap_or_default()),
        ],
        logo_b64_png: None,
        invoice_no: sale["invoiceNo"].as_str().unwrap_or(&sale["saleNo"].as_str().unwrap_or("")),
        date: sale["saleDate"].as_str().unwrap_or(""),
        customer_name: sale["customerName"].as_str(),
        customer_lines: vec![],
        items,
        subtotal_ht: sale["subtotalHt"].as_i64().unwrap_or(0),
        discount_total: sale["discountTotal"].as_i64().unwrap_or(0),
        tax_total: sale["taxTotal"].as_i64().unwrap_or(0),
        total: sale["total"].as_i64().unwrap_or(0),
        currency: "Ar",
        payment_summary: &payments.join("  •  "),
        footer: "Merci de votre confiance",
    };
    let fmt = match format.as_deref() {
        Some("a4") => varotra_core::services::pdf::PageFormat::A4,
        _ => varotra_core::services::pdf::PageFormat::A5,
    };
    let bytes = varotra_core::services::pdf::build_invoice_pdf(&data, fmt)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
pub fn ticket_pdf(state: State<AppState>, token: String, sale_id: String, format: Option<String>) -> R<String> {
    use base64::Engine;
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let store = load_store(c)?;
    let sale = varotra_core::services::sales::get_sale(c, &sale_id)?;
    let items: Vec<varotra_core::services::pdf::TicketItem> = sale["items"]
        .as_array()
        .unwrap_or(&vec![])
        .iter()
        .map(|it| varotra_core::services::pdf::TicketItem {
            name: it["name"].as_str().unwrap_or("").to_string(),
            qty: varotra_core::money::qty_milli_to_string(it["quantity"].as_i64().unwrap_or(0)),
            unit_price: varotra_core::money::format_minor(it["unitPrice"].as_i64().unwrap_or(0), 0),
            line_total: varotra_core::money::format_minor(it["lineTotal"].as_i64().unwrap_or(0), 0),
        })
        .collect();
    let paid: i64 = sale["payments"].as_array().unwrap_or(&vec![]).iter().map(|p| p["amountMain"].as_i64().unwrap_or(0)).sum();
    let change = (paid - sale["total"].as_i64().unwrap_or(0)).max(0);
    let data = varotra_core::services::pdf::TicketData {
        store_name: &store.name,
        store_lines: vec![
            store.address.clone().unwrap_or_default(),
            format!("Tél : {}", store.phone.clone().unwrap_or_default()),
        ],
        ticket_no: sale["saleNo"].as_str().unwrap_or(""),
        date: sale["createdAt"].as_str().unwrap_or(""),
        cashier: sale["userName"].as_str().unwrap_or(""),
        items,
        subtotal_ht: sale["subtotalHt"].as_i64().unwrap_or(0),
        tax_total: sale["taxTotal"].as_i64().unwrap_or(0),
        total: sale["total"].as_i64().unwrap_or(0),
        paid,
        change,
        currency: "Ar",
        footer: "",
    };
    let fmt = match format.as_deref() {
        Some("ticket58") => varotra_core::services::pdf::PageFormat::Ticket58,
        _ => varotra_core::services::pdf::PageFormat::Ticket80,
    };
    let bytes = varotra_core::services::pdf::build_ticket_pdf(&data, fmt)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Rapport PDF générique (titre + colonnes + lignes).
#[tauri::command]
pub fn report_pdf(state: State<AppState>, token: String, title: String, subtitle: String, columns: Vec<String>, rows: Vec<Vec<String>>) -> R<String> {
    use base64::Engine;
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "reports.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let store = load_store(c)?;
    let data = varotra_core::services::pdf::ReportData {
        title: &title,
        subtitle: &subtitle,
        store_name: &store.name,
        columns: columns.iter().map(|s| s.as_str()).collect(),
        rows,
        footer_note: "Généré hors connexion par VAROTRA",
    };
    let bytes = varotra_core::services::pdf::build_report_pdf(&data)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

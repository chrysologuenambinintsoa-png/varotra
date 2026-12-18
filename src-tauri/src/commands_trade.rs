//! Commandes Tauri — fournisseurs, clients, achats, ventes (POS), caisse.

use crate::state::{err, AppState};
use tauri::State;
use varotra_core::services::{auth, cash, partners, purchasing, sales};

type R<T> = Result<T, crate::state::CommandError>;

fn ctx(state: &State<AppState>, token: &str) -> R<auth::AuthContext> {
    Ok(state.session(token)?)
}

fn conn<'a>(
    state: &'a State<AppState>,
) -> R<parking_lot::MutexGuard<'a, Option<rusqlite::Connection>>> {
    Ok(state.conn()?)
}

fn store_id(c: &rusqlite::Connection) -> R<String> {
    Ok(c.query_row(
        "SELECT value FROM application_settings WHERE key='app.store_id'",
        [],
        |r| r.get::<_, String>(0),
    )
    .map_err(|_| "NOT_FOUND|magasin non configuré".to_string())?)
}

// ---------------------------------------------------------------------------
// Fournisseurs
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn suppliers_list(
    state: State<AppState>,
    token: String,
    query: Option<String>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::list_suppliers(c, &query.unwrap_or_default())?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn suppliers_page(
    state: State<AppState>,
    token: String,
    query: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let result = partners::list_suppliers_page(
        c,
        query.as_deref().unwrap_or_default(),
        page.unwrap_or(1),
        page_size.unwrap_or(24),
    )?;
    Ok(serde_json::to_value(result).unwrap())
}

#[tauri::command]
pub fn supplier_dashboard_summary(
    state: State<AppState>,
    token: String,
    from: String,
    to: String,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    partners::supplier_dashboard_summary(c, &from, &to).map_err(err)
}

#[tauri::command]
pub fn supplier_save(
    state: State<AppState>,
    token: String,
    supplier: serde_json::Value,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let s: partners::Supplier =
        serde_json::from_value(supplier).map_err(|e| format!("INVALID|{e}"))?;
    partners::save_supplier(c, &s).map_err(err)
}

#[tauri::command]
pub fn supplier_pay(state: State<AppState>, token: String, input: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.pay").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: partners::SupplierPaymentInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let tx = c.transaction().map_err(err)?;
    let pid = partners::pay_supplier(&tx, &sid, &input, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(pid)
}

#[tauri::command]
pub fn supplier_statement(
    state: State<AppState>,
    token: String,
    supplier_id: String,
    from: String,
    to: String,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::supplier_statement(c, &supplier_id, &from, &to)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn supplier_document_import(
    state: State<AppState>,
    token: String,
    input: serde_json::Value,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let input: partners::SupplierDocumentInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    partners::import_supplier_document(c, &input).map_err(err)
}

#[tauri::command]
pub fn supplier_documents_list(
    state: State<AppState>,
    token: String,
    supplier_id: Option<String>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::list_supplier_documents(c, supplier_id.as_deref())?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn supplier_document_match(
    state: State<AppState>,
    token: String,
    doc_id: String,
    purchase_id: String,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    partners::match_supplier_document(c, &doc_id, &purchase_id).map_err(err)
}

#[tauri::command]
pub fn supplier_debts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "suppliers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::supplier_debts(c)?;
    Ok(serde_json::Value::Array(rows))
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn customers_list(
    state: State<AppState>,
    token: String,
    query: Option<String>,
    with_debt_only: Option<bool>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "customers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::list_customers(
        c,
        &query.unwrap_or_default(),
        with_debt_only.unwrap_or(false),
    )?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn customer_save(
    state: State<AppState>,
    token: String,
    customer: serde_json::Value,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "customers.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let s: partners::Customer =
        serde_json::from_value(customer).map_err(|e| format!("INVALID|{e}"))?;
    partners::save_customer(c, &s).map_err(err)
}

#[tauri::command]
pub fn customer_pay(state: State<AppState>, token: String, input: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "customers.credit").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: partners::CustomerPaymentInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let tx = c.transaction().map_err(err)?;
    let pid = partners::pay_customer(&tx, &sid, &input, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(pid)
}

#[tauri::command]
pub fn customer_statement(
    state: State<AppState>,
    token: String,
    customer_id: String,
    from: String,
    to: String,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "customers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::customer_statement(c, &customer_id, &from, &to)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn customer_debts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "customers.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = partners::customer_debts(c)?;
    Ok(serde_json::Value::Array(rows))
}

// ---------------------------------------------------------------------------
// Achats
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn po_create(
    state: State<AppState>,
    token: String,
    input: serde_json::Value,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let input: purchasing::PoInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let result = purchasing::create_po(c, &sid, &input, &auth_ctx.user_id)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn po_cancel(state: State<AppState>, token: String, po_id: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.manage").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    purchasing::cancel_po(c, &po_id).map_err(err)
}

#[tauri::command]
pub fn po_list(
    state: State<AppState>,
    token: String,
    status: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = purchasing::list_pos(
        c,
        status.as_deref(),
        page.unwrap_or(1),
        page_size.unwrap_or(50),
    )?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn po_summary(
    state: State<AppState>,
    token: String,
    month_from: String,
    month_to: String,
    series_from: String,
    series_to: String,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    purchasing::purchase_summary(c, &month_from, &month_to, &series_from, &series_to).map_err(err)
}

#[tauri::command]
pub fn po_get(state: State<AppState>, token: String, po_id: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    purchasing::get_po(c, &po_id).map_err(err)
}

#[tauri::command]
pub fn goods_receive(
    state: State<AppState>,
    token: String,
    input: serde_json::Value,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.receive").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: purchasing::ReceiptInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let result = purchasing::receive_goods(c, &sid, &input, &auth_ctx.user_id)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn receipts_list(
    state: State<AppState>,
    token: String,
    page: Option<i64>,
    page_size: Option<i64>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = purchasing::list_receipts(c, page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

/// Rapport d'écarts de réception : commandé vs reçu par ligne (Phase 7).
#[tauri::command]
pub fn po_gaps(
    state: State<AppState>,
    token: String,
    po_id: Option<String>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "purchases.view").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    purchasing::po_gap_report(c, po_id.as_deref()).map_err(err)
}

// ---------------------------------------------------------------------------
// Ventes (POS)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn sale_create(
    state: State<AppState>,
    token: String,
    input: serde_json::Value,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.access").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: sales::NewSaleInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    // vérification des permissions sensibles
    for item in &input.items {
        if item.unit_price.is_some() {
            auth::require(&auth_ctx, "pos.price_edit").map_err(err)?;
        }
        if item.discount_bp > 0 {
            auth::require(&auth_ctx, "pos.discount").map_err(err)?;
        }
    }
    if input.allow_credit {
        auth::require(&auth_ctx, "pos.credit").map_err(err)?;
    }
    let sid = store_id(c)?;
    let tax_inclusive: bool = c
        .query_row(
            "SELECT value FROM application_settings WHERE key='app.pos.tax_inclusive'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|v| serde_json::from_str::<bool>(&v).ok())
        .unwrap_or(true);
    let tx = c.transaction().map_err(err)?;
    let result = sales::create_sale(&tx, &sid, &input, &auth_ctx.user_id, tax_inclusive)?;
    tx.commit().map_err(err)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn sales_list(
    state: State<AppState>,
    token: String,
    from: String,
    to: String,
    status: Option<String>,
    user_id: Option<String>,
    query: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = sales::list_sales(
        c,
        &from,
        &to,
        status.as_deref(),
        user_id.as_deref(),
        &query.unwrap_or_default(),
        page.unwrap_or(1),
        page_size.unwrap_or(50),
    )?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn sales_summary(
    state: State<AppState>,
    token: String,
    from: String,
    to: String,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let summary = sales::sales_summary(c, &from, &to).map_err(err)?;
    Ok(serde_json::to_value(summary).unwrap())
}

#[tauri::command]
pub fn sale_get(state: State<AppState>, token: String, sale_id: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    sales::get_sale(c, &sale_id).map_err(err)
}

#[tauri::command]
pub fn sale_refund(
    state: State<AppState>,
    token: String,
    input: serde_json::Value,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.refund").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let input: sales::RefundInput =
        serde_json::from_value(input).map_err(|e| format!("INVALID|{e}"))?;
    let sid = store_id(c)?;
    let result = sales::refund_sale(c, &sid, &input, &auth_ctx.user_id)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn held_basket_hold(
    state: State<AppState>,
    token: String,
    name: String,
    register_id: String,
    payload: serde_json::Value,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.hold").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    sales::hold_basket(c, &name, &register_id, &auth_ctx.user_id, &payload).map_err(err)
}

#[tauri::command]
pub fn held_basket_list(
    state: State<AppState>,
    token: String,
    register_id: String,
) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = sales::list_held_baskets(c, &register_id)?;
    Ok(serde_json::Value::Array(rows))
}

#[tauri::command]
pub fn held_basket_delete(state: State<AppState>, token: String, id: String) -> R<()> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    sales::delete_held_basket(c, &id).map_err(err)
}

// ---------------------------------------------------------------------------
// Caisse
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn registers_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let tx = c.transaction().map_err(err)?;
    let rows = cash::registers(&tx)?;
    tx.commit().map_err(err)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn cash_open_session(
    state: State<AppState>,
    token: String,
    register_id: String,
    opening_float: i64,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.session_open").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let tx = c.transaction().map_err(err)?;
    let id = cash::open_session(&tx, &register_id, opening_float, &auth_ctx.user_id)?;
    tx.commit().map_err(err)?;
    Ok(id)
}

#[tauri::command]
pub fn cash_current_session(
    state: State<AppState>,
    token: String,
    register_id: String,
) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.access").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let tx = c.transaction().map_err(err)?;
    let session = cash::current_session(&tx, &register_id)?;
    tx.commit().map_err(err)?;
    Ok(session
        .map(|s| serde_json::to_value(&s).unwrap())
        .unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub fn cash_close_session(
    state: State<AppState>,
    token: String,
    session_id: String,
    counted_cash: i64,
    counted_json: Option<serde_json::Value>,
    note: Option<String>,
) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.session_close").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let sid = store_id(c)?;
    let tx = c.transaction().map_err(err)?;
    let result = cash::close_session(
        &tx,
        &sid,
        &session_id,
        counted_cash,
        counted_json,
        note.as_deref(),
        &auth_ctx.user_id,
    )?;
    tx.commit().map_err(err)?;
    Ok(serde_json::to_value(&result).unwrap())
}

#[tauri::command]
pub fn cash_manual_movement(
    state: State<AppState>,
    token: String,
    session_id: String,
    movement_type: String,
    amount: i64,
    reason: String,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "pos.cash_movement").map_err(err)?;
    let mut guard = conn(&state)?;
    let c = guard.as_mut().unwrap();
    let tx = c.transaction().map_err(err)?;
    cash::add_manual_movement(
        &tx,
        &session_id,
        &movement_type,
        amount,
        &reason,
        &auth_ctx.user_id,
    )?;
    tx.commit().map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn cash_sessions_history(
    state: State<AppState>,
    token: String,
    page: Option<i64>,
    page_size: Option<i64>,
) -> R<serde_json::Value> {
    let _auth_ctx = ctx(&state, &token)?;
    auth::require(&_auth_ctx, "pos.session_close").map_err(err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let page = cash::session_history(c, page.unwrap_or(1), page_size.unwrap_or(50))?;
    Ok(serde_json::to_value(&page).unwrap())
}

#[tauri::command]
pub fn _unused_marker_trade() {}

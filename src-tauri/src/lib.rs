//! varotra_app_lib — initialisation de l'application, état partagé et enregistrement
//! des commandes Tauri. La logique métier vit dans varotra-core (aucune UI ici).

mod commands_catalog;
mod commands_core;
mod commands_finance;
mod commands_offline_copy;
mod commands_trade;
mod state;

use state::AppState;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                let show_item =
                    MenuItem::with_id(app, "show", "Ouvrir VAROTRA", true, None::<&str>)?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "Quitter VAROTRA", true, None::<&str>)?;
                let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;
                let tray_icon = app
                    .default_window_icon()
                    .cloned()
                    .ok_or("icône VAROTRA indisponible")?;
                TrayIconBuilder::new()
                    .icon(tray_icon)
                    .menu(&tray_menu)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            if let Some(window) = tray.app_handle().get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    })
                    .build(app)?;
            }

            let data_dir = app
                .path()
                .app_data_dir()
                .expect("dossier de données indisponible");
            std::fs::create_dir_all(&data_dir).expect("création du dossier de données");
            let db_path = data_dir.join("varotra.db");

            // Identifiant d'installation : persisté hors de la base (survit à une restauration).
            let install_file = data_dir.join("install.id");
            let install_id = match std::fs::read_to_string(&install_file) {
                Ok(id) if !id.trim().is_empty() => id.trim().to_string(),
                _ => {
                    let id = uuid::Uuid::new_v4().to_string();
                    let _ = std::fs::write(&install_file, &id);
                    id
                }
            };

            // Ouverture, migrations versionnées puis seeds de référence (idempotents).
            let conn = varotra_core::db::open(db_path.to_str().expect("chemin base invalide"))
                .map_err(|e| format!("ouverture base : {e}"))?;
            let integrity =
                varotra_core::db::integrity_check(&conn).unwrap_or_else(|_| "unknown".into());
            if integrity != "ok" {
                eprintln!("⚠️ intégrité base : {integrity}");
            }
            let mut conn = conn;
            varotra_core::db::migrate(&mut conn).map_err(|e| format!("migrations : {e}"))?;
            varotra_core::db::seed_baseline(&conn).map_err(|e| format!("seeds : {e}"))?;

            app.manage(AppState {
                db: parking_lot::Mutex::new(Some(conn)),
                db_path: std::sync::Mutex::new(db_path.to_string_lossy().to_string()),
                data_dir,
                sessions: parking_lot::Mutex::new(std::collections::HashMap::new()),
                install_id: std::sync::Mutex::new(install_id),
                app_version: env!("CARGO_PKG_VERSION").to_string(),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Noyau : système, magasin, auth, licence, paramètres
            commands_core::boot_status,
            commands_core::app_info,
            commands_core::db_integrity,
            commands_core::import_file,
            commands_core::save_file,
            commands_core::read_file_b64,
            commands_core::open_path,
            commands_core::get_store,
            commands_core::complete_setup,
            commands_core::update_store,
            commands_core::reset_business_data,
            commands_core::delete_store_account,
            commands_core::login,
            commands_core::unlock_pin,
            commands_core::logout,
            commands_core::me,
            commands_core::change_password,
            commands_core::set_pin,
            commands_core::generate_recovery_code,
            commands_core::recover_admin,
            commands_core::users_list,
            commands_core::roles_list,
            commands_core::permissions_list,
            commands_core::user_create,
            commands_core::user_roles_set,
            commands_core::user_active_set,
            commands_core::role_save,
            commands_core::sync_config_get,
            commands_core::sync_configure,
            commands_core::device_profile_get,
            commands_core::device_profile_save,
            commands_core::device_profile_clear,
            commands_core::device_role_apply,
            commands_core::device_role_bypass,
            commands_core::sync_configure_paired,
            commands_core::sync_outbox_pending,
            commands_core::sync_outbox_record_result,
            commands_core::sync_outbox_defer,
            commands_core::sync_apply_remote,
            commands_core::sync_local_conflicts,
            commands_core::sync_local_conflict_resolve,
            commands_core::sync_stats,
            commands_core::license_status,
            commands_core::license_activate,
            commands_core::license_cloud_entitlement_token,
            commands_core::license_history,
            commands_core::license_deactivate,
            commands_core::settings_get,
            commands_core::settings_set,
            commands_core::currencies_list,
            commands_core::currency_save,
            commands_core::currency_set_main,
            commands_core::exchange_rates,
            commands_core::taxes_list,
            commands_core::tax_save,
            commands_core::payment_modes_list,
            commands_core::payment_mode_save,
            commands_core::expense_categories_list,
            commands_core::expense_category_save,
            commands_core::units_list,
            commands_core::unit_save,
            commands_core::warehouses_list,
            // Catalogue + stock
            commands_catalog::categories_list,
            commands_catalog::categories_overview,
            commands_catalog::category_save,
            commands_catalog::category_delete,
            commands_catalog::brands_list,
            commands_catalog::brand_save,
            commands_catalog::products_list,
            commands_catalog::product_get,
            commands_catalog::product_save,
            commands_catalog::product_archive,
            commands_catalog::product_delete,
            commands_catalog::product_duplicate,
            commands_catalog::product_price_history,
            commands_catalog::product_movements,
            commands_catalog::product_purchase_history,
            commands_catalog::barcode_generate,
            commands_catalog::products_import_csv,
            commands_catalog::products_import_excel,
            commands_catalog::products_export_csv,
            commands_catalog::pos_search,
            commands_catalog::stock_levels,
            commands_catalog::stock_adjust,
            commands_catalog::stock_transfer,
            commands_catalog::stock_loss,
            commands_catalog::inventory_count,
            commands_catalog::stock_alerts,
            commands_catalog::restock_suggestions,
            commands_catalog::stock_lots,
            commands_catalog::stock_movements,
            commands_catalog::stock_valuation,
            commands_catalog::stock_add_initial,
            commands_catalog::count_rotation_recalculate,
            commands_catalog::count_rotation_plan,
            commands_catalog::count_session_open,
            commands_catalog::count_record,
            commands_catalog::count_session_validate,
            commands_catalog::count_session_cancel,
            commands_catalog::count_sessions_list,
            commands_catalog::count_session_get,
            // Fournisseurs, clients, achats, ventes, caisse
            commands_trade::suppliers_list,
            commands_trade::suppliers_page,
            commands_trade::supplier_dashboard_summary,
            commands_trade::supplier_save,
            commands_trade::supplier_pay,
            commands_trade::supplier_statement,
            commands_trade::supplier_document_import,
            commands_trade::supplier_documents_list,
            commands_trade::supplier_document_match,
            commands_trade::supplier_debts,
            commands_trade::customers_list,
            commands_trade::customer_save,
            commands_trade::customer_pay,
            commands_trade::customer_statement,
            commands_trade::customer_debts,
            commands_trade::po_create,
            commands_trade::po_cancel,
            commands_trade::po_list,
            commands_trade::po_summary,
            commands_trade::po_get,
            commands_trade::goods_receive,
            commands_trade::receipts_list,
            commands_trade::po_gaps,
            commands_trade::sale_create,
            commands_trade::sales_list,
            commands_trade::sales_summary,
            commands_trade::sale_get,
            commands_trade::sale_refund,
            commands_trade::held_basket_hold,
            commands_trade::held_basket_list,
            commands_trade::held_basket_delete,
            commands_trade::registers_list,
            commands_trade::cash_open_session,
            commands_trade::cash_current_session,
            commands_trade::cash_close_session,
            commands_trade::cash_manual_movement,
            commands_trade::cash_sessions_history,
            // Finance, comptabilité, rapports, employés, sauvegardes, PDF
            commands_finance::expense_add,
            commands_finance::expense_delete,
            commands_finance::expenses_list,
            commands_finance::expense_analytics,
            commands_finance::revenues_list,
            commands_finance::revenue_analytics,
            commands_finance::losses_list,
            commands_finance::finance_totals,
            commands_finance::accounting_accounts,
            commands_finance::accounting_journals,
            commands_finance::entries_list,
            commands_finance::entry_manual_create,
            commands_finance::entry_validate,
            commands_finance::entry_reverse,
            commands_finance::trial_balance,
            commands_finance::accounting_position,
            commands_finance::ledger,
            commands_finance::income_statement,
            commands_finance::vat_report,
            commands_finance::period_close,
            commands_finance::periods_list,
            commands_finance::dashboard,
            commands_finance::report_sales,
            commands_finance::report_payment_methods,
            commands_finance::report_products,
            commands_finance::report_margins,
            commands_finance::report_employees,
            commands_finance::report_stock,
            commands_finance::report_customer_debts,
            commands_finance::report_supplier_debts,
            commands_finance::report_losses,
            commands_finance::notifications_list,
            commands_finance::notifications_mark_read,
            commands_finance::notifications_import_remote,
            commands_offline_copy::offline_store_copy_apply,
            commands_offline_copy::offline_store_copies_list,
            commands_offline_copy::offline_store_copy_entities,
            commands_offline_copy::offline_store_copy_types,
            commands_finance::backup_create,
            commands_finance::backups_list,
            commands_finance::backup_verify,
            commands_finance::backup_restore,
            commands_finance::invoice_pdf,
            commands_finance::ticket_pdf,
            commands_finance::report_pdf,
        ])
        .on_window_event(|window, event| {
            if cfg!(desktop) && window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("erreur au lancement de VAROTRA");
}

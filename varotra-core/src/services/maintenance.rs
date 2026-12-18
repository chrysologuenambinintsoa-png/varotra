//! Reset des données d'exploitation et suppression de la configuration du magasin.

use crate::errors::CoreResult;
use rusqlite::{Connection, Transaction};

fn clear_business_data(tx: &Transaction<'_>) -> CoreResult<()> {
    tx.execute_batch(
        "DELETE FROM count_session_items;
         DELETE FROM count_sessions;
         DELETE FROM count_rotation;
         DELETE FROM refund_items;
         DELETE FROM refunds;
         DELETE FROM invoices;
         DELETE FROM sale_payments;
         DELETE FROM sale_items;
         DELETE FROM customer_payments;
         DELETE FROM supplier_payments;
         DELETE FROM cash_movements;
         DELETE FROM held_baskets;
         DELETE FROM goods_receipt_items;
         DELETE FROM goods_receipts;
         DELETE FROM purchase_items;
         DELETE FROM purchase_orders;
         DELETE FROM stock_movements;
         DELETE FROM losses;
         DELETE FROM stock_lots;
         DELETE FROM stock_levels;
         DELETE FROM expenses;
         DELETE FROM revenues;
         DELETE FROM sales;
         DELETE FROM accounting_entry_lines;
         UPDATE accounting_entries SET reversal_of=NULL;
         DELETE FROM accounting_entries;
         DELETE FROM accounting_periods;
         DELETE FROM cash_sessions;
         DELETE FROM supplier_documents;
         DELETE FROM products;
         DELETE FROM suppliers;
         DELETE FROM customers;
         UPDATE categories SET parent_id=NULL;
         DELETE FROM categories;
         DELETE FROM brands;
         DELETE FROM sequences;
         DELETE FROM notifications;
         DELETE FROM audit_logs;",
    )?;
    Ok(())
}

/// Efface les données métier, tout en conservant le magasin, les utilisateurs,
/// les paramètres et les référentiels nécessaires à une reprise d'activité.
pub fn reset_business_data(conn: &mut Connection) -> CoreResult<()> {
    let tx = conn.transaction()?;
    clear_business_data(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Supprime le compte magasin et ses paramètres, mais conserve les licences,
/// l'identifiant d'installation et l'historique des sauvegardes.
pub fn delete_store_account(conn: &mut Connection) -> CoreResult<()> {
    let tx = conn.transaction()?;
    clear_business_data(&tx)?;
    tx.execute_batch(
        "DELETE FROM stores;
         DELETE FROM owners;
         DELETE FROM users;
         DELETE FROM roles WHERE is_system=0;
         DELETE FROM cash_registers;
         DELETE FROM warehouses;
         DELETE FROM exchange_rates;
         DELETE FROM currencies;
         DELETE FROM unit_conversions;
         DELETE FROM units;
         DELETE FROM tax_rates;
         DELETE FROM payment_modes;
         DELETE FROM expense_categories;
         UPDATE accounting_accounts SET parent_id=NULL;
         DELETE FROM accounting_accounts;
         DELETE FROM accounting_journals;
         DELETE FROM application_settings;
         DELETE FROM app_meta WHERE key<>'install_id';",
    )?;
    crate::db::seed_baseline(&tx)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
    }

    #[test]
    fn reset_keeps_store_account_and_license_but_clears_business_data() {
        let mut conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO owners (id,full_name,created_at) VALUES ('owner-1','Owner','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stores (id,owner_id,name,main_currency,timezone,date_format,number_format,created_at,updated_at)
             VALUES ('store-1','owner-1','Shop','MGA','UTC','dd/MM/yyyy','fr-FR','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO warehouses (id,name,is_default,is_active) VALUES ('warehouse-1','Main',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO categories (id,name,created_at,updated_at) VALUES ('category-1','Food','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO suppliers (id,name,created_at,updated_at)
             VALUES ('supplier-1','Supplier','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO products (id,name,unit_id,sale_unit_id,default_supplier_id,created_at,updated_at)
             VALUES ('product-1','Rice','s_u_kg','s_u_kg','supplier-1','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stock_levels (id,product_id,warehouse_id,quantity)
             VALUES ('stock-1','product-1','warehouse-1',5000)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_sessions (id,session_no,store_id,warehouse_id,name,created_by,created_at)
             VALUES ('count-1','INV-1','store-1','warehouse-1','Count','user-1','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_session_items (id,session_id,product_id,theoretical_milli)
             VALUES ('count-item-1','count-1','product-1',5000)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_rotation (product_id,warehouse_id,updated_at)
             VALUES ('product-1','warehouse-1','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO licenses (id,license_type,token,payload_json,signature,status,created_at)
             VALUES ('license-1','perpetual','token','{}','signature','active','now')",
            [],
        )
        .unwrap();

        reset_business_data(&mut conn).unwrap();

        assert_eq!(count(&conn, "stores"), 1);
        assert_eq!(count(&conn, "users"), 0);
        assert_eq!(count(&conn, "products"), 0);
        assert_eq!(count(&conn, "suppliers"), 0);
        assert_eq!(count(&conn, "stock_levels"), 0);
        assert_eq!(count(&conn, "count_sessions"), 0);
        assert_eq!(count(&conn, "count_session_items"), 0);
        assert_eq!(count(&conn, "count_rotation"), 0);
        assert_eq!(count(&conn, "warehouses"), 1);
        assert_eq!(count(&conn, "licenses"), 1);
        assert_eq!(crate::db::integrity_check(&conn).unwrap(), "ok");
    }

    #[test]
    fn deleting_store_account_preserves_license_and_reinitializes_setup() {
        let mut conn = open_memory().unwrap();
        conn.execute(
            "INSERT INTO app_meta (key,value) VALUES ('install_id','install-1')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO owners (id,full_name,created_at) VALUES ('owner-1','Owner','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stores (id,owner_id,name,main_currency,timezone,date_format,number_format,created_at,updated_at)
             VALUES ('store-1','owner-1','Shop','MGA','UTC','dd/MM/yyyy','fr-FR','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO warehouses (id,name,is_default,is_active) VALUES ('warehouse-1','Main',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO suppliers (id,name,created_at,updated_at)
             VALUES ('supplier-1','Supplier','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO products (id,name,unit_id,sale_unit_id,default_supplier_id,created_at,updated_at)
             VALUES ('product-1','Rice','s_u_kg','s_u_kg','supplier-1','now','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_sessions (id,session_no,store_id,warehouse_id,name,created_by,created_at)
             VALUES ('count-1','INV-1','store-1','warehouse-1','Count','user-1','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_session_items (id,session_id,product_id,theoretical_milli)
             VALUES ('count-item-1','count-1','product-1',5000)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO count_rotation (product_id,warehouse_id,updated_at)
             VALUES ('product-1','warehouse-1','now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO licenses (id,license_type,token,payload_json,signature,status,created_at)
             VALUES ('license-1','perpetual','token','{}','signature','active','now')",
            [],
        )
        .unwrap();

        delete_store_account(&mut conn).unwrap();

        assert_eq!(count(&conn, "stores"), 0);
        assert_eq!(count(&conn, "owners"), 0);
        assert_eq!(count(&conn, "users"), 0);
        assert_eq!(count(&conn, "products"), 0);
        assert_eq!(count(&conn, "suppliers"), 0);
        assert_eq!(count(&conn, "warehouses"), 0);
        assert_eq!(count(&conn, "count_sessions"), 0);
        assert_eq!(count(&conn, "count_session_items"), 0);
        assert_eq!(count(&conn, "count_rotation"), 0);
        assert_eq!(count(&conn, "licenses"), 1);
        assert_eq!(count(&conn, "currencies"), 3);
        assert_eq!(
            conn.query_row(
                "SELECT value FROM app_meta WHERE key='install_id'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "install-1"
        );
        assert_eq!(
            conn.query_row(
                "SELECT value FROM application_settings WHERE key='app.setup_done'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "false"
        );
        assert_eq!(crate::db::integrity_check(&conn).unwrap(), "ok");
    }
}

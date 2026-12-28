//! Ouverture SQLite, pragmas, migrations versionnées et seeds de référence.

use crate::errors::CoreResult;
use rusqlite::Connection;

const MIGRATIONS: &[(&str, &str)] = &[
    (
        "0001_core",
        include_str!("../../database/migrations/0001_core.sql"),
    ),
    (
        "0002_catalog",
        include_str!("../../database/migrations/0002_catalog.sql"),
    ),
    (
        "0003_commerce",
        include_str!("../../database/migrations/0003_commerce.sql"),
    ),
    (
        "0004_accounting",
        include_str!("../../database/migrations/0004_accounting.sql"),
    ),
    (
        "0005_indexes",
        include_str!("../../database/migrations/0005_indexes.sql"),
    ),
    (
        "0006_pack_sales",
        include_str!("../../database/migrations/0006_pack_sales.sql"),
    ),
    (
        "0007_pack_price",
        include_str!("../../database/migrations/0007_pack_price.sql"),
    ),
    (
        "0008_lot_receive_seq",
        include_str!("../../database/migrations/0008_lot_receive_seq.sql"),
    ),
    (
        "0009_count_sessions",
        include_str!("../../database/migrations/0009_count_sessions.sql"),
    ),
    (
        "0010_remove_webauthn",
        include_str!("../../database/migrations/0010_remove_webauthn.sql"),
    ),
    (
        "0011_sync_outbox",
        include_str!("../../database/migrations/0011_sync_outbox.sql"),
    ),
    (
        "0012_sync_inbox",
        include_str!("../../database/migrations/0012_sync_inbox.sql"),
    ),
    (
        "0013_mobile_money_providers",
        include_str!("../../database/migrations/0013_mobile_money_providers.sql"),
    ),
    (
        "0014_customer_credit_terms",
        include_str!("../../database/migrations/0014_customer_credit_terms.sql"),
    ),
    (
        "0015_remove_demo_data",
        include_str!("../../database/migrations/0015_remove_demo_data.sql"),
    ),
];

fn has_column(conn: &Connection, table: &str, column: &str) -> CoreResult<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = stmt.query_map([], |row| row.get::<_, String>(1))?;
    for name in names {
        if name? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

pub const BASELINE_SEED: &str = include_str!("../../database/seeds/baseline.sql");

/// Ouvre la base avec les pragmas adaptés à un logiciel commercial local.
pub fn open(path: &str) -> CoreResult<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    Ok(conn)
}

/// Applique les migrations non encore appliquées, chacune dans une transaction.
pub fn migrate(conn: &mut Connection) -> CoreResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);",
    )?;
    for (version, sql) in MIGRATIONS {
        let applied: bool = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version=?1",
                [version],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n > 0)?;
        if !applied {
            let tx = conn.transaction()?;
            if *version == "0007_pack_price" && !has_column(&tx, "products", "pack_price")? {
                tx.execute_batch("ALTER TABLE products ADD COLUMN pack_price INTEGER;")?;
            }
            if *version == "0008_lot_receive_seq" && !has_column(&tx, "stock_lots", "receive_seq")?
            {
                tx.execute_batch("ALTER TABLE stock_lots ADD COLUMN receive_seq INTEGER;")?;
            }
            tx.execute_batch(sql)?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))",
                [version],
            )?;
            tx.commit()?;
        }
    }
    crate::services::sync::install_capture_triggers(conn)?;
    Ok(())
}

/// Seed de référence (INSERT OR IGNORE : idempotent, ne touche pas aux données utilisateur).
pub fn seed_baseline(conn: &Connection) -> CoreResult<()> {
    conn.execute_batch(BASELINE_SEED)?;
    Ok(())
}

/// Vérification d'intégrité (utilisée au démarrage et avant restauration).
pub fn integrity_check(conn: &Connection) -> CoreResult<String> {
    let result: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    Ok(result)
}

/// Base en mémoire avec migrations + seeds — utilisée par les tests d'intégration
/// (varotra-core/tests/) et le moteur de tests. Sans danger : aucune donnée disque.
pub fn open_memory() -> CoreResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&mut conn)?;
    seed_baseline(&conn)?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_migrate_and_seed() {
        let conn = open_memory().expect("migrate+seed");
        // Tables attendues présentes
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN
                 ('stores','owners','users','roles','permissions','role_permissions','user_roles',
                  'licenses','categories','brands','products','product_variants','units','product_barcodes',
                  'warehouses','stock_levels','stock_movements','stock_lots','suppliers','supplier_documents',
                  'purchase_orders','purchase_items','goods_receipts','customers','sales','sale_items',
                  'sale_payments','refunds','expenses','revenues','losses','cash_registers','cash_sessions',
                  'cash_movements','currencies','exchange_rates','invoices','sequences','accounting_accounts',
                  'accounting_journals','accounting_entries','accounting_entry_lines','audit_logs',
                  'notifications','application_settings','backup_history','tax_rates','payment_modes',
                  'expense_categories','unit_conversions','price_history','held_baskets','supplier_payments',
                  'customer_payments','accounting_periods','products','stock_levels')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(count >= 55, "tables manquantes : {count}");
        assert!(!has_column(&conn, "users", "hello_credential_id").unwrap());
        assert!(!has_column(&conn, "users", "hello_public_key").unwrap());
        // Seeds de référence appliqués
        let perms: i64 = conn
            .query_row("SELECT COUNT(*) FROM permissions", [], |r| r.get(0))
            .unwrap();
        assert!(perms >= 40, "permissions manquantes");
        let accounts: i64 = conn
            .query_row("SELECT COUNT(*) FROM accounting_accounts", [], |r| r.get(0))
            .unwrap();
        assert!(accounts >= 30, "plan comptable incomplet");
        let mobile_money_modes: Vec<String> = conn
            .prepare("SELECT code FROM payment_modes WHERE code IN ('mvola','airtel_money','orange_money') ORDER BY sort")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            mobile_money_modes,
            ["mvola", "airtel_money", "orange_money"]
        );
        let integrity = integrity_check(&conn).unwrap();
        assert_eq!(integrity, "ok");
    }

    #[test]
    fn test_mobile_money_provider_migration_updates_existing_databases() {
        let mut conn = open_memory().expect("migrate+seed");
        conn.execute(
            "DELETE FROM payment_modes WHERE code IN ('mvola','airtel_money','orange_money')",
            [],
        )
        .unwrap();
        conn.execute(
            "DELETE FROM schema_migrations WHERE version='0013_mobile_money_providers'",
            [],
        )
        .unwrap();

        migrate(&mut conn).expect("apply provider migration");

        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM payment_modes WHERE code IN ('mvola','airtel_money','orange_money')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 3);
    }

    #[test]
    fn demo_data_migration_removes_only_demo_records() {
        let mut conn = open_memory().expect("migrate+seed");
        conn.execute(
            "DELETE FROM schema_migrations WHERE version='0015_remove_demo_data'",
            [],
        )
        .unwrap();
        conn.execute_batch(
            "INSERT INTO warehouses (id, name) VALUES ('demo-wh', 'Demo'), ('real-wh', 'Real');
             INSERT INTO categories (id, name, created_at, updated_at) VALUES
               ('demo_c1', 'Épicerie', 'now', 'now'),
               ('real-category', 'Real category', 'now', 'now');
             INSERT INTO brands (id, name) VALUES
               ('demo_b1', 'Demo brand'), ('real-brand', 'Real brand');
             INSERT INTO suppliers (id, name, created_at, updated_at) VALUES
               ('demo_s1', 'Demo supplier', 'now', 'now'),
               ('real-supplier', 'Real supplier', 'now', 'now');
             INSERT INTO customers (id, name, created_at, updated_at) VALUES
               ('demo_cu1', 'Demo customer', 'now', 'now'),
               ('real-customer', 'Real customer', 'now', 'now');
             INSERT INTO products (id, name, category_id, brand_id, created_at, updated_at) VALUES
               ('demo_p1', 'Demo product', 'demo_c1', 'demo_b1', 'now', 'now'),
               ('demo_p2', 'Used demo product', 'demo_c1', 'demo_b1', 'now', 'now'),
               ('real-product', 'Real product', 'real-category', 'real-brand', 'now', 'now');
             INSERT INTO stock_levels (id, product_id, warehouse_id, quantity) VALUES
               ('demo_sl01', 'demo_p1', 'demo-wh', 1000),
               ('real-stock', 'real-product', 'real-wh', 1000);
             INSERT INTO product_barcodes (id, product_id, barcode, btype, is_primary) VALUES
               ('demo_bc1', 'demo_p1', '6001234000017', 'ean13', 1);
             INSERT INTO stock_lots (id, product_id, warehouse_id, lot_code, quantity, unit_cost, received_at) VALUES
               ('demo_l1', 'demo_p1', 'demo-wh', 'L-DEMO', 1000, 1, 'now');
             INSERT INTO stock_movements (id, product_id, warehouse_id, movement_type, quantity, occurred_at, created_at) VALUES
               ('demo_m01', 'demo_p1', 'demo-wh', 'initial', 1000, 'now', 'now'),
               ('real-movement', 'demo_p2', 'demo-wh', 'in', 1000, 'now', 'now');",
        )
        .unwrap();

        migrate(&mut conn).expect("remove old demo records");

        for (table, prefix) in [
            ("suppliers", "demo_s%"),
            ("customers", "demo_cu%"),
            ("categories", "demo_c%"),
            ("brands", "demo_b%"),
            ("stock_levels", "demo_sl%"),
            ("product_barcodes", "demo_bc%"),
            ("stock_lots", "demo_l%"),
            ("stock_movements", "demo_m%"),
        ] {
            let count: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE id LIKE ?1"),
                    [prefix],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 0, "demo rows remain in {table}");
        }
        let (removed_demo_product, retained_used_product): (i64, i64) = conn
            .query_row(
                "SELECT
                    (SELECT COUNT(*) FROM products WHERE id='demo_p1'),
                    (SELECT COUNT(*) FROM products WHERE id='demo_p2')",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(removed_demo_product, 0);
        assert_eq!(retained_used_product, 1);
        let detached_demo_references: (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT category_id, brand_id FROM products WHERE id='demo_p2'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(detached_demo_references, (None, None));
        let retained: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM products WHERE id='real-product'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(retained, 1);
        for (table, id) in [
            ("suppliers", "real-supplier"),
            ("customers", "real-customer"),
            ("categories", "real-category"),
            ("brands", "real-brand"),
            ("stock_levels", "real-stock"),
        ] {
            let count: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE id=?1"),
                    [id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 1, "non-demo row removed from {table}");
        }
    }

    #[test]
    fn test_pack_price_migration_converts_existing_pack_prices() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);",
        )
        .unwrap();
        for (version, sql) in MIGRATIONS.iter().take(6) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))",
                [version],
            )
            .unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch("ALTER TABLE products ADD COLUMN pack_price INTEGER;")
            .unwrap();
        conn.execute(
            "INSERT INTO products (id, name, cost_price, sale_price, promo_price, pack_size, created_at, updated_at)
             VALUES ('legacy-pack', 'Boisson', 6_000, 10_000, 9_000, 6, 'now', 'now')",
            [],
        )
        .unwrap();

        migrate(&mut conn).unwrap();

        let (cost, sale, promo, pack): (i64, i64, i64, i64) = conn
            .query_row(
                "SELECT cost_price, sale_price, promo_price, pack_price FROM products WHERE id='legacy-pack'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!((cost, sale, promo, pack), (1_000, 1_667, 1_500, 10_000));
    }
}

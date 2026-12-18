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
pub const DEMO_SEED: &str = include_str!("../../database/seeds/demo.sql");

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

/// Charge le seed de démonstration en remplaçant les jetons runtime.
/// Ne doit être appelé que sur demande explicite de l'utilisateur.
pub fn load_demo_seed(conn: &Connection, warehouse_id: &str, user_id: &str) -> CoreResult<()> {
    let now = crate::util::now_iso();
    let now_d45 = crate::util::add_days_iso(&now, 45);
    let now_d150 = crate::util::add_days_iso(&now, 150);
    let now_d20 = crate::util::add_days_iso(&now, 20);
    let now_d90 = crate::util::add_days_iso(&now, 90);
    let now_d7 = crate::util::add_days_iso(&now, 7);
    let now_d120 = crate::util::add_days_iso(&now, 120);
    let sql = DEMO_SEED
        .replace("{{WH}}", warehouse_id)
        .replace("{{U}}", user_id)
        .replace("{{NOW+45d}}", &now_d45)
        .replace("{{NOW+150d}}", &now_d150)
        .replace("{{NOW+20d}}", &now_d20)
        .replace("{{NOW+90d}}", &now_d90)
        .replace("{{NOW+7d}}", &now_d7)
        .replace("{{NOW+120d}}", &now_d120)
        .replace("{{NOW}}", &now);
    conn.execute_batch(&sql)?;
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

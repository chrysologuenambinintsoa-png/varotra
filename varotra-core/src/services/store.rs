//! Magasin : assistant de première configuration (5 étapes), informations, démarrage.

use crate::errors::{CoreError, CoreResult};
use crate::models::{SetupPayload, SetupResult, StoreInfo};
use crate::util;
use rusqlite::Connection;

fn row_to_store(r: &rusqlite::Row) -> rusqlite::Result<StoreInfo> {
    Ok(StoreInfo {
        id: r.get(0)?,
        name: r.get(1)?,
        legal_name: r.get(2)?,
        shop_type: r.get(3)?,
        address: r.get(4)?,
        city: r.get(5)?,
        region: r.get(6)?,
        country: r.get(7)?,
        phone: r.get(8)?,
        email: r.get(9)?,
        logo_path: r.get(10)?,
        nif: r.get(11)?,
        stat: r.get(12)?,
        rcs: r.get(13)?,
        other_legal: r.get(14)?,
        main_currency: r.get(15)?,
        timezone: r.get(16)?,
        date_format: r.get(17)?,
        number_format: r.get(18)?,
    })
}

pub fn get_store(conn: &Connection) -> CoreResult<Option<StoreInfo>> {
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM stores", [], |r| r.get(0))?;
    if exists == 0 {
        return Ok(None);
    }
    let store = conn.query_row(
        "SELECT id, name, legal_name, shop_type, address, city, region, country, phone, email,
                logo_path, nif, stat, rcs, other_legal, main_currency, timezone, date_format, number_format
         FROM stores LIMIT 1",
        [],
        row_to_store,
    )?;
    Ok(Some(store))
}

pub fn update_store(conn: &Connection, s: &StoreInfo) -> CoreResult<()> {
    if s.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du magasin requis".into()));
    }
    let n = conn.execute(
        "UPDATE stores SET name=?1, legal_name=?2, shop_type=?3, address=?4, city=?5, region=?6, country=?7,
             phone=?8, email=?9, logo_path=?10, nif=?11, stat=?12, rcs=?13, other_legal=?14,
             main_currency=?15, timezone=?16, date_format=?17, number_format=?18, updated_at=?19
         WHERE id=?20",
        rusqlite::params![
            s.name, s.legal_name, s.shop_type, s.address, s.city, s.region, s.country, s.phone, s.email,
            s.logo_path, s.nif, s.stat, s.rcs, s.other_legal, s.main_currency, s.timezone,
            s.date_format, s.number_format, util::now_iso(), s.id
        ],
    )?;
    if n == 0 {
        return Err(CoreError::NotFound("magasin".into()));
    }
    Ok(())
}

/// Compte par défaut de l'entrepôt et de la caisse créés à la configuration.
pub fn default_warehouse(conn: &Connection) -> CoreResult<String> {
    conn.query_row(
        "SELECT id FROM warehouses WHERE is_default=1 LIMIT 1",
        [],
        |r| r.get(0),
    )
    .map_err(|_| CoreError::NotFound("entrepôt par défaut".into()))
}

/// Termine l'assistant de configuration et persiste tout dans une transaction.
pub fn complete_setup(
    conn: &mut Connection,
    payload: &SetupPayload,
    _install_id: &str,
) -> CoreResult<SetupResult> {
    // Validations (hors transaction : échec propre sans écriture)
    if payload.shop.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du magasin requis".into()));
    }
    if payload.owner.full_name.trim().is_empty() {
        return Err(CoreError::Invalid("nom du propriétaire requis".into()));
    }
    if payload.admin.username.trim().len() < 3 {
        return Err(CoreError::Invalid(
            "identifiant administrateur : 3 caractères minimum".into(),
        ));
    }
    super::auth::validate_password_for_setup(&payload.admin.password)?;
    super::auth::validate_pin_for_setup(&payload.admin.pin)?;
    if payload.config.main_currency.is_empty() {
        return Err(CoreError::Invalid("devise principale requise".into()));
    }

    // Devises : principale + secondaires
    let main = payload.config.main_currency.clone();
    for c in &payload.config.secondary_currencies {
        super::settings::upsert_currency(
            conn,
            &super::settings::Currency {
                code: c.code.clone(),
                name: c.name.clone(),
                symbol: c.symbol.clone(),
                decimals: c.decimals,
                is_main: false,
                rate_to_main_scaled: c.rate_to_main_scaled,
                rate_updated_at: None,
                is_active: true,
            },
        )?;
    }

    // Taxes configurables
    let mut default_tax_id: Option<String> = None;
    for t in &payload.config.tax_rates {
        let id = super::settings::save_tax(
            conn,
            &super::settings::TaxRate {
                id: None,
                name: t.name.clone(),
                rate_bp: t.rate_bp,
                is_default: t.is_default,
                is_active: true,
            },
        )?;
        if t.is_default {
            default_tax_id = Some(id);
        }
    }
    if default_tax_id.is_none() {
        default_tax_id = Some("s_t_tva20".into());
    }

    let admin = super::auth::create_admin_account(conn, &payload.admin)?;
    let recovery_code = admin.recovery_code.clone();

    let tx = conn.transaction()?;
    let now = util::now_iso();
    let owner_id = util::new_id();
    tx.execute(
        "INSERT INTO owners (id, full_name, phone, address, email, identifier, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7)",
        rusqlite::params![
            owner_id,
            payload.owner.full_name,
            payload.owner.phone,
            payload.owner.address,
            payload.owner.email,
            payload.owner.identifier,
            now
        ],
    )?;

    let store_id = util::new_id();
    tx.execute(
        "INSERT INTO stores (id, owner_id, name, legal_name, shop_type, address, city, region, country,
             phone, email, logo_path, nif, stat, rcs, other_legal, main_currency, timezone, date_format,
             number_format, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?21)",
        rusqlite::params![
            store_id,
            owner_id,
            payload.shop.name,
            payload.shop.name.clone().as_str(),
            payload.shop.shop_type,
            payload.shop.address,
            payload.shop.city,
            payload.shop.region,
            payload.shop.country.as_deref().unwrap_or("Madagascar"),
            payload.shop.phone,
            payload.shop.email,
            payload.shop.logo_path,
            payload.shop.nif,
            payload.shop.stat,
            payload.shop.rcs,
            payload.shop.other_legal,
            main,
            payload.config.timezone,
            payload.config.date_format,
            payload.config.number_format,
            now
        ],
    )?;

    let warehouse_id = util::new_id();
    tx.execute(
        "INSERT INTO warehouses (id, code, name, location, is_default, is_active) VALUES (?1,'MAIN','Principal',NULL,1,1)",
        [&warehouse_id],
    )?;
    let register_id = util::new_id();
    tx.execute(
        "INSERT INTO cash_registers (id, name, location, is_active) VALUES (?1,'Caisse 1','Comptoir',1)",
        [&register_id],
    )?;

    // Paramètres dérivés de l'assistant
    let set = |key: &str, value: serde_json::Value| -> CoreResult<()> {
        tx.execute(
            "INSERT INTO application_settings (key, value, updated_at) VALUES (?1,?2,?3)
             ON CONFLICT(key) DO UPDATE SET value=?2, updated_at=?3",
            rusqlite::params![key, value.to_string(), now],
        )?;
        Ok(())
    };
    set("app.language", serde_json::json!(payload.config.language))?;
    set("app.timezone", serde_json::json!(payload.config.timezone))?;
    set(
        "app.ticket.format",
        serde_json::json!(payload.commerce.ticket_format),
    )?;
    set(
        "app.inventory.manage_weight",
        serde_json::json!(payload.commerce.manage_weight),
    )?;
    set(
        "app.inventory.manage_volume",
        serde_json::json!(payload.commerce.manage_volume),
    )?;
    set(
        "app.inventory.manage_lots",
        serde_json::json!(payload.commerce.manage_lots),
    )?;
    set(
        "app.inventory.manage_expiry",
        serde_json::json!(payload.commerce.manage_expiry),
    )?;
    set(
        "app.inventory.manage_drinks",
        serde_json::json!(payload.commerce.manage_drinks),
    )?;
    set(
        "app.inventory.manage_variants",
        serde_json::json!(payload.commerce.manage_variants),
    )?;
    set(
        "app.default_tax",
        serde_json::json!(default_tax_id.clone().unwrap_or_default()),
    )?;
    set("app.store_id", serde_json::json!(store_id))?;
    set("app.setup_done", serde_json::json!(true))?;

    // Exercice comptable courant ouvert
    let year = chrono::Utc::now().format("%Y");
    tx.execute(
        "INSERT OR IGNORE INTO accounting_periods (id, year, start_date, end_date, status)
         VALUES (?1,?2,?3,?4,'open')",
        rusqlite::params![
            util::new_id(),
            year.to_string(),
            format!("{year}-01-01"),
            format!("{year}-12-31")
        ],
    )?;

    tx.commit()?;

    // Données de démonstration : uniquement si demandé explicitement dans l'assistant
    if payload.load_demo {
        super::settings::install_id(conn)?;
        crate::db::load_demo_seed(conn, &warehouse_id, &admin.user_id)?;
    }

    crate::audit::log(
        conn,
        Some(&admin.user_id),
        Some(&payload.admin.username),
        "setup.completed",
        "system",
        Some("stores"),
        Some(&store_id),
        Some(&serde_json::json!({"store": payload.shop.name, "currency": main})),
    );

    Ok(SetupResult {
        store_id,
        admin_user_id: admin.user_id,
        recovery_code: Some(recovery_code),
    })
}

/// État de démarrage : configuration effectuée ? utilisateurs ? licence ? intégrité ?
pub fn boot_status(
    conn: &Connection,
    install_id: &str,
    app_version: &str,
) -> CoreResult<crate::models::BootStatus> {
    let setup_done: bool = conn
        .query_row(
            "SELECT value FROM application_settings WHERE key='app.setup_done'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|v| serde_json::from_str::<bool>(&v).ok())
        .unwrap_or(false);
    let has_users: bool = conn
        .query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0))
        .map(|n| n > 0)
        .unwrap_or(false);
    let license = crate::licensing::get_status(conn, install_id)?;
    let integrity = crate::db::integrity_check(conn)?;
    let db_version: String = conn
        .query_row(
            "SELECT COALESCE(MAX(version),'0') FROM schema_migrations",
            [],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "0".into());
    Ok(crate::models::BootStatus {
        setup_done,
        has_users,
        license_status: license,
        integrity,
        app_version: app_version.to_string(),
        db_version,
    })
}

/// Compte fictif d'attente pour les tests de couverture. (Jamais utilisé hors tests.)
#[cfg(test)]
pub fn _test_marker() {}

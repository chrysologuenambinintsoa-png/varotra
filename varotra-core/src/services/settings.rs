//! Paramètres applicatifs, devises, taxes, modes de paiement, unités.

use crate::errors::{CoreError, CoreResult};
use crate::util;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub fn get_all(conn: &Connection) -> CoreResult<Value> {
    let mut stmt = conn.prepare("SELECT key, value FROM application_settings")?;
    let mut map = serde_json::Map::new();
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1).unwrap_or_default(),
        ))
    })?;
    for row in rows {
        let (k, v) = row?;
        let parsed: Value = serde_json::from_str(&v).unwrap_or(Value::String(v));
        map.insert(k, parsed);
    }
    Ok(Value::Object(map))
}

pub fn set_setting(conn: &Connection, key: &str, value: &Value) -> CoreResult<()> {
    let now = util::now_iso();
    let json = serde_json::to_string(value).map_err(crate::models::map_serde_err)?;
    conn.execute(
        "INSERT INTO application_settings (key, value, updated_at) VALUES (?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value=?2, updated_at=?3",
        rusqlite::params![key, json, now],
    )?;
    Ok(())
}

pub fn set_many(conn: &Connection, values: &Value) -> CoreResult<()> {
    if let Value::Object(map) = values {
        for (k, v) in map {
            set_setting(conn, k, v)?;
        }
        Ok(())
    } else {
        Err(CoreError::Invalid("objet JSON attendu".into()))
    }
}

/// Identifiant d'installation (créé au premier appel).
pub fn install_id(conn: &Connection) -> CoreResult<String> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT value FROM app_meta WHERE key='install_id'",
            [],
            |r| r.get(0),
        )
        .ok();
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = util::new_id();
    conn.execute(
        "INSERT INTO app_meta (key, value) VALUES ('install_id', ?1)",
        [&id],
    )?;
    Ok(id)
}

// ---------------------------------------------------------------------------
// Devises
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Currency {
    pub code: String,
    pub name: String,
    pub symbol: String,
    pub decimals: i64,
    pub is_main: bool,
    pub rate_to_main_scaled: i64,
    pub rate_updated_at: Option<String>,
    pub is_active: bool,
}

pub fn list_currencies(conn: &Connection) -> CoreResult<Vec<Currency>> {
    let mut stmt = conn.prepare(
        "SELECT code, name, symbol, decimals, is_main, rate_to_main, rate_updated_at, is_active
         FROM currencies WHERE is_active=1 ORDER BY is_main DESC, code",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Currency {
                code: r.get(0)?,
                name: r.get(1)?,
                symbol: r.get(2)?,
                decimals: r.get(3)?,
                is_main: r.get::<_, i64>(4)? != 0,
                rate_to_main_scaled: r.get(5)?,
                rate_updated_at: r.get(6)?,
                is_active: r.get::<_, i64>(7)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn upsert_currency(conn: &Connection, cur: &Currency) -> CoreResult<()> {
    if cur.code.len() != 3 || !cur.code.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err(CoreError::Invalid(
            "code devise : 3 lettres attendues".into(),
        ));
    }
    if cur.rate_to_main_scaled <= 0 {
        return Err(CoreError::Invalid(
            "taux de change : valeur positive attendue".into(),
        ));
    }
    let now = util::now_iso();
    conn.execute(
        "INSERT INTO currencies (code, name, symbol, decimals, is_main, rate_to_main, rate_updated_at, is_active)
         VALUES (?1,?2,?3,?4,0,?5,?6,1)
         ON CONFLICT(code) DO UPDATE SET name=?2, symbol=?3, decimals=?4, rate_to_main=?5, rate_updated_at=?6",
        rusqlite::params![cur.code, cur.name, cur.symbol, cur.decimals, cur.rate_to_main_scaled, now],
    )?;
    conn.execute(
        "INSERT INTO exchange_rates (id, currency_code, rate_scaled, source, applied_at)
         VALUES (?1,?2,?3,'manual',?4)",
        rusqlite::params![util::new_id(), cur.code, cur.rate_to_main_scaled, now],
    )?;
    Ok(())
}

pub fn set_main_currency(conn: &Connection, code: &str) -> CoreResult<()> {
    conn.execute("UPDATE currencies SET is_main=0", [])?;
    let updated = conn.execute("UPDATE currencies SET is_main=1 WHERE code=?1", [code])?;
    if updated == 0 {
        return Err(CoreError::NotFound(format!("devise {code}")));
    }
    Ok(())
}

pub fn list_exchange_rates(conn: &Connection, code: &str) -> CoreResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT rate_scaled, source, applied_at FROM exchange_rates
         WHERE currency_code=?1 ORDER BY applied_at DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([code], |r| {
            Ok(serde_json::json!({
                "rateScaled": r.get::<_, i64>(0)?,
                "source": r.get::<_, String>(1)?,
                "appliedAt": r.get::<_, String>(2)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Value::Array(rows))
}

// ---------------------------------------------------------------------------
// Taxes, modes de paiement, catégories de dépenses, unités
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxRate {
    pub id: Option<String>,
    pub name: String,
    pub rate_bp: i64,
    pub is_default: bool,
    pub is_active: bool,
}

pub fn list_taxes(conn: &Connection) -> CoreResult<Vec<TaxRate>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, rate_bp, is_default, is_active FROM tax_rates WHERE is_active=1",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(TaxRate {
                id: Some(r.get(0)?),
                name: r.get(1)?,
                rate_bp: r.get(2)?,
                is_default: r.get::<_, i64>(3)? != 0,
                is_active: r.get::<_, i64>(4)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_tax(conn: &Connection, tax: &TaxRate) -> CoreResult<String> {
    if tax.rate_bp < 0 || tax.rate_bp > 10_000 {
        return Err(CoreError::Invalid("taux : entre 0 et 100 %".into()));
    }
    if let Some(id) = &tax.id {
        conn.execute(
            "UPDATE tax_rates SET name=?1, rate_bp=?2 WHERE id=?3",
            rusqlite::params![tax.name, tax.rate_bp, id],
        )?;
        Ok(id.clone())
    } else {
        let id = util::new_id();
        conn.execute(
            "INSERT INTO tax_rates (id, name, rate_bp, is_default, is_active) VALUES (?1,?2,?3,?4,1)",
            rusqlite::params![id, tax.name, tax.rate_bp, tax.is_default as i64],
        )?;
        Ok(id)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentMode {
    pub id: Option<String>,
    pub code: String,
    pub name: String,
    pub requires_ref: bool,
    pub is_cash_like: bool,
    pub is_active: bool,
}

pub fn list_payment_modes(conn: &Connection) -> CoreResult<Vec<PaymentMode>> {
    let mut stmt = conn.prepare(
        "SELECT id, code, name, requires_ref, is_cash_like, is_active FROM payment_modes WHERE is_active=1 ORDER BY sort",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(PaymentMode {
                id: Some(r.get(0)?),
                code: r.get(1)?,
                name: r.get(2)?,
                requires_ref: r.get::<_, i64>(3)? != 0,
                is_cash_like: r.get::<_, i64>(4)? != 0,
                is_active: r.get::<_, i64>(5)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_payment_mode(conn: &Connection, mode: &PaymentMode) -> CoreResult<String> {
    let id = match &mode.id {
        Some(id) => {
            conn.execute(
                "UPDATE payment_modes SET name=?1, requires_ref=?2, is_cash_like=?3 WHERE id=?4",
                rusqlite::params![
                    mode.name,
                    mode.requires_ref as i64,
                    mode.is_cash_like as i64,
                    id,
                ],
            )?;
            id.clone()
        }
        None => {
            let id = util::new_id();
            let sort: i64 = conn.query_row(
                "SELECT COALESCE(MAX(sort),0)+1 FROM payment_modes",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO payment_modes (id, code, name, requires_ref, is_cash_like, sort, is_active)
                 VALUES (?1,?2,?3,?4,?5,?6,1)",
                rusqlite::params![id, mode.code.to_lowercase(), mode.name, mode.requires_ref as i64, mode.is_cash_like as i64, sort],
            )?;
            id
        }
    };
    Ok(id)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseCategory {
    pub id: Option<String>,
    pub code: Option<String>,
    pub name: String,
}

pub fn list_expense_categories(conn: &Connection) -> CoreResult<Vec<ExpenseCategory>> {
    let mut stmt = conn
        .prepare("SELECT id, code, name FROM expense_categories WHERE is_active=1 ORDER BY sort")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ExpenseCategory {
                id: Some(r.get(0)?),
                code: r.get(1)?,
                name: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_expense_category(conn: &Connection, cat: &ExpenseCategory) -> CoreResult<String> {
    if cat.name.trim().is_empty() {
        return Err(CoreError::Invalid("nom de catégorie requis".into()));
    }
    let id = match &cat.id {
        Some(id) => {
            conn.execute(
                "UPDATE expense_categories SET name=?1 WHERE id=?2",
                rusqlite::params![cat.name, id],
            )?;
            id.clone()
        }
        None => {
            let id = util::new_id();
            let sort: i64 = conn.query_row(
                "SELECT COALESCE(MAX(sort),0)+1 FROM expense_categories",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO expense_categories (id, code, name, sort, is_active) VALUES (?1,?2,?3,?4,1)",
                rusqlite::params![id, cat.code, cat.name, sort],
            )?;
            id
        }
    };
    Ok(id)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Unit {
    pub id: Option<String>,
    pub code: String,
    pub name: String,
    pub kind: String,
    pub decimals: i64,
}

pub fn list_units(conn: &Connection) -> CoreResult<Vec<Unit>> {
    let mut stmt = conn.prepare(
        "SELECT id, code, name, kind, decimals FROM units WHERE is_active=1 ORDER BY is_system DESC, code",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Unit {
                id: Some(r.get(0)?),
                code: r.get(1)?,
                name: r.get(2)?,
                kind: r.get(3)?,
                decimals: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_unit(conn: &Connection, unit: &Unit) -> CoreResult<String> {
    if unit.code.trim().is_empty() {
        return Err(CoreError::Invalid("code d'unité requis".into()));
    }
    let id = match &unit.id {
        Some(id) => {
            conn.execute(
                "UPDATE units SET code=?1, name=?2, kind=?3, decimals=?4 WHERE id=?5",
                rusqlite::params![unit.code, unit.name, unit.kind, unit.decimals, id],
            )?;
            id.clone()
        }
        None => {
            let id = util::new_id();
            conn.execute(
                "INSERT INTO units (id, code, name, kind, decimals, is_system, is_active)
                 VALUES (?1,?2,?3,?4,?5,0,1)",
                rusqlite::params![id, unit.code, unit.name, unit.kind, unit.decimals],
            )?;
            id
        }
    };
    Ok(id)
}

/// Conversion entre unités compatibles (facteur ×1e6, sens direct ou inverse).
pub fn convert_quantity(
    conn: &Connection,
    qty_milli: i64,
    from_unit: &str,
    to_unit: &str,
) -> CoreResult<i64> {
    if from_unit == to_unit {
        return Ok(qty_milli);
    }
    let factor: Option<i64> = conn
        .query_row(
            "SELECT factor_scaled FROM unit_conversions uc
             JOIN units u1 ON u1.id=uc.from_unit_id JOIN units u2 ON u2.id=uc.to_unit_id
             WHERE u1.code=?1 AND u2.code=?2",
            rusqlite::params![from_unit, to_unit],
            |r| r.get(0),
        )
        .ok();
    match factor {
        Some(f) => Ok(crate::money::div_round_half_up(qty_milli * f, 1_000_000)),
        None => {
            // sens inverse
            let inv: Option<i64> = conn
                .query_row(
                    "SELECT factor_scaled FROM unit_conversions uc
                     JOIN units u1 ON u1.id=uc.from_unit_id JOIN units u2 ON u2.id=uc.to_unit_id
                     WHERE u1.code=?2 AND u2.code=?1",
                    rusqlite::params![from_unit, to_unit],
                    |r| r.get(0),
                )
                .ok();
            match inv {
                Some(f) if f > 0 => Ok(crate::money::div_round_half_up(qty_milli * 1_000_000, f)),
                _ => Err(CoreError::Invalid(format!(
                    "pas de conversion définie entre {from_unit} et {to_unit}"
                ))),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn unit_form_payload_includes_required_decimals() {
        let unit: Unit = serde_json::from_value(serde_json::json!({
            "id": null, "code": "PCS", "name": "Pièce", "kind": "piece", "decimals": 0
        }))
        .unwrap();
        let conn = open_memory().unwrap();

        assert_eq!(
            save_unit(&conn, &unit).unwrap(),
            conn.query_row("SELECT id FROM units WHERE code='PCS'", [], |row| row
                .get::<_, String>(0),)
                .unwrap()
        );
    }

}

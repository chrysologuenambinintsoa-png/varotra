//! Utilitaires : identifiants, horodatage ISO-8601 UTC, dates.

use chrono::{Datelike, NaiveDate, Utc};
use rusqlite::Connection;

pub fn now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn now_date() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Date locale simplifiée : la base stocke tout en UTC ISO ; l'interface
/// applique le fuseau du magasin à l'affichage. Ici on retourne la date UTC du jour.
pub fn today() -> String {
    now_date()
}

pub fn date_of(iso: &str) -> String {
    iso.get(0..10).unwrap_or("").to_string()
}

/// Décalage de N jours sur une date ISO (yyyy-mm-dd).
pub fn add_days(date: &str, days: i64) -> String {
    if let Ok(d) = NaiveDate::parse_from_str(date, "%Y-%m-%d") {
        return (d + chrono::Duration::days(days))
            .format("%Y-%m-%d")
            .to_string();
    }
    date.to_string()
}

/// Décalage de N jours sur un horodatage ISO complet.
pub fn add_days_iso(iso: &str, days: i64) -> String {
    let base = iso.get(0..10).unwrap_or("").to_string();
    let shifted = add_days(&base, days);
    let mut out = shifted;
    if iso.len() > 10 {
        out.push_str(&iso[10..]);
    }
    out
}

/// Génère un numéro de document séquentiel : PREFIX-YYYY-000123.
/// La séquence est transactionnelle (row UPDATE avec +1 atomique).
pub fn next_sequence(
    conn: &Connection,
    store_id: &str,
    doc_type: &str,
    prefix: &str,
) -> rusqlite::Result<(String, i64)> {
    let year = Utc::now().year();
    let row = conn.query_row(
        "SELECT id, next_number FROM sequences WHERE store_id=?1 AND doc_type=?2 AND year=?3",
        rusqlite::params![store_id, doc_type, year],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
    );
    let (seq_id, num) = match row {
        Ok((id, n)) => {
            conn.execute(
                "UPDATE sequences SET next_number=next_number+1 WHERE id=?1",
                [&id],
            )?;
            (id, n)
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            let id = new_id();
            conn.execute(
                "INSERT INTO sequences (id, store_id, doc_type, year, prefix, next_number) VALUES (?1,?2,?3,?4,?5,2)",
                rusqlite::params![id, store_id, doc_type, year, prefix],
            )?;
            (id, 1)
        }
        Err(e) => return Err(e),
    };
    let _ = seq_id;
    Ok((format!("{}-{}-{:06}", prefix, year, num), num))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_add_days() {
        assert_eq!(add_days("2026-01-31", 1), "2026-02-01");
        assert_eq!(add_days("2026-12-31", 1), "2027-01-01");
        assert_eq!(add_days("2026-03-01", -1), "2026-02-28");
    }
}

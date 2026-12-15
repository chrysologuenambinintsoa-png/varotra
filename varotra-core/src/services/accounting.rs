//! Comptabilité intégrée : génération automatique des écritures depuis les
//! événements commerciaux, validation, contre-passation, grand livre, balance,
//! résultat simplifié, TVA, clôture de période.
//!
//! Choix méthodologique (documenté dans docs/TECHNICAL.md) : comptabilité des
//! achats adaptée au commerce de détail — les achats sont enregistrés en 601
//! (charges), le stock est suivi opérationnellement (FIFO/CUMP) et les ventes
//! créditées en 701. Le plan comptable est entièrement configurable.

use crate::errors::{CoreError, CoreResult};
use crate::models::EntryLine;
use crate::util;
use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};

fn year_of(date: &str) -> String {
    date.get(0..4).unwrap_or("").to_string()
}

fn check_period_open(tx: &Connection, date: &str) -> CoreResult<()> {
    let year = year_of(date);
    let status: Option<String> = tx
        .query_row(
            "SELECT status FROM accounting_periods WHERE year=?1",
            [&year],
            |r| r.get(0),
        )
        .ok();
    if status.as_deref() == Some("closed") {
        return Err(CoreError::PeriodClosed(date.into()));
    }
    Ok(())
}

fn account_id(tx: &Connection, code: &str) -> CoreResult<String> {
    tx.query_row(
        "SELECT id FROM accounting_accounts WHERE code=?1",
        [code],
        |r| r.get(0),
    )
    .map_err(|_| {
        CoreError::NotFound(format!(
            "compte comptable {code} — vérifiez le plan comptable"
        ))
    })
}

/// Génère et enregistre une écriture équilibrée (débits = crédits), validée.
/// Origine toujours identifiable (origin_type + origin_id).
#[allow(clippy::too_many_arguments)]
pub fn post_entry(
    tx: &Transaction,
    store_id: &str,
    journal_id: &str,
    entry_date: &str,
    reference: Option<String>,
    memo: Option<String>,
    origin_type: &str,
    origin_id: Option<&str>,
    lines: Vec<EntryLine>,
    user_id: &str,
) -> CoreResult<String> {
    check_period_open(tx, entry_date)?;
    let total_debit: i64 = lines.iter().map(|l| l.debit).sum();
    let total_credit: i64 = lines.iter().map(|l| l.credit).sum();
    if total_debit == 0 && total_credit == 0 {
        return Err(CoreError::Invalid("écriture nulle refusée".into()));
    }
    if total_debit != total_credit {
        return Err(CoreError::Invalid(format!(
            "écriture déséquilibrée : débit {} ≠ crédit {}",
            money_format(total_debit),
            money_format(total_credit)
        )));
    }
    let (entry_no, _) = util::next_sequence(tx, store_id, "entry", "ECR")?;
    let entry_id = util::new_id();
    let now = util::now_iso();
    tx.execute(
        "INSERT INTO accounting_entries (id, entry_no, journal_id, entry_date, reference, memo, origin_type,
             origin_id, status, amount_debit, amount_credit, created_by, created_at, validated_by, validated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'validated',?9,?9,?10,?11,?10,?11)",
        rusqlite::params![entry_id, entry_no, journal_id, entry_date, reference, memo, origin_type, origin_id, total_debit, user_id, now],
    )?;
    for (i, line) in lines.iter().enumerate() {
        tx.execute(
            "INSERT INTO accounting_entry_lines (id, entry_id, line_no, account_id, debit, credit, label)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![util::new_id(), entry_id, i + 1, account_id(tx, &line.account_code)?, line.debit, line.credit, line.label],
        )?;
    }
    Ok(entry_id)
}

fn money_format(minor: i64) -> String {
    crate::money::format_minor(minor, 0)
}

/// Saisie manuelle : créée en brouillon, validée explicitement (permission comptable).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualEntryInput {
    pub journal_id: String,
    pub entry_date: String,
    pub reference: Option<String>,
    pub memo: Option<String>,
    pub lines: Vec<ManualLine>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualLine {
    pub account_code: String,
    pub debit: i64,
    pub credit: i64,
    pub label: Option<String>,
}

pub fn create_manual_entry(
    conn: &mut Connection,
    store_id: &str,
    input: &ManualEntryInput,
    user_id: &str,
) -> CoreResult<String> {
    let lines: Vec<EntryLine> = input
        .lines
        .iter()
        .map(|l| EntryLine {
            account_code: l.account_code.clone(),
            debit: l.debit,
            credit: l.credit,
            label: l.label.clone().unwrap_or_default(),
        })
        .collect();
    let tx = conn.transaction()?;
    check_period_open(&tx, &input.entry_date)?;
    let total_debit: i64 = lines.iter().map(|l| l.debit).sum();
    let total_credit: i64 = lines.iter().map(|l| l.credit).sum();
    if total_debit == 0 && total_credit == 0 {
        return Err(CoreError::Invalid("écriture nulle refusée".into()));
    }
    if total_debit != total_credit {
        return Err(CoreError::Invalid(
            "écriture déséquilibrée : le total débit doit égaler le total crédit".into(),
        ));
    }
    let (entry_no, _) = util::next_sequence(&tx, store_id, "entry", "ECR")?;
    let entry_id = util::new_id();
    tx.execute(
        "INSERT INTO accounting_entries (id, entry_no, journal_id, entry_date, reference, memo, origin_type,
             status, amount_debit, amount_credit, created_by, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,'manual','draft',?7,?7,?8,?9)",
        rusqlite::params![entry_id, entry_no, input.journal_id, input.entry_date, input.reference, input.memo, total_debit, user_id, util::now_iso()],
    )?;
    for (i, line) in lines.iter().enumerate() {
        tx.execute(
            "INSERT INTO accounting_entry_lines (id, entry_id, line_no, account_id, debit, credit, label)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![util::new_id(), entry_id, i + 1, account_id(&tx, &line.account_code)?, line.debit, line.credit, line.label],
        )?;
    }
    tx.commit()?;
    Ok(entry_id)
}

/// Valide une écriture en brouillon (fige l'écriture).
pub fn validate_entry(conn: &Connection, user_id: &str, entry_id: &str) -> CoreResult<()> {
    let status: String = conn
        .query_row(
            "SELECT status FROM accounting_entries WHERE id=?1",
            [entry_id],
            |r| r.get(0),
        )
        .map_err(|_| CoreError::NotFound("écriture".into()))?;
    if status != "draft" {
        return Err(CoreError::Conflict("écriture déjà validée".into()));
    }
    conn.execute(
        "UPDATE accounting_entries SET status='validated', validated_by=?1, validated_at=?2 WHERE id=?3",
        rusqlite::params![user_id, util::now_iso(), entry_id],
    )?;
    Ok(())
}

/// Contre-passation : crée une écriture miroir validée et marque l'original « reversed ».
/// L'écriture d'origine n'est JAMAIS modifiée silencieusement.
pub fn reverse_entry(
    conn: &mut Connection,
    store_id: &str,
    user_id: &str,
    entry_id: &str,
) -> CoreResult<String> {
    let (status, journal, date, reference, memo): (String, String, String, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT status, journal_id, entry_date, reference, memo FROM accounting_entries WHERE id=?1",
            [entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| CoreError::NotFound("écriture".into()))?;
    if status != "validated" {
        return Err(CoreError::Conflict(
            "seule une écriture validée peut être contre-passée".into(),
        ));
    }
    let tx = conn.transaction()?;
    let mut lines: Vec<EntryLine> = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT a.code, l.debit, l.credit, l.label FROM accounting_entry_lines l
             JOIN accounting_accounts a ON a.id=l.account_id WHERE l.entry_id=?1 ORDER BY l.line_no",
        )?;
        let rows = stmt
            .query_map([entry_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>();
        for (code, debit, credit, label) in rows {
            lines.push(EntryLine {
                account_code: code,
                debit: credit,
                credit: debit,
                label,
            });
        }
    }
    let reversal_id = post_entry(
        &tx,
        store_id,
        &journal,
        &date,
        reference.map(|r| format!("{r}-REV")),
        memo.map(|m| format!("Contre-passation : {m}")),
        "reversal",
        Some(entry_id),
        lines,
        user_id,
    )?;
    tx.execute(
        "UPDATE accounting_entries SET status='reversed' WHERE id=?1",
        [entry_id],
    )?;
    tx.execute(
        "UPDATE accounting_entries SET reversal_of=?1 WHERE id=?2",
        rusqlite::params![entry_id, reversal_id],
    )?;
    tx.commit()?;
    Ok(reversal_id)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryRow {
    pub id: String,
    pub entry_no: String,
    pub journal_id: String,
    pub journal_code: Option<String>,
    pub entry_date: String,
    pub reference: Option<String>,
    pub memo: Option<String>,
    pub origin_type: String,
    pub origin_id: Option<String>,
    pub status: String,
    pub amount: i64,
    pub lines: Vec<EntryLineRow>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryLineRow {
    pub account_code: String,
    pub account_name: String,
    pub debit: i64,
    pub credit: i64,
    pub label: Option<String>,
}

pub fn list_entries(
    conn: &Connection,
    from: &str,
    to: &str,
    journal_id: Option<&str>,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<EntryRow>> {
    let mut where_sql = String::from("e.entry_date>=?1 AND e.entry_date<=?2");
    if journal_id.is_some() {
        where_sql.push_str(" AND e.journal_id=?3");
    }
    let count_sql = format!(
        "SELECT COUNT(*) FROM accounting_entries e WHERE {}",
        where_sql
    );
    let total: i64 = if let Some(journal_id) = journal_id {
        conn.query_row(&count_sql, rusqlite::params![from, to, journal_id], |r| {
            r.get(0)
        })?
    } else {
        conn.query_row(&count_sql, rusqlite::params![from, to], |r| r.get(0))?
    };
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(&format!(
        "SELECT e.id, e.entry_no, e.journal_id, j.code, e.entry_date, e.reference, e.memo, e.origin_type,
                e.origin_id, e.status, e.amount_debit
         FROM accounting_entries e LEFT JOIN accounting_journals j ON j.id=e.journal_id
         WHERE {} ORDER BY e.entry_date DESC, e.entry_no DESC LIMIT ?{} OFFSET ?{}",
        where_sql,
        if journal_id.is_some() { 4 } else { 3 },
        if journal_id.is_some() { 5 } else { 4 }
    ))?;
    let offset = (page.max(1) - 1) * page_size;
    let mut items = Vec::new();
    let map = |r: &rusqlite::Row| -> rusqlite::Result<EntryRow> {
        Ok(EntryRow {
            id: r.get(0)?,
            entry_no: r.get(1)?,
            journal_id: r.get(2)?,
            journal_code: r.get(3)?,
            entry_date: r.get(4)?,
            reference: r.get(5)?,
            memo: r.get(6)?,
            origin_type: r.get(7)?,
            origin_id: r.get(8)?,
            status: r.get(9)?,
            amount: r.get(10)?,
            lines: vec![],
        })
    };
    let rows = if let Some(jrn) = journal_id {
        stmt.query_map(rusqlite::params![from, to, jrn, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>()
    } else {
        stmt.query_map(rusqlite::params![from, to, page_size, offset], map)?
            .filter_map(|x| x.ok())
            .collect::<Vec<_>>()
    };
    for mut entry in rows {
        let mut ls = conn.prepare(
            "SELECT a.code, a.name, l.debit, l.credit, l.label FROM accounting_entry_lines l
             JOIN accounting_accounts a ON a.id=l.account_id WHERE l.entry_id=?1 ORDER BY l.line_no",
        )?;
        entry.lines = ls
            .query_map([&entry.id], |r| {
                Ok(EntryLineRow {
                    account_code: r.get(0)?,
                    account_name: r.get(1)?,
                    debit: r.get(2)?,
                    credit: r.get(3)?,
                    label: r.get(4)?,
                })
            })?
            .filter_map(|x| x.ok())
            .collect();
        items.push(entry);
    }
    Ok(crate::models::Page::new(items, total, page, page_size))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialBalanceRow {
    pub account_code: String,
    pub account_name: String,
    pub acc_type: String,
    pub debit: i64,
    pub credit: i64,
    pub balance: i64, // positif = débit
}

/// Balance générale des comptes sur une période.
pub fn trial_balance(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<TrialBalanceRow>> {
    let mut stmt = conn.prepare(
        "SELECT a.code, a.name, a.acc_type, COALESCE(SUM(l.debit),0), COALESCE(SUM(l.credit),0)
         FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE e.entry_date>=?1 AND e.entry_date<=?2
         GROUP BY a.id, a.code, a.name, a.acc_type, a.class
         ORDER BY a.code",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![from, to], |r| {
            let (code, name, acc_type, debit, credit): (String, String, String, i64, i64) =
                (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
            Ok(TrialBalanceRow {
                account_code: code,
                account_name: name,
                acc_type,
                debit,
                credit,
                balance: debit - credit,
            })
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Position des comptes de bilan à la date choisie, toutes écritures validées confondues.
pub fn accounting_position(conn: &Connection, as_of: &str) -> CoreResult<Vec<TrialBalanceRow>> {
    let mut stmt = conn.prepare(
        "SELECT a.code, a.name, a.acc_type, COALESCE(SUM(l.debit),0), COALESCE(SUM(l.credit),0)
         FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE e.entry_date<=?1 AND a.acc_type IN ('asset','liability','equity')
         GROUP BY a.id, a.code, a.name, a.acc_type, a.class
         ORDER BY a.code",
    )?;
    let rows = stmt
        .query_map([as_of], |r| {
            let (code, name, acc_type, debit, credit): (String, String, String, i64, i64) =
                (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
            Ok(TrialBalanceRow {
                account_code: code,
                account_name: name,
                acc_type,
                debit,
                credit,
                balance: debit - credit,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Grand livre d'un compte avec solde progressif.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerRow {
    pub date: String,
    pub entry_no: String,
    pub reference: Option<String>,
    pub label: Option<String>,
    pub debit: i64,
    pub credit: i64,
    pub balance: i64,
}

pub fn ledger(
    conn: &Connection,
    account_code: &str,
    from: &str,
    to: &str,
) -> CoreResult<Vec<LedgerRow>> {
    let mut balance: i64 = conn.query_row(
        "SELECT COALESCE(SUM(l.debit - l.credit),0)
         FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE a.code=?1 AND e.entry_date<?2",
        rusqlite::params![account_code, from],
        |r| r.get(0),
    )?;
    let mut stmt = conn.prepare(
        "SELECT e.entry_date, e.entry_no, e.reference, l.label, l.debit, l.credit
         FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE a.code=?1 AND e.entry_date>=?2 AND e.entry_date<=?3
         ORDER BY e.entry_date, e.entry_no",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![account_code, from, to], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })?
        .filter_map(|x| x.ok());
    let mut out = Vec::new();
    for (date, entry_no, reference, label, debit, credit) in rows {
        balance += debit - credit;
        out.push(LedgerRow {
            date,
            entry_no,
            reference,
            label,
            debit,
            credit,
            balance,
        });
    }
    Ok(out)
}

/// Résultat simplifié : produits (classe 7) − charges (classe 6) sur la période.
pub fn income_statement(conn: &Connection, from: &str, to: &str) -> CoreResult<serde_json::Value> {
    let mut stmt = conn.prepare(
        "SELECT a.acc_type,
                COALESCE(SUM(CASE WHEN a.acc_type='revenue' THEN l.credit - l.debit ELSE l.debit - l.credit END),0)
         FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE e.entry_date>=?1 AND e.entry_date<=?2 AND a.acc_type IN ('revenue','expense')
         GROUP BY a.acc_type",
    )?;
    let mut revenue = 0i64;
    let mut expense = 0i64;
    let rows = stmt
        .query_map(rusqlite::params![from, to], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .filter_map(|x| x.ok());
    for (acc_type, net) in rows {
        match acc_type.as_str() {
            "revenue" => revenue += net,
            "expense" => expense += net,
            _ => {}
        }
    }
    Ok(serde_json::json!({
        "revenues": revenue,
        "expenses": expense,
        "result": revenue - expense
    }))
}

/// État de TVA sur la période : collectée (4431 crédits) − récupérable (4452 débits).
pub fn vat_report(conn: &Connection, from: &str, to: &str) -> CoreResult<serde_json::Value> {
    let collected: i64 = conn.query_row(
        "SELECT COALESCE(SUM(l.credit - l.debit),0) FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE a.code='4431' AND e.entry_date>=?1 AND e.entry_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    let recoverable: i64 = conn.query_row(
        "SELECT COALESCE(SUM(l.debit - l.credit),0) FROM accounting_entry_lines l
         JOIN accounting_entries e ON e.id=l.entry_id AND e.status='validated'
         JOIN accounting_accounts a ON a.id=l.account_id
         WHERE a.code='4452' AND e.entry_date>=?1 AND e.entry_date<=?2",
        rusqlite::params![from, to],
        |r| r.get(0),
    )?;
    Ok(serde_json::json!({
        "collected": collected,
        "recoverable": recoverable,
        "due": collected - recoverable
    }))
}

pub fn list_journals(conn: &Connection) -> CoreResult<serde_json::Value> {
    let mut stmt =
        conn.prepare("SELECT id, code, name, jtype FROM accounting_journals ORDER BY code")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "code": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "type": r.get::<_, String>(3)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(rows))
}

pub fn list_accounts(conn: &Connection) -> CoreResult<serde_json::Value> {
    let mut stmt = conn.prepare(
        "SELECT code, name, class, acc_type, is_system, is_active FROM accounting_accounts ORDER BY code",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "code": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "class": r.get::<_, i64>(2)?,
                "type": r.get::<_, String>(3)?,
                "isSystem": r.get::<_, i64>(4)? != 0,
                "isActive": r.get::<_, i64>(5)? != 0,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(rows))
}

/// Clôture de période : bloque toute écriture future dans l'exercice clos.
pub fn close_period(conn: &Connection, year: i64, user_id: &str) -> CoreResult<()> {
    let open_drafts: i64 = conn.query_row(
        "SELECT COUNT(*) FROM accounting_entries e
         WHERE status='draft' AND SUBSTR(e.entry_date,1,4)=?1",
        [&year.to_string()],
        |r| r.get(0),
    )?;
    if open_drafts > 0 {
        return Err(CoreError::Conflict(format!(
            "{} écritures en brouillon à valider avant clôture",
            open_drafts
        )));
    }
    conn.execute(
        "UPDATE accounting_periods SET status='closed', closed_at=?1, closed_by=?2 WHERE year=?3",
        rusqlite::params![util::now_iso(), user_id, year],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_memory;

    #[test]
    fn list_entries_without_journal_filter() {
        let conn = open_memory().unwrap();

        let page = list_entries(&conn, "2026-01-01", "2026-12-31", None, 1, 25).unwrap();

        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
    }

    fn insert_validated_entry(
        conn: &Connection,
        id: &str,
        date: &str,
        debit_code: &str,
        credit_code: &str,
        amount: i64,
    ) {
        conn.execute(
            "INSERT INTO accounting_entries (id, entry_no, journal_id, entry_date, origin_type, status, amount_debit, amount_credit, created_at)
             VALUES (?1, ?1, 's_j_vte', ?2, 'manual', 'validated', ?3, ?3, ?2)",
            rusqlite::params![id, date, amount],
        )
        .unwrap();
        for (line_no, code, debit, credit) in
            [(1, debit_code, amount, 0), (2, credit_code, 0, amount)]
        {
            conn.execute(
                "INSERT INTO accounting_entry_lines (id, entry_id, line_no, account_id, debit, credit)
                 VALUES (?1, ?2, ?3, (SELECT id FROM accounting_accounts WHERE code=?4), ?5, ?6)",
                rusqlite::params![format!("{id}-{line_no}"), id, line_no, code, debit, credit],
            )
            .unwrap();
        }
    }

    #[test]
    fn accounting_position_includes_opening_balances_and_excludes_future_entries() {
        let conn = open_memory().unwrap();
        insert_validated_entry(&conn, "opening", "2025-12-31", "571", "701", 100);
        insert_validated_entry(&conn, "current", "2026-01-03", "571", "701", 25);
        insert_validated_entry(&conn, "future", "2026-01-06", "571", "701", 50);

        let position = accounting_position(&conn, "2026-01-05").unwrap();
        let cash = position
            .iter()
            .find(|row| row.account_code == "571")
            .unwrap();

        assert_eq!(cash.balance, 125);
        assert_eq!(cash.debit, 125);
    }

    #[test]
    fn ledger_running_balance_carries_forward_activity_before_period() {
        let conn = open_memory().unwrap();
        insert_validated_entry(&conn, "opening", "2025-12-31", "571", "701", 100);
        insert_validated_entry(&conn, "current", "2026-01-03", "571", "701", 25);

        let rows = ledger(&conn, "571", "2026-01-01", "2026-01-31").unwrap();

        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].balance, 125);
    }

    #[test]
    fn manual_entry_rejects_zero_value_entries() {
        let mut conn = open_memory().unwrap();
        let input = ManualEntryInput {
            journal_id: "s_j_vte".into(),
            entry_date: "2026-01-01".into(),
            reference: None,
            memo: None,
            lines: vec![],
        };

        let result = create_manual_entry(&mut conn, "store-1", &input, "user-1");

        assert!(matches!(result, Err(CoreError::Invalid(_))));
    }
}

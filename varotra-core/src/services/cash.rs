//! Caisse physique : registres, sessions (ouverture/fermeture, fonds, comptage,
//! écart), mouvements. Toutes les opérations sont transactionnelles et liées
//! à la comptabilité.

use crate::errors::{CoreError, CoreResult};
use crate::util;
use rusqlite::Transaction;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub register_id: String,
    pub register_name: String,
    pub user_id: String,
    pub status: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub opening_float: i64,
    pub expected_cash: i64,
    pub movements: Vec<serde_json::Value>,
}

/// Mouvement de caisse pour un mode « cash-like ». Résolveur de session :
/// session du registre fourni, sinon la première session ouverte.
#[allow(clippy::too_many_arguments)]
pub fn record_cash_movement(
    tx: &Transaction,
    register_id: Option<&str>,
    method_id: &str,
    amount: i64,
    movement_type: &str,
    ref_id: Option<&str>,
    reason: Option<&str>,
    user_id: &str,
) -> CoreResult<String> {
    let is_cash: i64 = tx.query_row(
        "SELECT is_cash_like FROM payment_modes WHERE id=?1",
        [method_id],
        |r| r.get(0),
    )?;
    if is_cash == 0 {
        return Ok(String::new()); // les modes non-cash n'alimentent pas la caisse physique
    }
    let session: (String, String) = match register_id {
        Some(rid) => tx
            .query_row(
                "SELECT cs.id, cs.register_id FROM cash_sessions cs WHERE cs.register_id=?1 AND cs.status='open'",
                [rid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| CoreError::Conflict("aucune session de caisse ouverte pour ce registre — ouvrez la caisse d'abord".into()))?,
        None => tx
            .query_row(
                "SELECT id, register_id FROM cash_sessions WHERE status='open' LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| CoreError::Conflict("aucune session de caisse ouverte".into()))?,
    };
    let (session_id, reg) = session;
    let id = util::new_id();
    tx.execute(
        "INSERT INTO cash_movements (id, session_id, register_id, movement_type, amount, method_id, reason,
             ref_type, ref_id, user_id, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        rusqlite::params![
            id, session_id, reg, movement_type, amount, method_id, reason, movement_type, ref_id, user_id, util::now_iso()
        ],
    )?;
    Ok(id)
}

/// Ouvre une session de caisse avec fonds initial.
pub fn open_session(
    tx: &Transaction,
    register_id: &str,
    opening_float: i64,
    user_id: &str,
) -> CoreResult<String> {
    let open: i64 = tx.query_row(
        "SELECT COUNT(*) FROM cash_sessions WHERE register_id=?1 AND status='open'",
        [register_id],
        |r| r.get(0),
    )?;
    if open > 0 {
        return Err(CoreError::Conflict(
            "une session est déjà ouverte pour cette caisse".into(),
        ));
    }
    if opening_float < 0 {
        return Err(CoreError::Invalid(
            "fonds de caisse : valeur positive attendue".into(),
        ));
    }
    let id = util::new_id();
    let now = util::now_iso();
    tx.execute(
        "INSERT INTO cash_sessions (id, register_id, user_id, status, opened_at, opening_float)
         VALUES (?1,?2,?3,'open',?4,?5)",
        rusqlite::params![id, register_id, user_id, now, opening_float],
    )?;
    if opening_float > 0 {
        tx.execute(
            "INSERT INTO cash_movements (id, session_id, register_id, movement_type, amount, reason, user_id, created_at)
             VALUES (?1,?2,?3,'open',?4,'Fonds de caisse initial',?5,?6)",
            rusqlite::params![util::new_id(), id, register_id, opening_float, user_id, now],
        )?;
    }
    Ok(id)
}

/// Mouvement manuel d'entrée/sortie de caisse avec justification.
pub fn add_manual_movement(
    tx: &Transaction,
    session_id: &str,
    movement_type: &str,
    amount: i64,
    reason: &str,
    user_id: &str,
) -> CoreResult<()> {
    if !["in", "out"].contains(&movement_type) {
        return Err(CoreError::Invalid("type de mouvement : in | out".into()));
    }
    if amount <= 0 {
        return Err(CoreError::Invalid(
            "montant : valeur positive attendue".into(),
        ));
    }
    if reason.trim().is_empty() {
        return Err(CoreError::Invalid("motif du mouvement requis".into()));
    }
    let status: String = tx.query_row(
        "SELECT status FROM cash_sessions WHERE id=?1",
        [session_id],
        |r| r.get(0),
    )?;
    if status != "open" {
        return Err(CoreError::Conflict("session de caisse fermée".into()));
    }
    let reg: String = tx.query_row(
        "SELECT register_id FROM cash_sessions WHERE id=?1",
        [session_id],
        |r| r.get(0),
    )?;
    let signed = if movement_type == "out" {
        -amount
    } else {
        amount
    };
    tx.execute(
        "INSERT INTO cash_movements (id, session_id, register_id, movement_type, amount, reason, ref_type, user_id, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,'manual',?7,?8)",
        rusqlite::params![util::new_id(), session_id, reg, movement_type, signed, reason, user_id, util::now_iso()],
    )?;
    Ok(())
}

/// Attendu théorique d'une session : fonds + entrées − sorties (par mode).
fn expected_by_method(tx: &Transaction, session_id: &str) -> CoreResult<Vec<(String, i64)>> {
    let mut stmt = tx.prepare(
        "SELECT COALESCE(method_id,'cash'), COALESCE(SUM(amount),0) FROM cash_movements
         WHERE session_id=?1 GROUP BY method_id",
    )?;
    let rows = stmt
        .query_map([session_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseResult {
    pub session_id: String,
    pub expected_cash: i64,
    pub counted_cash: i64,
    pub variance: i64,
}

/// Fermeture : comptage par mode, calcul de l'écart, écriture comptable de l'écart.
pub fn close_session(
    tx: &Transaction,
    store_id: &str,
    session_id: &str,
    counted_cash: i64,
    counted_json: Option<serde_json::Value>,
    note: Option<&str>,
    user_id: &str,
) -> CoreResult<CloseResult> {
    let status: String = tx.query_row(
        "SELECT status FROM cash_sessions WHERE id=?1",
        [session_id],
        |r| r.get(0),
    )?;
    if status != "open" {
        return Err(CoreError::Conflict("session déjà fermée".into()));
    }
    let expected: Vec<(String, i64)> = expected_by_method(tx, session_id)?;
    let expected_cash = expected
        .iter()
        .filter(|(m, _)| {
            tx.query_row(
                "SELECT is_cash_like FROM payment_modes WHERE id=?1",
                [m],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(1)
                != 0
        })
        .map(|(_, v)| *v)
        .sum();
    let variance = counted_cash - expected_cash;
    let now = util::now_iso();
    let expected_json = serde_json::Value::Array(
        expected
            .iter()
            .map(|(m, v)| serde_json::json!({"methodId": m, "expected": v}))
            .collect(),
    );
    tx.execute(
        "UPDATE cash_sessions SET status='closed', closed_at=?1, expected_cash=?2, counted_cash=?3,
             variance=?4, expected_json=?5, counted_json=?6, close_note=?7, closed_by=?8 WHERE id=?9",
        rusqlite::params![now, expected_cash, counted_cash, variance,
            expected_json.to_string(),
            counted_json.map(|c| c.to_string()), note, user_id, session_id],
    )?;
    // écriture comptable de l'écart (jamais silencieux)
    if variance > 0 {
        crate::services::accounting::post_entry(
            tx,
            store_id,
            "s_j_csq",
            &util::date_of(&now),
            Some(format!("Clôture caisse {session_id}")),
            Some("Écart de caisse excédentaire".to_string()),
            "close",
            Some(session_id),
            vec![
                crate::models::EntryLine {
                    account_code: "571".into(),
                    debit: variance,
                    credit: 0,
                    label: "Écart de caisse".into(),
                },
                crate::models::EntryLine {
                    account_code: "7581".into(),
                    debit: 0,
                    credit: variance,
                    label: "Écart excédentaire".into(),
                },
            ],
            user_id,
        )?;
    } else if variance < 0 {
        crate::services::accounting::post_entry(
            tx,
            store_id,
            "s_j_csq",
            &util::date_of(&now),
            Some(format!("Clôture caisse {session_id}")),
            Some("Écart de caisse déficitaire".to_string()),
            "close",
            Some(session_id),
            vec![
                crate::models::EntryLine {
                    account_code: "6582".into(),
                    debit: -variance,
                    credit: 0,
                    label: "Écart déficitaire".into(),
                },
                crate::models::EntryLine {
                    account_code: "571".into(),
                    debit: 0,
                    credit: -variance,
                    label: "Écart de caisse".into(),
                },
            ],
            user_id,
        )?;
    }
    Ok(CloseResult {
        session_id: session_id.into(),
        expected_cash,
        counted_cash,
        variance,
    })
}

/// Session courante d'un registre avec attendu et mouvements.
pub fn current_session(tx: &Transaction, register_id: &str) -> CoreResult<Option<SessionInfo>> {
    let row = tx.query_row(
        "SELECT cs.id, cs.register_id, r.name, cs.user_id, cs.opened_at, cs.opening_float
         FROM cash_sessions cs JOIN cash_registers r ON r.id=cs.register_id
         WHERE cs.register_id=?1 AND cs.status='open'",
        [register_id],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)?,
            ))
        },
    );
    let (id, reg, reg_name, user_id, opened_at, float) = match row {
        Ok(v) => v,
        Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let expected: Vec<(String, i64)> = expected_by_method(tx, &id)?;
    let expected_cash = expected
        .iter()
        .filter(|(m, _)| {
            tx.query_row(
                "SELECT is_cash_like FROM payment_modes WHERE id=?1",
                [m],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(1)
                != 0
        })
        .map(|(_, v)| *v)
        .sum();
    let mut stmt = tx.prepare(
        "SELECT cm.movement_type, cm.amount, COALESCE(m.name,''), COALESCE(cm.reason,''), cm.created_at
         FROM cash_movements cm LEFT JOIN payment_modes m ON m.id=cm.method_id
         WHERE cm.session_id=?1 ORDER BY cm.created_at",
    )?;
    let movements = stmt
        .query_map([&id], |r| {
            Ok(serde_json::json!({
                "type": r.get::<_, String>(0)?,
                "amount": r.get::<_, i64>(1)?,
                "method": r.get::<_, String>(2)?,
                "reason": r.get::<_, String>(3)?,
                "at": r.get::<_, String>(4)?,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(Some(SessionInfo {
        id,
        register_id: reg,
        register_name: reg_name,
        user_id,
        status: "open".into(),
        opened_at,
        closed_at: None,
        opening_float: float,
        expected_cash,
        movements,
    }))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRow {
    pub id: String,
    pub name: String,
    pub location: Option<String>,
    pub is_active: bool,
    pub has_open_session: bool,
}

pub fn registers(tx: &Transaction) -> CoreResult<Vec<RegisterRow>> {
    let mut stmt = tx.prepare(
        "SELECT r.id, r.name, r.location, r.is_active,
                EXISTS(SELECT 1 FROM cash_sessions cs WHERE cs.register_id=r.id AND cs.status='open')
         FROM cash_registers r ORDER BY r.name",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(RegisterRow {
                id: r.get(0)?,
                name: r.get(1)?,
                location: r.get(2)?,
                is_active: r.get::<_, i64>(3)? != 0,
                has_open_session: r.get::<_, i64>(4)? != 0,
            })
        })?
        .filter_map(|x| x.ok())
        .collect();
    Ok(rows)
}

/// Historique des sessions avec écarts (rapports de caisse).
pub fn session_history(
    conn: &rusqlite::Connection,
    page: i64,
    page_size: i64,
) -> CoreResult<crate::models::Page<serde_json::Value>> {
    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM cash_sessions WHERE status='closed'",
        [],
        |r| r.get(0),
    )?;
    let page_size = page_size.max(1);
    let mut stmt = conn.prepare(
        "SELECT cs.id, r.name, cs.opened_at, cs.closed_at, cs.opening_float, cs.expected_cash, cs.counted_cash,
                cs.variance, cs.close_note
         FROM cash_sessions cs JOIN cash_registers r ON r.id=cs.register_id
         WHERE cs.status='closed' ORDER BY cs.closed_at DESC LIMIT ?1 OFFSET ?2",
    )?;
    let items = stmt
        .query_map(
            rusqlite::params![page_size, (page.max(1) - 1) * page_size],
            |r| {
                Ok(serde_json::json!({
                    "id": r.get::<_, String>(0)?,
                    "register": r.get::<_, String>(1)?,
                    "openedAt": r.get::<_, String>(2)?,
                    "closedAt": r.get::<_, Option<String>>(3)?,
                    "openingFloat": r.get::<_, i64>(4)?,
                    "expectedCash": r.get::<_, i64>(5)?,
                    "countedCash": r.get::<_, i64>(6)?,
                    "variance": r.get::<_, i64>(7)?,
                    "note": r.get::<_, Option<String>>(8)?,
                }))
            },
        )?
        .filter_map(|x| x.ok())
        .collect();
    Ok(crate::models::Page::new(items, total, page, page_size))
}

use crate::errors::{CoreError, CoreResult};
use crate::util;
use rusqlite::{
    types::{Value as SqlValue, ValueRef},
    Connection, OptionalExtension, Transaction,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const SYNC_TABLES: &[&str] = &[
    "currencies",
    "exchange_rates",
    "units",
    "unit_conversions",
    "tax_rates",
    "payment_modes",
    "expense_categories",
    "accounting_accounts",
    "accounting_journals",
    "accounting_periods",
    "categories",
    "brands",
    "warehouses",
    "suppliers",
    "customers",
    "products",
    "product_variants",
    "product_barcodes",
    "price_history",
    "stock_levels",
    "stock_lots",
    "stock_movements",
    "purchase_orders",
    "purchase_items",
    "goods_receipts",
    "goods_receipt_items",
    "supplier_payments",
    "sales",
    "sale_items",
    "sale_payments",
    "refunds",
    "refund_items",
    "customer_payments",
    "held_baskets",
    "cash_registers",
    "cash_sessions",
    "cash_movements",
    "expenses",
    "revenues",
    "losses",
    "invoices",
    "accounting_entries",
    "accounting_entry_lines",
    "count_sessions",
    "count_session_items",
    "count_rotation",
];

const LOCAL_ONLY_COLUMNS: &[&str] = &[
    "image_path",
    "logo_path",
    "file_path",
    "receipt_path",
    "pdf_path",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxEvent {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub operation: String,
    pub payload: Value,
    pub local_seq: i64,
    pub row_version: Option<i64>,
    pub occurred_at: String,
    pub attempts: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    pub store_id: Option<String>,
    pub device_id: Option<String>,
    pub last_success_at: Option<String>,
    pub last_cursor: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStats {
    pub pending: i64,
    pub failed: i64,
    pub conflicts: i64,
    pub synced: i64,
    pub last_success_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxResult {
    pub event_id: String,
    pub verdict: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct RemoteSyncEvent {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub operation: String,
    pub payload: Value,
    pub row_version: Option<i64>,
    pub occurred_at: String,
    pub server_seq: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncConflict {
    pub id: i64,
    pub event_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub operation: String,
    pub row_version: i64,
    pub local_payload: Value,
    pub remote_payload: Value,
    pub created_at: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyRemoteResult {
    pub acknowledged_event_ids: Vec<String>,
    pub applied: i64,
    pub conflicts: i64,
    pub ignored: i64,
}

fn event_type_for_table(table: &str) -> &str {
    match table {
        "stock_movements" => "stock_movement",
        "cash_sessions" => "register_session",
        "cash_movements" => "cash_movement",
        other => other,
    }
}

fn table_for_event_type(entity_type: &str) -> Option<&'static str> {
    match entity_type {
        "sale" => None,
        "stock_movement" => Some("stock_movements"),
        "register_session" => Some("cash_sessions"),
        "cash_movement" => Some("cash_movements"),
        "inventory" => None,
        other => SYNC_TABLES.iter().copied().find(|table| *table == other),
    }
}

fn quote_identifier(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn quote_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn event_uuid_sql() -> &'static str {
    "lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-' || \
     lower(hex(randomblob(2))) || '-' || lower(hex(randomblob(2))) || '-' || lower(hex(randomblob(6)))"
}

#[derive(Debug)]
struct TableSchema {
    columns: Vec<String>,
    primary_key: Vec<String>,
}

fn table_schema(conn: &Connection, table: &str) -> CoreResult<TableSchema> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({})", quote_identifier(table)))?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(1)?, row.get::<_, i64>(5)?))
    })?;
    let mut columns = Vec::new();
    let mut primary_key = Vec::new();
    let mut keys = Vec::new();
    for row in rows {
        let (name, position) = row?;
        columns.push(name.clone());
        if position > 0 {
            keys.push((position, name));
        }
    }
    keys.sort_by_key(|(position, _)| *position);
    primary_key.extend(keys.into_iter().map(|(_, name)| name));
    if columns.is_empty() || primary_key.is_empty() {
        return Err(CoreError::Internal(format!(
            "table de synchronisation invalide : {table}"
        )));
    }
    Ok(TableSchema {
        columns,
        primary_key,
    })
}

fn key_expression(prefix: &str, primary_key: &[String]) -> String {
    if primary_key.len() == 1 {
        format!(
            "CAST({prefix}.{} AS TEXT)",
            quote_identifier(&primary_key[0])
        )
    } else {
        format!(
            "json_array({})",
            primary_key
                .iter()
                .map(|column| format!("{prefix}.{}", quote_identifier(column)))
                .collect::<Vec<_>>()
                .join(", ")
        )
    }
}

fn json_object_expression(prefix: &str, columns: &[String]) -> String {
    let mut pairs = Vec::new();
    for column in columns {
        if LOCAL_ONLY_COLUMNS.contains(&column.as_str()) {
            continue;
        }
        pairs.push(quote_literal(column));
        pairs.push(format!("{prefix}.{}", quote_identifier(column)));
    }
    format!("json_object({})", pairs.join(", "))
}

/// Installe les triggers qui mettent en file les changements métier dans la
/// même transaction SQLite que l'écriture d'origine.
pub fn install_capture_triggers(conn: &Connection) -> CoreResult<()> {
    for table in SYNC_TABLES {
        let schema = table_schema(conn, table)?;
        let table_ident = quote_identifier(table);
        let entity_type = quote_literal(event_type_for_table(table));
        let key_new = key_expression("NEW", &schema.primary_key);
        let key_old = key_expression("OLD", &schema.primary_key);
        let row_new = json_object_expression("NEW", &schema.columns);
        let row_old = json_object_expression("OLD", &schema.columns);
        let pk_old = json_object_expression("OLD", &schema.primary_key);
        let occurred_new = occurred_at_expression(table, "NEW", &schema.columns);
        let occurred_old = occurred_at_expression(table, "OLD", &schema.columns);

        let delete_payload = format!("json_set({row_old}, '$._sync_pk', {pk_old})");
        let triggers = [
            (
                "insert",
                "INSERT",
                "upsert",
                &key_new,
                &row_new,
                &occurred_new,
            ),
            (
                "update",
                "UPDATE",
                "upsert",
                &key_new,
                &row_new,
                &occurred_new,
            ),
            (
                "delete",
                "DELETE",
                "delete",
                &key_old,
                &delete_payload,
                &occurred_old,
            ),
        ];
        for (suffix, timing, operation, key, payload, occurred) in triggers {
            let trigger_name = quote_identifier(&format!("sync_capture_{table}_{suffix}"));
            let version_key = quote_literal(event_type_for_table(table));
            let trigger_sql = format!(
                "CREATE TRIGGER IF NOT EXISTS {trigger_name} AFTER {timing} ON {table_ident} \
                 WHEN (SELECT value FROM app_meta WHERE key='cloud_store_id') IS NOT NULL \
                   AND COALESCE((SELECT value FROM app_meta WHERE key='sync_applying'),'0') <> '1' \
                 BEGIN \
                   INSERT INTO sync_entity_versions(entity_type, entity_id, row_version) \
                   VALUES ({version_key}, {key}, 1) \
                   ON CONFLICT(entity_type, entity_id) DO UPDATE SET row_version=row_version+1; \
                   INSERT INTO sync_outbox(event_id, entity_type, entity_id, operation, payload, occurred_at, created_at, row_version) \
                   SELECT {uuid}, {entity_type}, {key}, '{operation}', {payload}, {occurred}, \
                     strftime('%Y-%m-%dT%H:%M:%fZ','now'), \
                     (SELECT row_version FROM sync_entity_versions WHERE entity_type={version_key} AND entity_id={key}); \
                 END;",
                uuid = event_uuid_sql(),
            );
            conn.execute_batch(&trigger_sql)?;
        }
    }
    Ok(())
}

fn occurred_at_expression(table: &str, prefix: &str, columns: &[String]) -> String {
    if table == "cash_sessions" && columns.iter().any(|column| column == "closed_at") {
        return format!(
            "COALESCE(NULLIF(CAST({prefix}.{} AS TEXT),''), CAST({prefix}.{} AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            quote_identifier("closed_at"),
            quote_identifier("opened_at"),
        );
    }
    let preferred = match table {
        "stock_movements" => "occurred_at",
        "sales" => "sale_date",
        "expenses" => "expense_date",
        "revenues" => "revenue_date",
        "losses" => "loss_date",
        "accounting_entries" => "entry_date",
        "purchase_orders" => "order_date",
        "goods_receipts" => "receipt_date",
        "supplier_payments" | "customer_payments" => "paid_at",
        _ => "",
    };
    for candidate in [
        preferred,
        "occurred_at",
        "created_at",
        "updated_at",
        "sale_date",
        "expense_date",
        "revenue_date",
    ] {
        if columns.iter().any(|column| column == candidate) {
            return format!(
                "CASE WHEN length(CAST({prefix}.{column} AS TEXT))=10 \
                 THEN CAST({prefix}.{column} AS TEXT) || 'T00:00:00Z' \
                 ELSE COALESCE(NULLIF(CAST({prefix}.{column} AS TEXT),''), strftime('%Y-%m-%dT%H:%M:%fZ','now')) END",
                column = quote_identifier(candidate),
            );
        }
    }
    "strftime('%Y-%m-%dT%H:%M:%fZ','now')".to_string()
}

fn json_from_sql_value(value: ValueRef<'_>) -> CoreResult<Value> {
    Ok(match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(value) => Value::from(value),
        ValueRef::Real(value) => serde_json::Number::from_f64(value)
            .map(Value::Number)
            .ok_or_else(|| CoreError::Internal("valeur SQLite non finie dans l'outbox".into()))?,
        ValueRef::Text(value) => Value::String(String::from_utf8_lossy(value).into_owned()),
        ValueRef::Blob(_) => {
            return Err(CoreError::Invalid(
                "les pièces jointes binaires doivent être synchronisées via le stockage cloud"
                    .into(),
            ))
        }
    })
}

fn row_payload(row: &rusqlite::Row<'_>, columns: &[String]) -> CoreResult<Map<String, Value>> {
    let mut payload = Map::new();
    for (index, column) in columns.iter().enumerate() {
        if LOCAL_ONLY_COLUMNS.contains(&column.as_str()) {
            continue;
        }
        payload.insert(column.clone(), json_from_sql_value(row.get_ref(index)?)?);
    }
    Ok(payload)
}

fn entity_id_from_key(values: &[Value]) -> CoreResult<String> {
    if values.len() == 1 {
        return match &values[0] {
            Value::String(value) => Ok(value.clone()),
            value => Ok(value.to_string()),
        };
    }
    serde_json::to_string(values)
        .map_err(|error| CoreError::Internal(format!("clé de sync : {error}")))
}

fn occurred_at_from_payload(payload: &Map<String, Value>) -> String {
    for column in [
        "occurred_at",
        "created_at",
        "updated_at",
        "sale_date",
        "expense_date",
        "revenue_date",
        "loss_date",
        "entry_date",
        "order_date",
        "receipt_date",
        "paid_at",
    ] {
        if let Some(value) = payload.get(column).and_then(Value::as_str) {
            if value.contains('T') {
                return value.to_string();
            } else if value.len() == 10 {
                return format!("{value}T00:00:00Z");
            }
        }
    }
    util::now_iso()
}

fn bootstrap_table(tx: &Transaction<'_>, table: &str) -> CoreResult<()> {
    let schema = table_schema(tx, table)?;
    let select_columns = schema
        .columns
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Vec<_>>()
        .join(", ");
    let mut stmt = tx.prepare(&format!(
        "SELECT {select_columns} FROM {}",
        quote_identifier(table)
    ))?;
    let mut rows = stmt.query([])?;
    let entity_type = event_type_for_table(table);
    let column_indexes = schema
        .columns
        .iter()
        .enumerate()
        .map(|(index, column)| (column.as_str(), index))
        .collect::<std::collections::HashMap<_, _>>();
    while let Some(row) = rows.next()? {
        let payload = row_payload(row, &schema.columns)?;
        let key_values = schema
            .primary_key
            .iter()
            .map(|column| {
                let index = column_indexes[column.as_str()];
                json_from_sql_value(row.get_ref(index)?)
            })
            .collect::<CoreResult<Vec<_>>>()?;
        let entity_id = entity_id_from_key(&key_values)?;
        tx.execute(
            "INSERT INTO sync_entity_versions(entity_type, entity_id, row_version) VALUES (?1, ?2, 1) \
             ON CONFLICT(entity_type, entity_id) DO NOTHING",
            rusqlite::params![entity_type, entity_id],
        )?;
        let row_version: i64 = tx.query_row(
            "SELECT row_version FROM sync_entity_versions WHERE entity_type=?1 AND entity_id=?2",
            rusqlite::params![entity_type, entity_id],
            |r| r.get(0),
        )?;
        let occurred_at = occurred_at_from_payload(&payload);
        tx.execute(
            "INSERT INTO sync_outbox(event_id, entity_type, entity_id, operation, payload, occurred_at, created_at, row_version) \
             VALUES (?1, ?2, ?3, 'upsert', ?4, ?5, ?6, ?7)",
            rusqlite::params![
                util::new_id(),
                entity_type,
                entity_id,
                serde_json::to_string(&Value::Object(payload))
                    .map_err(|error| CoreError::Internal(format!("sérialisation snapshot : {error}")))?,
                occurred_at,
                util::now_iso(),
                row_version,
            ],
        )?;
    }
    Ok(())
}

fn read_meta(conn: &Connection, key: &str) -> CoreResult<Option<String>> {
    conn.query_row("SELECT value FROM app_meta WHERE key=?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .map_err(Into::into)
    .map(|value: Option<Option<String>>| value.flatten())
}

pub fn enqueue_sale(
    conn: &Connection,
    sale_id: &str,
    sale_no: &str,
    occurred_at: &str,
    subtotal_ht: i64,
    discount_total: i64,
    tax_total: i64,
    total: i64,
    cost_total: i64,
    register_id: Option<&str>,
    user_id: &str,
) -> CoreResult<()> {
    let payload = serde_json::json!({
        "kind": "sale",
        "sale_no": sale_no,
        "subtotal_ht": subtotal_ht,
        "discount_total": discount_total,
        "tax_total": tax_total,
        "total": total,
        "cost_total": cost_total,
        "currency": "MGA",
        "register_id": register_id,
        "user_id": user_id,
    });
    enqueue_event(conn, "sale", sale_id, payload, occurred_at)
}

pub fn enqueue_refund(
    conn: &Connection,
    refund_id: &str,
    refund_no: &str,
    sale_id: &str,
    amount: i64,
    refund_type: &str,
    occurred_at: &str,
    user_id: &str,
) -> CoreResult<()> {
    let payload = serde_json::json!({
        "kind": "refund",
        "sale_no": refund_no,
        "original_sale_id": sale_id,
        "total": amount,
        "currency": "MGA",
        "refund_type": refund_type,
        "user_id": user_id,
    });
    enqueue_event(conn, "sale", refund_id, payload, occurred_at)
}

fn enqueue_event(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    payload: Value,
    occurred_at: &str,
) -> CoreResult<()> {
    conn.execute(
        "INSERT INTO sync_outbox (event_id, entity_type, entity_id, operation, payload, occurred_at, created_at) \
         VALUES (?1, ?2, ?3, 'upsert', ?4, ?5, ?5)",
        rusqlite::params![
            util::new_id(),
            entity_type,
            entity_id,
            serde_json::to_string(&payload).map_err(|e| CoreError::Internal(format!("sérialisation sync : {e}")))?,
            occurred_at
        ],
    )?;
    Ok(())
}

pub fn pending(conn: &Connection, limit: i64) -> CoreResult<Vec<OutboxEvent>> {
    let mut stmt = conn.prepare(
        "SELECT event_id, entity_type, entity_id, operation, payload, local_seq, row_version, occurred_at, attempts \
         FROM sync_outbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?1) \
         ORDER BY local_seq LIMIT ?2",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![util::now_iso(), limit.clamp(1, 500)],
        |row| {
            let payload: String = row.get(4)?;
            let payload = serde_json::from_str(&payload).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    4,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            Ok(OutboxEvent {
                id: row.get(0)?,
                entity_type: row.get(1)?,
                entity_id: row.get(2)?,
                operation: row.get(3)?,
                payload,
                local_seq: row.get(5)?,
                row_version: row.get(6)?,
                occurred_at: row.get(7)?,
                attempts: row.get(8)?,
            })
        },
    )?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

pub fn configure(conn: &mut Connection, store_id: &str, device_id: &str) -> CoreResult<()> {
    if store_id.trim().is_empty() || device_id.trim().is_empty() {
        return Err(CoreError::Invalid(
            "magasin et appareil cloud requis".into(),
        ));
    }
    let tx = conn.transaction()?;
    if let Some(current_store_id) = read_meta(&tx, "cloud_store_id")? {
        if current_store_id != store_id {
            return Err(CoreError::Conflict(
                "cette installation est déjà liée à un autre magasin cloud; synchronisez les événements en attente avant tout changement".into(),
            ));
        }
    }
    tx.execute(
        "INSERT INTO app_meta (key, value) VALUES ('cloud_store_id', ?1) \
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [store_id],
    )?;
    tx.execute(
        "INSERT INTO app_meta (key, value) VALUES ('cloud_device_id', ?1) \
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [device_id],
    )?;
    if read_meta(&tx, "sync_bootstrap_store_id")?.as_deref() != Some(store_id) {
        for table in SYNC_TABLES {
            bootstrap_table(&tx, table)?;
        }
        tx.execute(
            "INSERT INTO app_meta(key, value) VALUES ('sync_bootstrap_store_id', ?1) \
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [store_id],
        )?;
    }
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_server_cursor', '0') ON CONFLICT(key) DO NOTHING",
        [],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn config(conn: &Connection) -> CoreResult<SyncConfig> {
    let get = |key: &str| -> CoreResult<Option<String>> {
        conn.query_row("SELECT value FROM app_meta WHERE key=?1", [key], |row| {
            row.get(0)
        })
        .optional()
        .map(Option::flatten)
        .map_err(Into::into)
    };
    let last_cursor = match get("sync_server_cursor")? {
        Some(value) => value.parse::<i64>().map_err(|error| {
            CoreError::Internal(format!("curseur de synchronisation invalide : {error}"))
        })?,
        None => 0,
    };
    Ok(SyncConfig {
        store_id: get("cloud_store_id")?,
        device_id: get("cloud_device_id")?,
        last_success_at: get("sync_last_success_at")?,
        last_cursor,
    })
}

fn json_to_sql_value(value: &Value) -> CoreResult<SqlValue> {
    Ok(match value {
        Value::Null => SqlValue::Null,
        Value::Bool(value) => SqlValue::Integer(i64::from(*value)),
        Value::Number(value) => {
            if let Some(value) = value.as_i64() {
                SqlValue::Integer(value)
            } else if let Some(value) = value.as_f64() {
                SqlValue::Real(value)
            } else {
                return Err(CoreError::Invalid(
                    "nombre hors plage SQLite dans le payload".into(),
                ));
            }
        }
        Value::String(value) => SqlValue::Text(value.clone()),
        Value::Array(_) | Value::Object(_) => SqlValue::Text(value.to_string()),
    })
}

fn payload_key_values(payload: &Value, schema: &TableSchema) -> CoreResult<Vec<Value>> {
    let object = payload
        .as_object()
        .ok_or_else(|| CoreError::Invalid("payload de synchronisation non objet".into()))?;
    let key_payload = object.get("_sync_pk").and_then(Value::as_object);
    schema
        .primary_key
        .iter()
        .map(|column| {
            key_payload
                .and_then(|key| key.get(column))
                .or_else(|| object.get(column))
                .cloned()
                .ok_or_else(|| {
                    CoreError::Invalid(format!("clé primaire absente du payload : {column}"))
                })
        })
        .collect()
}

fn query_row_payload(
    conn: &Connection,
    table: &str,
    schema: &TableSchema,
    key_values: &[Value],
) -> CoreResult<Option<Value>> {
    let columns = schema
        .columns
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Vec<_>>()
        .join(", ");
    let predicate = schema
        .primary_key
        .iter()
        .enumerate()
        .map(|(index, column)| format!("{} = ?{}", quote_identifier(column), index + 1))
        .collect::<Vec<_>>()
        .join(" AND ");
    let sql = format!(
        "SELECT {columns} FROM {} WHERE {predicate}",
        quote_identifier(table)
    );
    let values = key_values
        .iter()
        .map(json_to_sql_value)
        .collect::<CoreResult<Vec<_>>>()?;
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query(rusqlite::params_from_iter(values.iter()))?;
    match rows.next()? {
        Some(row) => Ok(Some(Value::Object(row_payload(row, &schema.columns)?))),
        None => Ok(None),
    }
}

fn normalize_remote_payload(
    conn: &Connection,
    table: &str,
    event: &RemoteSyncEvent,
) -> CoreResult<Value> {
    let schema = table_schema(conn, table)?;
    let incoming = event
        .payload
        .as_object()
        .ok_or_else(|| CoreError::Invalid("payload de synchronisation non objet".into()))?;
    let mut normalized = Map::new();
    for column in &schema.columns {
        if LOCAL_ONLY_COLUMNS.contains(&column.as_str()) {
            continue;
        }
        if let Some(value) = incoming.get(column) {
            normalized.insert(column.clone(), value.clone());
        }
    }
    if table == "count_sessions" {
        let local_store: Option<String> = conn
            .query_row(
                "SELECT id FROM stores ORDER BY created_at LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(local_store) = local_store {
            normalized.insert("store_id".into(), Value::String(local_store));
        }
    }
    Ok(Value::Object(normalized))
}

fn insert_or_update_remote_row(
    tx: &Transaction<'_>,
    table: &str,
    schema: &TableSchema,
    payload: &Value,
    key_values: &[Value],
    operation: &str,
) -> CoreResult<()> {
    if operation == "delete" {
        let predicate = schema
            .primary_key
            .iter()
            .enumerate()
            .map(|(index, column)| format!("{} = ?{}", quote_identifier(column), index + 1))
            .collect::<Vec<_>>()
            .join(" AND ");
        let values = key_values
            .iter()
            .map(json_to_sql_value)
            .collect::<CoreResult<Vec<_>>>()?;
        tx.execute(
            &format!("DELETE FROM {} WHERE {predicate}", quote_identifier(table)),
            rusqlite::params_from_iter(values.iter()),
        )?;
        return Ok(());
    }

    if operation != "upsert" {
        return Err(CoreError::Invalid(format!(
            "opération de pull inconnue : {operation}"
        )));
    }
    let object = payload
        .as_object()
        .ok_or_else(|| CoreError::Invalid("payload de synchronisation non objet".into()))?;
    let columns = schema
        .columns
        .iter()
        .filter(|column| {
            !LOCAL_ONLY_COLUMNS.contains(&column.as_str()) && object.contains_key(*column)
        })
        .cloned()
        .collect::<Vec<_>>();
    if columns.is_empty() {
        return Err(CoreError::Invalid(format!(
            "aucune colonne reconnue pour {table}"
        )));
    }
    let quoted_columns = columns
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Vec<_>>()
        .join(", ");
    let placeholders = (1..=columns.len())
        .map(|index| format!("?{index}"))
        .collect::<Vec<_>>()
        .join(", ");
    let updates = columns
        .iter()
        .filter(|column| !schema.primary_key.contains(column))
        .map(|column| format!("{0}=excluded.{0}", quote_identifier(column)))
        .collect::<Vec<_>>();
    let conflict_target = schema
        .primary_key
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Vec<_>>()
        .join(", ");
    let conflict_action = if updates.is_empty() {
        "DO NOTHING".to_string()
    } else {
        format!("DO UPDATE SET {}", updates.join(", "))
    };
    let sql = format!(
        "INSERT INTO {} ({quoted_columns}) VALUES ({placeholders}) \
         ON CONFLICT ({conflict_target}) {conflict_action}",
        quote_identifier(table),
    );
    let values = columns
        .iter()
        .map(|column| json_to_sql_value(&object[column]))
        .collect::<CoreResult<Vec<_>>>()?;
    tx.execute(&sql, rusqlite::params_from_iter(values.iter()))?;
    Ok(())
}

fn record_local_conflict(
    tx: &Transaction<'_>,
    event: &RemoteSyncEvent,
    local_payload: &Value,
) -> CoreResult<()> {
    tx.execute(
        "INSERT INTO sync_local_conflicts(event_id, server_seq, entity_type, entity_id, operation, row_version, occurred_at, local_payload, remote_payload, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(event_id) DO NOTHING",
        rusqlite::params![
            event.id,
            event.server_seq,
            event.entity_type,
            event.entity_id,
            event.operation,
            event.row_version.unwrap_or(1),
            event.occurred_at,
            local_payload.to_string(),
            event.payload.to_string(),
            util::now_iso(),
        ],
    )?;
    Ok(())
}

/// Applique un lot du pull et persiste les événements/cursor de façon atomique.
/// Les conflits sont conservés sans écraser la ligne métier locale.
pub fn apply_remote(
    conn: &mut Connection,
    events: &[RemoteSyncEvent],
    next_cursor: i64,
) -> CoreResult<ApplyRemoteResult> {
    let tx = conn.transaction()?;
    let current_cursor = read_meta(&tx, "sync_server_cursor")?
        .map(|value| value.parse::<i64>())
        .transpose()
        .map_err(|error| CoreError::Internal(format!("curseur local invalide : {error}")))?
        .unwrap_or(0);
    if next_cursor < current_cursor {
        return Err(CoreError::Invalid(
            "le curseur serveur ne peut pas reculer".into(),
        ));
    }
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_applying', '1') \
         ON CONFLICT(key) DO UPDATE SET value='1'",
        [],
    )?;
    let mut result = ApplyRemoteResult::default();
    for event in events {
        let already_received: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_inbox WHERE event_id=?1)",
            [&event.id],
            |row| row.get(0),
        )?;
        if already_received {
            result.acknowledged_event_ids.push(event.id.clone());
            continue;
        }
        let mut outcome = "applied";
        if event.entity_type == "sale" {
            // Événements de synthèse historiques, utilisés par les rapports
            // centraux; les ventes complètes sont répliquées par la table `sales`.
            outcome = "summary";
            result.ignored += 1;
        } else {
            let table = table_for_event_type(&event.entity_type).ok_or_else(|| {
                CoreError::Invalid(format!(
                    "type d'entité non pris en charge en pull : {}",
                    event.entity_type
                ))
            })?;
            let schema = table_schema(&tx, table)?;
            let key_values = payload_key_values(&event.payload, &schema)?;
            let normalized = normalize_remote_payload(&tx, table, event)?;
            let local_payload = query_row_payload(&tx, table, &schema, &key_values)?;
            let local_version: i64 = tx.query_row(
                "SELECT row_version FROM sync_entity_versions WHERE entity_type=?1 AND entity_id=?2",
                rusqlite::params![event.entity_type, event.entity_id],
                |row| row.get(0),
            ).optional()?.unwrap_or(0);
            let has_pending_local: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM sync_outbox WHERE entity_type=?1 AND entity_id=?2 AND status='pending')",
                rusqlite::params![event.entity_type, event.entity_id],
                |row| row.get(0),
            )?;
            let remote_version = event.row_version.unwrap_or(1);
            let append_only = matches!(
                event.entity_type.as_str(),
                "sale_items"
                    | "sale_payments"
                    | "refunds"
                    | "refund_items"
                    | "supplier_payments"
                    | "customer_payments"
                    | "accounting_entry_lines"
                    | "stock_movement"
                    | "cash_movement"
            );
            if append_only && event.operation == "delete" {
                return Err(CoreError::Invalid(format!(
                    "suppression interdite pour l'entité append-only {}",
                    event.entity_type
                )));
            }
            let current_matches = local_payload.as_ref() == Some(&normalized);
            let is_delete = event.operation == "delete";
            let conflict = if append_only {
                local_payload.is_some() && !current_matches
            } else if event.entity_type == "inventory" {
                local_payload.is_some() && !current_matches
            } else {
                has_pending_local && (is_delete || !current_matches)
                    || (remote_version == local_version
                        && local_payload.is_some()
                        && !current_matches)
            };
            if conflict {
                let local = local_payload
                    .as_ref()
                    .ok_or_else(|| CoreError::Internal("conflit signalé sans état local".into()))?;
                record_local_conflict(&tx, event, local)?;
                tx.execute(
                    "UPDATE sync_outbox SET status='conflict', last_error='changement distant en conflit', next_attempt_at=NULL \
                     WHERE entity_type=?1 AND entity_id=?2 AND status='pending'",
                    rusqlite::params![event.entity_type, event.entity_id],
                )?;
                outcome = "conflict";
                result.conflicts += 1;
            } else if local_payload.is_some()
                && ((current_matches && !is_delete) || remote_version < local_version)
            {
                outcome = if current_matches {
                    "duplicate"
                } else {
                    "stale"
                };
                result.ignored += 1;
            } else {
                insert_or_update_remote_row(
                    &tx,
                    table,
                    &schema,
                    &normalized,
                    &key_values,
                    &event.operation,
                )?;
                result.applied += 1;
            }
            if let Some(version) = event.row_version {
                tx.execute(
                    "INSERT INTO sync_entity_versions(entity_type, entity_id, row_version) VALUES (?1, ?2, ?3) \
                     ON CONFLICT(entity_type, entity_id) DO UPDATE SET row_version=MAX(row_version, excluded.row_version)",
                    rusqlite::params![event.entity_type, event.entity_id, version],
                )?;
            }
            if has_pending_local && current_matches {
                tx.execute(
                    "UPDATE sync_outbox SET status='synced', synced_at=?1, last_error=NULL, next_attempt_at=NULL \
                     WHERE entity_type=?2 AND entity_id=?3 AND status='pending'",
                    rusqlite::params![util::now_iso(), event.entity_type, event.entity_id],
                )?;
            }
        }
        tx.execute(
            "INSERT INTO sync_inbox(event_id, server_seq, entity_type, entity_id, operation, row_version, outcome, payload, occurred_at, received_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![
                event.id,
                event.server_seq,
                event.entity_type,
                event.entity_id,
                event.operation,
                event.row_version,
                outcome,
                event.payload.to_string(),
                event.occurred_at,
                util::now_iso(),
            ],
        )?;
        tx.execute(
            "INSERT INTO sync_journal(event_id, direction, outcome, detail, occurred_at) VALUES (?1, 'pull', ?2, NULL, ?3)",
            rusqlite::params![event.id, outcome, util::now_iso()],
        )?;
        result.acknowledged_event_ids.push(event.id.clone());
    }
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_server_cursor', ?1) \
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [next_cursor.to_string()],
    )?;
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_applying', '0') \
         ON CONFLICT(key) DO UPDATE SET value='0'",
        [],
    )?;
    if !events.is_empty() {
        tx.execute(
            "INSERT INTO app_meta(key, value) VALUES ('sync_last_success_at', ?1) \
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [util::now_iso()],
        )?;
    }
    tx.commit()?;
    Ok(result)
}

pub fn local_conflicts(conn: &Connection, limit: i64) -> CoreResult<Vec<LocalSyncConflict>> {
    let mut stmt = conn.prepare(
        "SELECT id, event_id, entity_type, entity_id, operation, row_version, local_payload, remote_payload, created_at \
         FROM sync_local_conflicts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit.clamp(1, 200)], |row| {
        let local: String = row.get(6)?;
        let remote: String = row.get(7)?;
        let local_payload = serde_json::from_str(&local).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                6,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        let remote_payload = serde_json::from_str(&remote).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                7,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        Ok(LocalSyncConflict {
            id: row.get(0)?,
            event_id: row.get(1)?,
            entity_type: row.get(2)?,
            entity_id: row.get(3)?,
            operation: row.get(4)?,
            row_version: row.get(5)?,
            local_payload,
            remote_payload,
            created_at: row.get(8)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Résout un conflit après revue : appliquer le serveur, ou republier la ligne
/// locale avec une version supérieure au dernier état distant.
pub fn resolve_local_conflict(
    conn: &mut Connection,
    conflict_id: i64,
    choice: &str,
) -> CoreResult<()> {
    if !matches!(choice, "server" | "local") {
        return Err(CoreError::Invalid(
            "résolution attendue : server ou local".into(),
        ));
    }
    let tx = conn.transaction()?;
    let conflict: (String, i64, String, String, String, i64, String, String) = tx.query_row(
        "SELECT event_id, server_seq, entity_type, entity_id, operation, row_version, occurred_at, remote_payload \
         FROM sync_local_conflicts WHERE id=?1 AND resolved_at IS NULL",
        [conflict_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?)),
    ).optional()?.ok_or_else(|| CoreError::NotFound("conflit de synchronisation introuvable".into()))?;
    let event = RemoteSyncEvent {
        id: conflict.0.clone(),
        server_seq: conflict.1,
        entity_type: conflict.2.clone(),
        entity_id: conflict.3.clone(),
        operation: conflict.4.clone(),
        row_version: Some(conflict.5),
        occurred_at: conflict.6.clone(),
        payload: serde_json::from_str(&conflict.7).map_err(|error| {
            CoreError::Internal(format!("payload de conflit invalide : {error}"))
        })?,
    };
    let table = table_for_event_type(&event.entity_type).ok_or_else(|| {
        CoreError::Invalid(format!(
            "type de conflit non résoluble : {}",
            event.entity_type
        ))
    })?;
    let schema = table_schema(&tx, table)?;
    let key_values = payload_key_values(&event.payload, &schema)?;
    let local_payload = query_row_payload(&tx, table, &schema, &key_values)?;
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_applying', '1') \
         ON CONFLICT(key) DO UPDATE SET value='1'",
        [],
    )?;

    match choice {
        "server" => {
            let remote = normalize_remote_payload(&tx, table, &event)?;
            insert_or_update_remote_row(
                &tx,
                table,
                &schema,
                &remote,
                &key_values,
                &event.operation,
            )?;
            tx.execute(
                "INSERT INTO sync_entity_versions(entity_type, entity_id, row_version) VALUES (?1, ?2, ?3) \
                 ON CONFLICT(entity_type, entity_id) DO UPDATE SET row_version=MAX(row_version, excluded.row_version)",
                rusqlite::params![event.entity_type, event.entity_id, event.row_version.unwrap_or(1)],
            )?;
        }
        "local" => {
            let (operation, payload) = if let Some(local) = local_payload {
                ("upsert".to_string(), local)
            } else {
                let pending: Option<(String, String)> = tx.query_row(
                    "SELECT operation, payload FROM sync_outbox WHERE entity_type=?1 AND entity_id=?2 AND status='conflict' \
                     ORDER BY local_seq DESC LIMIT 1",
                    rusqlite::params![event.entity_type, event.entity_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                ).optional()?;
                let (operation, payload) = pending.ok_or_else(|| {
                    CoreError::Conflict(
                        "la ligne locale n'existe plus; choisissez la version serveur".into(),
                    )
                })?;
                (
                    operation,
                    serde_json::from_str(&payload).map_err(|error| {
                        CoreError::Internal(format!("payload local invalide : {error}"))
                    })?,
                )
            };
            let version = event
                .row_version
                .unwrap_or(1)
                .checked_add(1)
                .ok_or_else(|| CoreError::Internal("version de synchronisation saturée".into()))?;
            tx.execute(
                "INSERT INTO sync_entity_versions(entity_type, entity_id, row_version) VALUES (?1, ?2, ?3) \
                 ON CONFLICT(entity_type, entity_id) DO UPDATE SET row_version=excluded.row_version",
                rusqlite::params![event.entity_type, event.entity_id, version],
            )?;
            tx.execute(
                "INSERT INTO sync_outbox(event_id, entity_type, entity_id, operation, payload, occurred_at, created_at, row_version) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)",
                rusqlite::params![
                    util::new_id(),
                    event.entity_type,
                    event.entity_id,
                    operation,
                    payload.to_string(),
                    util::now_iso(),
                    version,
                ],
            )?;
        }
        _ => {
            return Err(CoreError::Invalid(
                "résolution attendue : server ou local".into(),
            ))
        }
    }
    let now = util::now_iso();
    tx.execute(
        "UPDATE sync_outbox SET resolved_at=?1, last_error=?2 WHERE entity_type=?3 AND entity_id=?4 AND status='conflict' AND resolved_at IS NULL",
        rusqlite::params![now, format!("conflit résolu en faveur de {choice}"), event.entity_type, event.entity_id],
    )?;
    tx.execute(
        "UPDATE sync_local_conflicts SET resolved_at=?1 WHERE id=?2",
        rusqlite::params![now, conflict_id],
    )?;
    tx.execute(
        "UPDATE sync_inbox SET outcome=?1 WHERE event_id=?2",
        rusqlite::params![format!("resolved_{choice}"), event.id],
    )?;
    tx.execute(
        "INSERT INTO sync_journal(event_id, direction, outcome, detail, occurred_at) VALUES (?1, 'pull', ?2, ?3, ?4)",
        rusqlite::params![event.id, format!("resolved_{choice}"), conflict_id.to_string(), now],
    )?;
    tx.execute(
        "INSERT INTO app_meta(key, value) VALUES ('sync_applying', '0') \
         ON CONFLICT(key) DO UPDATE SET value='0'",
        [],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn record_result(conn: &Connection, result: &OutboxResult) -> CoreResult<()> {
    let now = util::now_iso();
    let (status, synced_at) = match result.verdict.as_str() {
        "applied" | "duplicate" => ("synced", Some(now.as_str())),
        "conflict" => ("conflict", None),
        "rejected" => ("failed", None),
        _ => {
            return Err(CoreError::Invalid(
                "verdict de synchronisation inconnu".into(),
            ))
        }
    };
    let updated = conn.execute(
        "UPDATE sync_outbox SET status=?1, last_error=?2, next_attempt_at=NULL, synced_at=?3 \
         WHERE event_id=?4 AND status='pending'",
        rusqlite::params![status, result.detail, synced_at, result.event_id],
    )?;
    if updated == 0 {
        return Err(CoreError::NotFound(
            "événement de synchronisation introuvable ou déjà traité".into(),
        ));
    }
    conn.execute(
        "INSERT INTO sync_journal (event_id, direction, outcome, detail, occurred_at) VALUES (?1, 'push', ?2, ?3, ?4)",
        rusqlite::params![result.event_id, result.verdict, result.detail, now],
    )?;
    if status == "synced" {
        conn.execute(
            "INSERT INTO app_meta (key, value) VALUES ('sync_last_success_at', ?1) \
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [now],
        )?;
    }
    Ok(())
}

pub fn defer(conn: &Connection, event_id: &str, detail: &str) -> CoreResult<()> {
    let now = util::now_iso();
    let updated = conn.execute(
        "UPDATE sync_outbox SET attempts=attempts+1, last_error=?1, \
         next_attempt_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || MIN(3600, (1 << MIN(attempts + 1, 12))) || ' seconds') \
         WHERE event_id=?2 AND status='pending'",
        rusqlite::params![detail, event_id],
    )?;
    if updated == 0 {
        return Err(CoreError::NotFound(
            "événement de synchronisation introuvable ou déjà traité".into(),
        ));
    }
    conn.execute(
        "INSERT INTO sync_journal (event_id, direction, outcome, detail, occurred_at) VALUES (?1, 'push', 'retry', ?2, ?3)",
        rusqlite::params![event_id, detail, now],
    )?;
    Ok(())
}

pub fn stats(conn: &Connection) -> CoreResult<SyncStats> {
    let (pending, failed, conflicts, synced): (i64, i64, i64, i64) = conn.query_row(
        "SELECT \
         COALESCE(SUM(CASE WHEN o.status='pending' THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN o.status='failed' THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN o.status='conflict' AND o.resolved_at IS NULL \
           AND NOT EXISTS (SELECT 1 FROM sync_local_conflicts c WHERE c.entity_type=o.entity_type AND c.entity_id=o.entity_id AND c.resolved_at IS NULL) \
           THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN o.status='synced' THEN 1 ELSE 0 END), 0) \
         FROM sync_outbox o",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;
    Ok(SyncStats {
        pending,
        failed,
        conflicts: conflicts
            + conn.query_row(
                "SELECT COUNT(*) FROM sync_local_conflicts WHERE resolved_at IS NULL",
                [],
                |row| row.get::<_, i64>(0),
            )?,
        synced,
        last_success_at: config(conn)?.last_success_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outbox_retries_and_records_server_acknowledgements() {
        let conn = crate::db::open_memory().unwrap();
        enqueue_sale(
            &conn,
            "sale-1",
            "VTE-1",
            "2026-12-12T10:00:00Z",
            800,
            0,
            200,
            1_000,
            500,
            None,
            "user-1",
        )
        .unwrap();
        let event = pending(&conn, 20).unwrap().remove(0);
        assert_eq!(event.entity_type, "sale");
        assert_eq!(event.entity_id, "sale-1");
        assert_eq!(event.local_seq, 1);
        assert_eq!(event.payload["total"], 1_000);

        defer(&conn, &event.id, "réseau indisponible").unwrap();
        assert_eq!(pending(&conn, 20).unwrap().len(), 0);
        assert_eq!(stats(&conn).unwrap().pending, 1);

        conn.execute(
            "UPDATE sync_outbox SET next_attempt_at='2000-01-01T00:00:00.000Z' WHERE event_id=?1",
            [&event.id],
        )
        .unwrap();
        record_result(
            &conn,
            &OutboxResult {
                event_id: event.id,
                verdict: "applied".into(),
                detail: None,
            },
        )
        .unwrap();
        let stats = stats(&conn).unwrap();
        assert_eq!(stats.pending, 0);
        assert_eq!(stats.synced, 1);
        assert!(stats.last_success_at.is_some());
    }

    #[test]
    fn cloud_link_configuration_is_persisted() {
        let mut conn = crate::db::open_memory().unwrap();
        configure(&mut conn, "remote-store", "remote-device").unwrap();
        let config = config(&conn).unwrap();
        assert_eq!(config.store_id.as_deref(), Some("remote-store"));
        assert_eq!(config.device_id.as_deref(), Some("remote-device"));
        assert_eq!(config.last_cursor, 0);
    }

    #[test]
    fn business_date_is_used_and_normalized_for_sync_events() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE date_probe (sale_date TEXT, created_at TEXT);")
            .unwrap();
        conn.execute(
            "INSERT INTO date_probe(sale_date, created_at) VALUES ('2026-03-14', '2026-03-16T08:00:00Z')",
            [],
        ).unwrap();
        let expression =
            occurred_at_expression("sales", "probe", &["sale_date".into(), "created_at".into()]);
        let occurred_at: String = conn
            .query_row(
                &format!("SELECT {expression} FROM date_probe probe"),
                [],
                |record| record.get(0),
            )
            .unwrap();
        assert_eq!(occurred_at, "2026-03-14T00:00:00Z");
    }

    #[test]
    fn link_bootstraps_rows_and_triggers_capture_updates_and_deletes() {
        let mut conn = crate::db::open_memory().unwrap();
        conn.execute(
            "INSERT INTO categories(id, name, created_at, updated_at) VALUES ('cat-sync', 'Initial', '2026-01-01', '2026-01-01')",
            [],
        ).unwrap();
        configure(&mut conn, "remote-store", "remote-device").unwrap();

        let events = pending(&conn, 500).unwrap();
        let initial = events
            .iter()
            .find(|event| event.entity_type == "categories" && event.entity_id == "cat-sync")
            .unwrap();
        assert_eq!(initial.row_version, Some(1));
        assert_eq!(initial.payload["name"], "Initial");

        conn.execute(
            "UPDATE categories SET name='Updated', updated_at='2026-01-02' WHERE id='cat-sync'",
            [],
        )
        .unwrap();
        conn.execute("DELETE FROM categories WHERE id='cat-sync'", [])
            .unwrap();
        let events = pending(&conn, 500).unwrap();
        let update = events
            .iter()
            .find(|event| {
                event.entity_type == "categories"
                    && event.entity_id == "cat-sync"
                    && event.payload["name"] == "Updated"
            })
            .unwrap();
        assert_eq!(update.row_version, Some(2));
        let delete = events
            .iter()
            .find(|event| {
                event.entity_type == "categories"
                    && event.entity_id == "cat-sync"
                    && event.operation == "delete"
            })
            .unwrap();
        assert_eq!(delete.payload["_sync_pk"]["id"], "cat-sync");
    }

    #[test]
    fn pull_applies_rows_once_and_persists_cursor() {
        let mut conn = crate::db::open_memory().unwrap();
        let event = RemoteSyncEvent {
            id: "00000000-0000-4000-8000-000000000001".into(),
            entity_type: "categories".into(),
            entity_id: "remote-category".into(),
            operation: "upsert".into(),
            payload: serde_json::json!({
                "id": "remote-category",
                "parent_id": null,
                "code": "REMOTE",
                "name": "Remote category",
                "sort": 1,
                "is_active": 1,
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z"
            }),
            row_version: Some(1),
            occurred_at: "2026-01-01T00:00:00Z".into(),
            server_seq: 10,
        };
        let result = apply_remote(&mut conn, std::slice::from_ref(&event), 10).unwrap();
        assert_eq!(result.applied, 1);
        assert_eq!(result.acknowledged_event_ids, vec![event.id.clone()]);
        let name: String = conn
            .query_row(
                "SELECT name FROM categories WHERE id='remote-category'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Remote category");
        let repeated = apply_remote(&mut conn, &[event], 10).unwrap();
        assert_eq!(repeated.applied, 0);
        assert_eq!(repeated.ignored, 0);
        assert_eq!(config(&conn).unwrap().last_cursor, 10);
    }

    fn category_event(id: &str, name: &str, version: i64, seq: i64) -> RemoteSyncEvent {
        RemoteSyncEvent {
            id: id.into(),
            entity_type: "categories".into(),
            entity_id: "conflicted-category".into(),
            operation: "upsert".into(),
            payload: serde_json::json!({
                "id": "conflicted-category",
                "parent_id": null,
                "code": "CONFLICT",
                "name": name,
                "sort": 1,
                "is_active": 1,
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z"
            }),
            row_version: Some(version),
            occurred_at: "2026-01-01T00:00:00Z".into(),
            server_seq: seq,
        }
    }

    fn make_local_category_conflict(conn: &mut Connection) -> i64 {
        configure(conn, "remote-store", "remote-device").unwrap();
        conn.execute(
            "INSERT INTO categories(id, code, name, created_at, updated_at) \
             VALUES ('conflicted-category', 'CONFLICT', 'Local value', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        ).unwrap();
        let event = category_event(
            "00000000-0000-4000-8000-000000000002",
            "Server value",
            2,
            20,
        );
        let applied = apply_remote(conn, &[event], 20).unwrap();
        assert_eq!(applied.conflicts, 1);
        local_conflicts(conn, 10).unwrap()[0].id
    }

    #[test]
    fn conflict_can_apply_server_version_without_echoing_it() {
        let mut conn = crate::db::open_memory().unwrap();
        let conflict_id = make_local_category_conflict(&mut conn);
        resolve_local_conflict(&mut conn, conflict_id, "server").unwrap();
        let name: String = conn
            .query_row(
                "SELECT name FROM categories WHERE id='conflicted-category'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Server value");
        assert_eq!(stats(&conn).unwrap().conflicts, 0);
        assert!(pending(&conn, 100)
            .unwrap()
            .iter()
            .all(|event| event.entity_id != "conflicted-category"));
    }

    #[test]
    fn conflict_can_keep_local_and_rebase_new_event() {
        let mut conn = crate::db::open_memory().unwrap();
        let conflict_id = make_local_category_conflict(&mut conn);
        resolve_local_conflict(&mut conn, conflict_id, "local").unwrap();
        let name: String = conn
            .query_row(
                "SELECT name FROM categories WHERE id='conflicted-category'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Local value");
        let event = pending(&conn, 100)
            .unwrap()
            .into_iter()
            .find(|event| event.entity_id == "conflicted-category")
            .unwrap();
        assert_eq!(event.row_version, Some(3));
        assert_eq!(event.payload["name"], "Local value");
        assert_eq!(stats(&conn).unwrap().conflicts, 0);
    }
}

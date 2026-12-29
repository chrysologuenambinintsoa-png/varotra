//! Endpoints `/v1/sync` — moteur de synchronisation hors connexion (doc §10).
//!
//! **Push** (`POST /v1/sync/push`) : lots d'événements produits localement
//! (transaction SQLite réussie côté client), appliqués en UNE transaction
//! serveur, verdict par événement (`applied` / `duplicate` / `conflict` /
//! `rejected`). Idempotent par conception : déduplication par
//! `UNIQUE(entity_type, entity_id, local_seq)` + accusés `sync_acks` — un
//! retry réseau ne peut jamais doubler une donnée.
//!
//! **Pull** (`GET /v1/sync/pull`) : delta incrémental par curseur d'appareil
//! (`server_seq`), événements propres de l'appareil et déjà acquittés exclus.
//!
//! **Ack** (`POST /v1/sync/ack`) : met à jour les curseurs serveur (§10.3).
//!
//! Les règles par type d'entité sont dans `sync_rules` (§10.4) : append-only
//! immuable pour les ventes, versionnement strict pour le descriptif, conflits
//! signalisés — jamais de LWW universel.

use axum::async_trait;
use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::request::Parts;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::{AuthUser, DeviceTokenAuth};
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;
use crate::sync_rules::{self, PushVerdict, SyncRule, VersionedOutcome};

// ---------- DTO ----------

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncEventIn {
    /// UUID attribué localement (v4) — identité stable de l'événement côté client.
    pub id: Uuid,
    pub entity_type: String,
    pub entity_id: String,
    /// `upsert` | `delete` | `compensate`.
    pub operation: String,
    #[serde(default)]
    pub payload: serde_json::Value,
    /// Séquence locale de l'appareil (déduplication (type, id, seq)).
    pub local_seq: i64,
    /// Version d'entité pour les règles versionnées (optionnel).
    #[serde(default)]
    pub row_version: Option<i64>,
    /// Horodatage local de l'opération (ISO-8601).
    pub occurred_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncPushRequest {
    pub store_id: Uuid,
    /// Appareil enrôlé actif appartenant au compte (§9.5 — vérifié à chaque push).
    pub device_id: Uuid,
    pub events: Vec<SyncEventIn>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncAck {
    pub event_id: Uuid,
    /// `applied` | `duplicate` | `conflict` | `rejected`.
    pub verdict: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncPushResponse {
    pub acks: Vec<SyncAck>,
    pub server_time: String,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct SyncPullQuery {
    pub store_id: Uuid,
    pub device_id: Uuid,
    /// Curseur `server_seq` du dernier événement déjà reçu (0 au premier pull).
    #[serde(default)]
    pub since: i64,
    #[serde(default = "default_pull_limit")]
    pub limit: i64,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct OfflineCopyQuery {
    #[serde(default)]
    pub since: i64,
    #[serde(default = "default_pull_limit")]
    pub limit: i64,
}

fn default_pull_limit() -> i64 {
    200
}

pub enum SyncAuth {
    User(AuthUser),
    Device(DeviceTokenAuth),
}

#[async_trait]
impl FromRequestParts<AppState> for SyncAuth {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let has_device_token = parts.headers.contains_key("x-device-token");
        let has_bearer = parts
            .headers
            .contains_key(axum::http::header::AUTHORIZATION);
        if has_device_token && has_bearer {
            return Err(AppError::BadRequest(
                "utilisez soit le jeton du compte, soit le jeton appareil".to_string(),
            ));
        }
        if has_device_token {
            let auth =
                <DeviceTokenAuth as FromRequestParts<AppState>>::from_request_parts(parts, state)
                    .await?;
            Ok(Self::Device(auth))
        } else {
            let auth =
                <AuthUser as FromRequestParts<AppState>>::from_request_parts(parts, state).await?;
            Ok(Self::User(auth))
        }
    }
}

async fn require_sync_device(
    pool: &sqlx::PgPool,
    auth: &SyncAuth,
    requested_store_id: Uuid,
    requested_device_id: Uuid,
) -> AppResult<(Uuid, Uuid)> {
    match auth {
        SyncAuth::User(auth) => {
            require_device(pool, &auth.user_id, requested_store_id, requested_device_id).await?;
            Ok((requested_store_id, requested_device_id))
        }
        SyncAuth::Device(auth) => {
            if auth.store_id != requested_store_id || auth.device_id != requested_device_id {
                return Err(AppError::Forbidden(
                    "le magasin ou l'appareil demandé ne correspond pas au terminal authentifié"
                        .to_string(),
                ));
            }
            Ok((auth.store_id, auth.device_id))
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncEventOut {
    pub id: Uuid,
    pub entity_type: String,
    pub entity_id: String,
    pub operation: String,
    pub payload: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_version: Option<i64>,
    pub occurred_at: String,
    pub server_seq: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncPullResponse {
    pub events: Vec<SyncEventOut>,
    /// Curseur à persister localement puis acquitter via `/v1/sync/ack`.
    pub next_cursor: i64,
    pub has_more: bool,
    pub server_time: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncAckRequest {
    pub store_id: Uuid,
    pub device_id: Uuid,
    pub event_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncConflictResolutionRequest {
    pub entity_type: String,
    pub entity_id: String,
    /// `server` keeps the consolidated server state; `local` means a rebased
    /// local version will be pushed immediately after this acknowledgement.
    pub choice: String,
}

// ---------- Helpers ----------

fn validate_operation(op: &str) -> AppResult<()> {
    match op {
        "upsert" | "delete" | "compensate" => Ok(()),
        _ => Err(AppError::BadRequest(format!(
            "opération inconnue : {op} (upsert | delete | compensate)"
        ))),
    }
}

/// L'appareil est-il enrôlé, actif et appartient-il au compte + magasin ?
async fn require_device(
    pool: &sqlx::PgPool,
    user_id: &str,
    store_id: Uuid,
    device_id: Uuid,
) -> AppResult<()> {
    rbac::require_active_member(pool, user_id, store_id).await?;
    let ok: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM devices WHERE id = $1 AND store_id = $2 AND user_id = $3 AND status = 'active'",
    )
    .bind(device_id)
    .bind(store_id)
    .bind(Uuid::parse_str(user_id).map_err(|_| AppError::Unauthorized("compte invalide".to_string()))?)
    .fetch_optional(pool)
    .await?;
    match ok {
        Some(_) => Ok(()),
        None => Err(AppError::Forbidden(
            "appareil inconnu, révoqué ou non lié à ce compte et ce magasin (enrôlement requis, §9.5)".to_string(),
        )),
    }
}

// ---------- Push ----------

/// Push d'un lot d'événements — une transaction serveur pour tout le lot (§10.2).
/// Les ventes hors connexion arrivent ici après leur transaction SQLite locale ;
/// dédupliquées, jamais doublées, conflits tracés (§10.4, scénarios 6-7).
#[utoipa::path(post, path = "/v1/sync/push", tag = "synchronisation",
    security(("bearerAuth" = []), ("deviceToken" = [])),
    request_body = SyncPushRequest,
    responses(
        (status = 200, description = "Accusés par événement", body = SyncPushResponse),
        (status = 400, description = "Lot ou opération invalide"),
        (status = 403, description = "Licence inactive ou appareil non enrôlé"),
        (status = 404, description = "Magasin introuvable ou accès refusé"),
        (status = 413, description = "Lot trop volumineux")
    ))]
pub async fn push(
    State(state): State<AppState>,
    auth: SyncAuth,
    Json(req): Json<SyncPushRequest>,
) -> AppResult<Json<SyncPushResponse>> {
    const MAX_BATCH: usize = 500;
    if req.events.len() > MAX_BATCH {
        return Err(AppError::BadRequest(format!(
            "lot limité à {MAX_BATCH} événements"
        )));
    }
    for ev in &req.events {
        validate_operation(&ev.operation)?;
        if ev.entity_type.trim().is_empty() || ev.entity_id.trim().is_empty() {
            return Err(AppError::BadRequest(
                "entity_type et entity_id requis".to_string(),
            ));
        }
    }
    let (store_id, device_id) =
        require_sync_device(&state.pool, &auth, req.store_id, req.device_id).await?;
    let mut license_tx = state.pool.begin().await?;
    crate::routes::license_guard::ensure_store_operational(&mut license_tx, store_id).await?;
    license_tx.commit().await?;

    let log_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO sync_logs (id, store_id, device_id, direction, status) \
         VALUES ($1, $2, $3, 'push', 'running')",
    )
    .bind(log_id)
    .bind(store_id)
    .bind(device_id)
    .execute(&state.pool)
    .await?;

    let mut tx = state.pool.begin().await?;
    let mut acks = Vec::with_capacity(req.events.len());
    let mut conflicts = 0i64;
    let mut failed = 0i64;
    let mut applied = 0i64;

    for ev in &req.events {
        let verdict = apply_event(&mut tx, store_id, device_id, ev).await?;
        match verdict {
            PushVerdict::Applied => applied += 1,
            PushVerdict::Conflict => conflicts += 1,
            PushVerdict::Rejected(_) => failed += 1,
            PushVerdict::Duplicate => {}
        }
        acks.push(SyncAck {
            event_id: ev.id,
            verdict: verdict_name(&verdict),
            detail: verdict_detail(&verdict),
        });
    }
    let status = if failed == 0 && conflicts == 0 {
        "ok"
    } else if applied > 0 || conflicts > 0 {
        "partial"
    } else {
        "failed"
    };
    // Conformité multi-caisses (Phase 5) : les ventes/sessions/mouvements
    // référencant une caisse non liée au magasin sont ACCEPTÉS (règle absolue :
    // une opération hors connexion n'est jamais rejetée pour cause d'affectation)
    // mais comptés dans le journal — l'administrateur voit les écarts d'affectation.
    let mut unbound_registers = 0i64;
    for ev in &req.events {
        if matches!(
            ev.entity_type.as_str(),
            "sale" | "cash_movement" | "register_session"
        ) {
            let Some(reg_local) = ev.payload.get("register_id").and_then(|v| v.as_str()) else {
                continue;
            };
            let bound: Option<Uuid> = sqlx::query_scalar(
                "SELECT id FROM store_registers WHERE store_id = $1 AND local_id = $2 AND is_active",
            )
            .bind(store_id)
            .bind(reg_local)
            .fetch_optional(&mut *tx)
            .await?;
            if bound.is_none() {
                unbound_registers += 1;
            }
        }
    }
    sqlx::query(
        "UPDATE sync_logs SET finished_at = now(), pushed = $1, failed = $2, conflicts = $3, status = $4, \
         detail = $5 WHERE id = $6",
    )
    .bind(applied)
    .bind(failed)
    .bind(conflicts)
    .bind(status)
    .bind(serde_json::json!({
        "applied": applied, "duplicate": acks.len() as i64 - applied - conflicts - failed,
        "rejected": failed, "conflicts": conflicts,
        "unbound_register_events": unbound_registers
    }))
    .bind(log_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(SyncPushResponse {
        acks,
        server_time: Utc::now().to_rfc3339(),
    }))
}

fn verdict_name(v: &PushVerdict) -> String {
    match v {
        PushVerdict::Applied => "applied".into(),
        PushVerdict::Duplicate => "duplicate".into(),
        PushVerdict::Conflict => "conflict".into(),
        PushVerdict::Rejected(_) => "rejected".into(),
    }
}

fn verdict_detail(v: &PushVerdict) -> Option<String> {
    match v {
        PushVerdict::Rejected(msg) => Some(msg.clone()),
        PushVerdict::Conflict => {
            Some("divergence enregistrée — résolution par le gestionnaire (§10.4)".into())
        }
        _ => None,
    }
}

/// Applique un événement selon la règle de son type d'entité (§10.4).
async fn apply_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    device_id: Uuid,
    ev: &SyncEventIn,
) -> AppResult<PushVerdict> {
    // Déjà acquitté par cet appareil (retry d'un lot traité) → doublon.
    let acked: Option<Uuid> =
        sqlx::query_scalar("SELECT event_id FROM sync_acks WHERE event_id = $1 AND device_id = $2")
            .bind(ev.id)
            .bind(device_id)
            .fetch_optional(&mut **tx)
            .await?;
    if acked.is_some() {
        return Ok(PushVerdict::Duplicate);
    }

    // Garde « périodes clôturées » (Phase 9) : un événement financier/stock daté
    // dans un mois clôturé est rejeté — jamais d'écriture sous une comptabilité
    // figée ; la réouverture (propriétaire) permet de repousser le lot ensuite.
    if crate::routes::compta::PERIOD_GUARDED_ENTITIES.contains(&ev.entity_type.as_str()) {
        if let Some(reason) =
            crate::routes::compta::period_closed(tx, store_id, &ev.occurred_at.to_rfc3339()).await?
        {
            return Ok(PushVerdict::Rejected(reason));
        }
    }

    match sync_rules::rule_for(&ev.entity_type) {
        SyncRule::AppendOnly => {
            // Ventes / paiements / écritures : UUID immuable. Contenu identique
            // déjà reçu → doublon ; contenu différent même UUID → rejet (jamais d'écrasement).
            #[derive(sqlx::FromRow)]
            struct Row {
                payload: serde_json::Value,
            }
            let existing: Vec<Row> = sqlx::query_as(
                "SELECT id, payload FROM sync_events \
                 WHERE store_id = $1 AND entity_type = $2 AND entity_id = $3",
            )
            .bind(store_id)
            .bind(&ev.entity_type)
            .bind(&ev.entity_id)
            .fetch_all(&mut **tx)
            .await?;
            // Aucune occurrence → appliqué ; une occurrence identique → doublon ;
            // une occurrence différente sous le même UUID → rejet (jamais d'écrasement).
            match existing.first() {
                None => {
                    let inserted = insert_event(tx, store_id, device_id, ev).await?;
                    Ok(if inserted {
                        PushVerdict::Applied
                    } else {
                        PushVerdict::Duplicate
                    })
                }
                Some(row) if row.payload == ev.payload => Ok(PushVerdict::Duplicate),
                Some(_) => Ok(PushVerdict::Rejected(format!(
                    "entité append-only « {} » déjà enregistrée avec un contenu différent",
                    ev.entity_type
                ))),
            }
        }
        SyncRule::OrderedEvents => {
            // Mouvements de stock : historique complet, ordonné, jamais écrasé.
            // Rejeu (même lot repoussé après une erreur réseau) → doublon.
            let inserted = insert_event(tx, store_id, device_id, ev).await?;
            Ok(if inserted {
                PushVerdict::Applied
            } else {
                PushVerdict::Duplicate
            })
        }
        SyncRule::Manual => {
            // Inventaires concurrents : divergence signalisée, résolution manuelle.
            #[derive(sqlx::FromRow)]
            struct State {
                payload: serde_json::Value,
            }
            let current: Option<State> = sqlx::query_as(
                "SELECT payload FROM sync_entity_state \
                 WHERE store_id = $1 AND entity_type = $2 AND entity_id = $3 AND deleted_at IS NULL",
            )
            .bind(store_id)
            .bind(&ev.entity_type)
            .bind(&ev.entity_id)
            .fetch_optional(&mut **tx)
            .await?;
            let conflict = current.as_ref().is_some_and(|s| s.payload != ev.payload);
            let inserted = insert_event(tx, store_id, device_id, ev).await?;
            if conflict {
                let remote = current
                    .map(|s| s.payload)
                    .unwrap_or(serde_json::Value::Null);
                record_conflict(
                    tx,
                    store_id,
                    Some(ev.id),
                    &ev.entity_type,
                    &ev.entity_id,
                    ev.payload.clone(),
                    remote,
                    "inventaire-concurrent",
                    Some(device_id),
                )
                .await?;
                return Ok(PushVerdict::Conflict);
            }
            if !inserted {
                return Ok(PushVerdict::Duplicate);
            }
            upsert_state(tx, store_id, ev).await?;
            Ok(PushVerdict::Applied)
        }
        SyncRule::Versioned | SyncRule::StrictVersion => {
            #[derive(sqlx::FromRow)]
            struct State {
                payload: serde_json::Value,
                row_version: i64,
            }
            let current: Option<State> = sqlx::query_as(
                "SELECT payload, row_version FROM sync_entity_state \
                 WHERE store_id = $1 AND entity_type = $2 AND entity_id = $3",
            )
            .bind(store_id)
            .bind(&ev.entity_type)
            .bind(&ev.entity_id)
            .fetch_optional(&mut **tx)
            .await?;
            let incoming_version = ev.row_version.unwrap_or(1);
            let outcome = sync_rules::resolve_versioned(
                current.as_ref().map(|s| (&s.payload, s.row_version)),
                &ev.payload,
                incoming_version,
            );
            match outcome {
                VersionedOutcome::Apply => {
                    let inserted = insert_event(tx, store_id, device_id, ev).await?;
                    upsert_state(tx, store_id, ev).await?;
                    Ok(if inserted { PushVerdict::Applied } else { PushVerdict::Duplicate })
                }
                VersionedOutcome::AlreadyApplied => Ok(PushVerdict::Duplicate),
                VersionedOutcome::Conflict => {
                    insert_event(tx, store_id, device_id, ev).await?;
                    let remote = current.map(|s| s.payload).unwrap_or(serde_json::Value::Null);
                    record_conflict(
                        tx, store_id, Some(ev.id), &ev.entity_type, &ev.entity_id,
                        ev.payload.clone(), remote, "version-divergente", Some(device_id),
                    )
                    .await?;
                    Ok(PushVerdict::Conflict)
                }
                VersionedOutcome::Stale => Ok(PushVerdict::Rejected(format!(
                    "version obsolète (entrante {incoming_version} < serveur {}) — re-pull puis re-base requis",
                    current.map(|s| s.row_version).unwrap_or_default()
                ))),
            }
        }
    }
}

async fn insert_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    device_id: Uuid,
    ev: &SyncEventIn,
) -> AppResult<bool> {
    // Déduplication stricte (type, id, seq) : un même événement re-téléchargé
    // ne crée jamais de seconde ligne (§10.2 étape 4). `false` = déjà présent.
    let inserted = sqlx::query(
        "INSERT INTO sync_events \
         (id, store_id, device_id, entity_type, entity_id, operation, payload, local_seq, row_version, occurred_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
         ON CONFLICT DO NOTHING",
    )
    .bind(ev.id)
    .bind(store_id)
    .bind(device_id)
    .bind(&ev.entity_type)
    .bind(&ev.entity_id)
    .bind(&ev.operation)
    .bind(&ev.payload)
    .bind(ev.local_seq)
    .bind(ev.row_version)
    .bind(ev.occurred_at)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    Ok(inserted > 0)
}

async fn upsert_state(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    ev: &SyncEventIn,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO sync_entity_state (store_id, entity_type, entity_id, payload, row_version, deleted_at, updated_at) \
         VALUES ($1, $2, $3, $4, $5, $6, now()) \
         ON CONFLICT (store_id, entity_type, entity_id) DO UPDATE \
         SET payload = EXCLUDED.payload, row_version = EXCLUDED.row_version, \
             deleted_at = EXCLUDED.deleted_at, updated_at = now()",
    )
    .bind(store_id)
    .bind(&ev.entity_type)
    .bind(&ev.entity_id)
    .bind(&ev.payload)
    .bind(ev.row_version.unwrap_or(1))
    .bind(if ev.operation == "delete" { Some(Utc::now()) } else { None })
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)] // contexte de conflit complet : magasin, événement, entité, deux payloads, règle, appareil exclu
async fn record_conflict(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    store_id: Uuid,
    event_id: Option<Uuid>,
    entity_type: &str,
    entity_id: &str,
    local_payload: serde_json::Value,
    remote_payload: serde_json::Value,
    rule: &str,
    exclude_device: Option<Uuid>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO sync_conflicts \
         (id, store_id, event_id, entity_type, entity_id, local_payload, remote_payload, rule_applied, resolution) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')",
    )
    .bind(Uuid::new_v4())
    .bind(store_id)
    .bind(event_id)
    .bind(entity_type)
    .bind(entity_id)
    .bind(local_payload)
    .bind(remote_payload)
    .bind(rule)
    .execute(&mut **tx)
    .await?;
    // Déclencheur push (Phase 13) : conflit manuel en attente → autres appareils.
    // L'enfilement est transactionnel avec le conflit — jamais notifié sans données.
    let _ = crate::push::enqueue(
        tx,
        store_id,
        "sync_conflict",
        "Conflit de synchronisation en attente",
        &format!("Entité « {entity_type} » diverge entre deux appareils — résolution requise"),
        &serde_json::json!({ "entityType": entity_type, "entityId": entity_id, "rule": rule }),
        exclude_device,
    )
    .await;
    let owner_id: Option<Uuid> =
        sqlx::query_scalar("SELECT owner_account_id FROM stores WHERE id = $1")
            .bind(store_id)
            .fetch_optional(&mut **tx)
            .await?;
    if let Some(owner_id) = owner_id {
        crate::notifications::enqueue(
            tx,
            owner_id,
            "desktop_sync_conflict",
            "Conflit de synchronisation à résoudre",
            &format!("Une divergence a été détectée pour « {entity_type} »."),
            &serde_json::json!({
                "tab": "platform",
                "storeId": store_id,
                "entityType": entity_type,
                "entityId": entity_id
            }),
        )
        .await?;
    }
    Ok(())
}

// ---------- Pull ----------

/// Pull incrémental : delta au-delà du curseur de l'appareil, événements propres
/// et déjà acquittés exclus (§10.3). Cibles v1 : consolidation des entités
/// descriptives + événements append-only du magasin.
#[utoipa::path(get, path = "/v1/sync/pull", tag = "synchronisation",
    security(("bearerAuth" = []), ("deviceToken" = [])),
    params(SyncPullQuery),
    responses(
        (status = 200, description = "Delta d'événements + curseur suivant", body = SyncPullResponse),
        (status = 403, description = "Licence inactive ou appareil non enrôlé"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn pull(
    State(state): State<AppState>,
    auth: SyncAuth,
    Query(q): Query<SyncPullQuery>,
) -> AppResult<Json<SyncPullResponse>> {
    const MAX_PULL: i64 = 500;
    let (store_id, device_id) =
        require_sync_device(&state.pool, &auth, q.store_id, q.device_id).await?;
    let mut license_tx = state.pool.begin().await?;
    crate::routes::license_guard::ensure_store_operational(&mut license_tx, store_id).await?;
    license_tx.commit().await?;

    let limit = q.limit.clamp(1, MAX_PULL);
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        entity_type: String,
        entity_id: String,
        operation: String,
        payload: serde_json::Value,
        row_version: Option<i64>,
        occurred_at: DateTime<Utc>,
        server_seq: i64,
    }
    // Entités consolidées : seuls les événements correspondant à l'état courant
    // (ou antérieurs à tout état) sont utiles aux pairs — un événement dépassé
    // par une version plus récente ne se diffuse pas. Ventes/écritures
    // append-only (row_version NULL côté état) restent diffusées intégralement.
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT e.id, e.entity_type, e.entity_id, e.operation, e.payload, e.row_version, e.occurred_at, e.server_seq \
         FROM sync_events e \
         LEFT JOIN sync_acks a ON a.event_id = e.id AND a.device_id = $3 \
         LEFT JOIN sync_entity_state s \
           ON s.store_id = e.store_id AND s.entity_type = e.entity_type AND s.entity_id = e.entity_id \
         WHERE e.store_id = $1 AND e.server_seq > $2 AND a.id IS NULL \
           AND (e.device_id IS NULL OR e.device_id <> $3) \
           AND NOT (s.row_version IS NOT NULL AND e.row_version IS NOT NULL AND s.row_version > e.row_version) \
         ORDER BY e.server_seq LIMIT $4",
    )
    .bind(store_id)
    .bind(q.since)
    .bind(device_id)
    .bind(limit + 1)
    .fetch_all(&state.pool)
    .await?;

    let has_more = rows.len() as i64 > limit;
    let events: Vec<Row> = rows.into_iter().take(limit as usize).collect();
    let next_cursor = events.last().map(|e| e.server_seq).unwrap_or(q.since);

    sqlx::query(
        "INSERT INTO device_cursors (device_id, store_id, entity_type, last_seq, updated_at) \
         VALUES ($1, $2, '__global__', $3, now()) \
         ON CONFLICT (device_id, store_id, entity_type) DO UPDATE SET last_seq = $3, updated_at = now()",
    )
    .bind(device_id)
    .bind(store_id)
    .bind(q.since)
    .execute(&state.pool)
    .await?;

    let log_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO sync_logs (id, store_id, device_id, direction, finished_at, pulled, status, detail) \
         VALUES ($1, $2, $3, 'pull', now(), $4, 'ok', $5)",
    )
    .bind(log_id)
    .bind(store_id)
    .bind(device_id)
    .bind(events.len() as i64)
    .bind(serde_json::json!({ "since": q.since, "next": next_cursor }))
    .execute(&state.pool)
    .await?;

    Ok(Json(SyncPullResponse {
        events: events
            .into_iter()
            .map(|e| SyncEventOut {
                id: e.id,
                entity_type: e.entity_type,
                entity_id: e.entity_id,
                operation: e.operation,
                payload: e.payload,
                row_version: e.row_version,
                occurred_at: e.occurred_at.to_rfc3339(),
                server_seq: e.server_seq,
            })
            .collect(),
        next_cursor,
        has_more,
        server_time: Utc::now().to_rfc3339(),
    }))
}

/// Read-only full-history stream used by the owner's offline dashboard cache.
/// It does not acknowledge events or enroll the admin workstation as a device.
#[utoipa::path(get, path = "/v1/stores/{id}/offline-copy/pull", tag = "synchronisation",
    security(("bearerAuth" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du magasin"),
        OfflineCopyQuery
    ),
    responses(
        (status = 200, description = "Événements de la copie locale en lecture seule", body = SyncPullResponse),
        (status = 403, description = "Rôle ou licence insuffisants"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn pull_offline_copy(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Query(q): Query<OfflineCopyQuery>,
) -> AppResult<Json<SyncPullResponse>> {
    crate::routes::require_store_role(
        &state.pool,
        &auth.user_id,
        store_id,
        &["owner", "admin", "accountant"],
    )
    .await?;
    let mut license_tx = state.pool.begin().await?;
    crate::routes::license_guard::ensure_store_operational(&mut license_tx, store_id).await?;
    license_tx.commit().await?;

    let limit = q.limit.clamp(1, 500);
    #[derive(sqlx::FromRow)]
    struct Row {
        id: Uuid,
        entity_type: String,
        entity_id: String,
        operation: String,
        payload: serde_json::Value,
        row_version: Option<i64>,
        occurred_at: DateTime<Utc>,
        server_seq: i64,
    }
    let since = q.since.max(0);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, entity_type, entity_id, operation, payload, row_version, occurred_at, server_seq \
         FROM sync_events WHERE store_id = $1 AND server_seq > $2 \
         ORDER BY server_seq LIMIT $3",
    )
    .bind(store_id)
    .bind(since)
    .bind(limit + 1)
    .fetch_all(&state.pool)
    .await?;

    let has_more = rows.len() as i64 > limit;
    let events: Vec<Row> = rows.into_iter().take(limit as usize).collect();
    let next_cursor = events.last().map(|event| event.server_seq).unwrap_or(since);
    Ok(Json(SyncPullResponse {
        events: events
            .into_iter()
            .map(|event| SyncEventOut {
                id: event.id,
                entity_type: event.entity_type,
                entity_id: event.entity_id,
                operation: event.operation,
                payload: event.payload,
                row_version: event.row_version,
                occurred_at: event.occurred_at.to_rfc3339(),
                server_seq: event.server_seq,
            })
            .collect(),
        next_cursor,
        has_more,
        server_time: Utc::now().to_rfc3339(),
    }))
}

// ---------- Ack ----------

/// Accusés de réception client : idempotents, mettent à jour le curseur serveur
/// au `server_seq` maximal des événements acquittés (§10.3).
#[utoipa::path(post, path = "/v1/sync/ack", tag = "synchronisation",
    security(("bearerAuth" = []), ("deviceToken" = [])),
    request_body = SyncAckRequest,
    responses(
        (status = 204, description = "Accusés enregistrés, curseur mis à jour"),
        (status = 403, description = "Appareil non enrôlé"),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn ack(
    State(state): State<AppState>,
    auth: SyncAuth,
    Json(req): Json<SyncAckRequest>,
) -> AppResult<axum::http::StatusCode> {
    let (store_id, device_id) =
        require_sync_device(&state.pool, &auth, req.store_id, req.device_id).await?;
    let mut tx = state.pool.begin().await?;
    for event_id in &req.event_ids {
        sqlx::query(
            "INSERT INTO sync_acks (id, event_id, device_id) VALUES ($1, $2, $3) \
             ON CONFLICT (event_id, device_id) DO NOTHING",
        )
        .bind(Uuid::new_v4())
        .bind(event_id)
        .bind(device_id)
        .execute(&mut *tx)
        .await?;
    }
    // Curseur = seq max des événements acquittés (sauf si inférieur au curseur actuel).
    sqlx::query(
        "INSERT INTO device_cursors (device_id, store_id, entity_type, last_seq, updated_at) \
         SELECT $1, $2, '__global__', COALESCE(MAX(e.server_seq), 0), now() \
         FROM sync_events e WHERE e.id = ANY($3) AND e.store_id = $2 \
         ON CONFLICT (device_id, store_id, entity_type) DO UPDATE \
         SET last_seq = GREATEST(device_cursors.last_seq, EXCLUDED.last_seq), updated_at = now()",
    )
    .bind(device_id)
    .bind(store_id)
    .bind(&req.event_ids)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

/// Marque comme arbitrés les conflits d'une entité après choix explicite d'un
/// administrateur; la décision est auditée et n'efface aucun événement.
#[utoipa::path(post, path = "/v1/stores/{id}/sync/conflicts/resolve", tag = "synchronisation",
    security(("bearerAuth" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du magasin")),
    request_body = SyncConflictResolutionRequest,
    responses(
        (status = 204, description = "Conflit(s) marqués comme arbitrés"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Aucun conflit en attente pour cette entité")
    ))]
pub async fn resolve_conflicts(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
    Json(req): Json<SyncConflictResolutionRequest>,
) -> AppResult<axum::http::StatusCode> {
    if !matches!(req.choice.as_str(), "server" | "local")
        || req.entity_type.trim().is_empty()
        || req.entity_id.trim().is_empty()
        || req.entity_type.len() > 80
        || req.entity_id.len() > 200
    {
        return Err(AppError::BadRequest(
            "type, identifiant ou choix de conflit invalide".into(),
        ));
    }
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.manage").await?;
    let actor = Uuid::parse_str(&auth.user_id)
        .map_err(|_| AppError::Unauthorized("compte invalide".into()))?;
    let mut tx = state.pool.begin().await?;
    let changed = sqlx::query(
        "UPDATE sync_conflicts SET resolution='manual', resolved_by=$1, resolved_at=now() \
         WHERE store_id=$2 AND entity_type=$3 AND entity_id=$4 AND resolution='pending'",
    )
    .bind(actor)
    .bind(store_id)
    .bind(&req.entity_type)
    .bind(&req.entity_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if changed == 0 {
        return Err(AppError::NotFound(
            "aucun conflit en attente pour cette entité".into(),
        ));
    }
    sqlx::query(
        "INSERT INTO audit_log(id, store_id, actor, action, entity_type, entity_id, detail) \
         VALUES ($1, $2, $3, 'sync.conflict.resolved', $4, $5, $6)",
    )
    .bind(Uuid::new_v4())
    .bind(store_id)
    .bind(actor)
    .bind(&req.entity_type)
    .bind(&req.entity_id)
    .bind(serde_json::json!({ "choice": req.choice, "conflicts": changed }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

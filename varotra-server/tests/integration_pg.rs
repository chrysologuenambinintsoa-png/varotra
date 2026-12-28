//! Tests d'intégration bout-en-bout contre un vrai PostgreSQL.
//!
//! Exécution : `VAROTRA_TEST_DATABASE_URL=postgres://… cargo test -p varotra-server \
//!              --test integration_pg -- --ignored`
//!
//! Sans cette variable, les tests s'annulent proprement (aucune base requise
//! pour `cargo test` standard). Ils valident le parcours complet du cahier des
//! charges §9 : création de magasin, activation de licence,
//! invitation + acceptation, enrôlement d'appareils, RBAC et isolation entre
//! magasins, synchronisation idempotente (aucun doublon), révocation d'appareil,
//! suspensions de licence.

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

use varotra_server::config::Config;
use varotra_server::router::build_router;
use varotra_server::state::AppState;

fn test_config() -> Config {
    Config {
        database_url: std::env::var("VAROTRA_TEST_DATABASE_URL").unwrap_or_default(),
        bind_addr: "127.0.0.1:0".to_string(),
        jwt_secret: "secret-integration-0123456789abcdef0123456789abcdef".to_string(),
        access_ttl_secs: 900,
        refresh_ttl_secs: 2_592_000,
        license_grace_days: 7,
        allowed_origins: vec!["http://localhost:1420".to_string()],
        firebase_web_api_key: None,
        cloudflare_turnstile_secret_key: None,
        brevo_api_key: None,
        brevo_sender_email: None,
        brevo_sender_name: "VAROTRA".to_string(),
        support_email: "contact@varotra.site".to_string(),
        platform_admin_emails: vec![],
        license_signing_key_b64: None,
        b2_key_id: None,
        b2_application_key: None,
        b2_bucket_id: None,
        b2_bucket_name: None,
        swagger_enabled: false,
    }
}

async fn setup() -> Option<(axum::Router, sqlx::PgPool)> {
    let url = std::env::var("VAROTRA_TEST_DATABASE_URL").ok()?;
    if url.is_empty() {
        return None;
    }
    // Erreurs internes visibles en test (tracing::error! sans subscriber est muet).
    let _ = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::ERROR)
        .try_init();
    // Base jetable unique par exécution : aucun résidu entre deux runs.
    let admin = sqlx::postgres::PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("connexion admin test PostgreSQL");
    let dbname = format!("varotra_t_{}", uuid::Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE DATABASE {dbname}"))
        .execute(&admin)
        .await
        .expect("création base de test");
    admin.close().await;
    let options: sqlx::postgres::PgConnectOptions =
        url.parse().expect("VAROTRA_TEST_DATABASE_URL invalide");
    let options = options.database(&dbname);
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .expect("connexion test PostgreSQL");
    varotra_server::MIGRATOR
        .run(&pool)
        .await
        .expect("migrations");
    let state = AppState {
        pool: pool.clone(),
        config: Arc::new(test_config()),
    };
    Some((build_router(state), pool))
}

async fn call_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        builder = builder.header("Authorization", format!("Bearer {t}"));
    }
    let request = builder
        .header("Content-Type", "application/json")
        .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
        .unwrap();
    let res = app.clone().oneshot(request).await.unwrap();
    let status = res.status();
    let bytes = axum::body::to_bytes(res.into_body(), 4 << 20)
        .await
        .unwrap();
    let parsed = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, parsed)
}

fn unique(tag: &str) -> String {
    format!("{tag}-{}@test.varotra.mg", uuid::Uuid::new_v4().simple())
}

#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn inscription_refuse_un_email_deja_utilise() {
    let Some((app, _pool)) = setup().await else {
        return;
    };
    let email = unique("doublon");
    let _user = register(&app, &email).await;

    let (status, body) = call_json(
        &app,
        "POST",
        "/v1/auth/register",
        None,
        Some(json!({
            "email": email.to_uppercase(),
            "password": "Mot-de-passe-2026",
            "full_name": "Test Intégration"
        })),
    )
    .await;

    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"], "email déjà utilisé");
}

struct UserCtx {
    token: String,
    user_id: String,
}

async fn register(app: &axum::Router, email: &str) -> UserCtx {
    let (status, body) = call_json(
        app,
        "POST",
        "/v1/auth/register",
        None,
        Some(json!({ "email": email, "password": "Mot-de-passe-2026", "full_name": "Test Intégration" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "register {email} : {body}");
    let user_id = body["id"].as_str().unwrap().to_string();
    let token = varotra_server::auth::tokens::new_access_token(
        "secret-integration-0123456789abcdef0123456789abcdef",
        &user_id,
        None,
        900,
    )
    .unwrap();
    UserCtx { token, user_id }
}

async fn create_test_license(
    pool: &sqlx::PgPool,
    store_id: &str,
    plan_code: &str,
    expires_at: Option<chrono::DateTime<chrono::Utc>>,
    max_devices: Option<i32>,
) -> uuid::Uuid {
    let store_id = uuid::Uuid::parse_str(store_id).unwrap();
    let license_id = uuid::Uuid::new_v4();
    let entitlement_id = (plan_code != "lifetime").then_some(license_id);
    sqlx::query(
        "INSERT INTO store_licenses \
         (id, store_id, plan_code, status, expires_at, max_devices, account_entitlement_id) \
         VALUES ($1, $2, $3, 'pending', $4, $5, $6)",
    )
    .bind(license_id)
    .bind(store_id)
    .bind(plan_code)
    .bind(expires_at)
    .bind(max_devices)
    .bind(entitlement_id)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO license_history (id, store_license_id, event, detail) \
         VALUES ($1, $2, 'issued', $3)",
    )
    .bind(uuid::Uuid::new_v4())
    .bind(license_id)
    .bind(json!({ "plan": plan_code }))
    .execute(pool)
    .await
    .unwrap();
    license_id
}

/// Parcours complet §9 — ignoré sans VAROTRA_TEST_DATABASE_URL.
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn parcours_complet_magasin_licence_invitation_sync() {
    let Some((app, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente — tests d'intégration annulés");
        return;
    };

    // 1. Création d'un compte propriétaire.
    let owner = register(&app, &unique("proprio")).await;

    // 2. Création du magasin.
    let (status, store) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&owner.token),
        Some(json!({ "name": "Magasin Intégration", "city": "Antananarivo" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store}");
    let store_id = store["id"].as_str().unwrap().to_string();

    // 3. Une licence préparée puis activée par le propriétaire.
    let license_id = create_test_license(
        &pool,
        &store_id,
        "pro-2026",
        Some(chrono::Utc::now() + chrono::Duration::days(30)),
        Some(3),
    )
    .await;

    let (status, activated) = call_json(
        &app,
        "POST",
        "/v1/licenses/activate",
        Some(&owner.token),
        Some(json!({ "store_id": store_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{activated}");
    assert_eq!(activated["status"], "active");

    // 4. Enrôlement de l'appareil du propriétaire.
    let (status, d1) = call_json(
        &app,
        "POST",
        "/v1/devices/enroll",
        Some(&owner.token),
        Some(json!({
            "store_id": store_id, "platform": "windows",
            "device_name": "Caisse-1", "hardware_id": unique("hw")
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{d1}");
    let device_owner = d1["id"].as_str().unwrap().to_string();

    // 5. Invitation d'un employé puis acceptation sur un autre compte.
    let (status, inv) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/invitations"),
        Some(&owner.token),
        Some(json!({ "email_or_phone": unique("employe"), "role_code": "manager" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let invitation_token = inv["token"].as_str().unwrap().to_string();

    let employee = register(&app, inv["invitation"]["email_or_phone"].as_str().unwrap()).await;
    let (status, accepted) = call_json(
        &app,
        "POST",
        "/v1/invitations/accept",
        Some(&employee.token),
        Some(json!({ "token": invitation_token })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{accepted}");
    assert_eq!(accepted["role_code"], "manager");

    // 6. RBAC : l'employé (manager) voit les membres mais n'a pas platform.audit.view.
    let (status, members) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/members"),
        Some(&employee.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{members}");
    assert_eq!(members.as_array().unwrap().len(), 2);
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/audit"),
        Some(&employee.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "manager sans platform.audit.view"
    );

    // 7. Enrôlement de l'appareil de l'employé.
    let (status, d2) = call_json(
        &app,
        "POST",
        "/v1/devices/enroll",
        Some(&employee.token),
        Some(json!({
            "store_id": store_id, "platform": "windows",
            "device_name": "Caisse-2", "hardware_id": unique("hw")
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{d2}");
    let device_employee = d2["id"].as_str().unwrap().to_string();

    // 8. Synchronisation : produit v1 → appliqué ; rejoué → doublon (aucun doublon).
    let event_id = uuid::Uuid::new_v4();
    let product_payload = json!({ "name": "Riz 5 kg", "price": 12000 });
    let push_body = |id: uuid::Uuid, seq: i64, payload: Value, version: i64| {
        json!({
            "store_id": store_id, "device_id": device_employee,
            "events": [{
                "id": id, "entity_type": "product", "entity_id": "prod-1",
                "operation": "upsert", "payload": payload,
                "local_seq": seq, "row_version": version,
                "occurred_at": chrono::Utc::now().to_rfc3339()
            }]
        })
    };
    // Même corps poussé depuis l'appareil du propriétaire (étapes 15-16 :
    // après la révocation de l'appareil de l'employé, la gate licence se teste
    // sur un appareil encore actif).
    let push_body_owner = |id: uuid::Uuid, seq: i64, payload: Value, version: i64| {
        json!({
            "store_id": store_id, "device_id": device_owner,
            "events": [{
                "id": id, "entity_type": "product", "entity_id": "prod-1",
                "operation": "upsert", "payload": payload,
                "local_seq": seq, "row_version": version,
                "occurred_at": chrono::Utc::now().to_rfc3339()
            }]
        })
    };
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_body(event_id, 1, product_payload.clone(), 1)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_body(event_id, 1, product_payload.clone(), 1)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        res["acks"][0]["verdict"], "duplicate",
        "retry idempotent : {res}"
    );

    // 9. Vente append-only : appliquée puis rejouée (nouveau local_seq) → doublon, jamais doublée.
    let sale_payload = json!({ "total": 12000, "items": 1 });
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(json!({
            "store_id": store_id, "device_id": device_employee,
            "events": [{ "id": uuid::Uuid::new_v4(), "entity_type": "sale", "entity_id": "sale-1",
                         "operation": "upsert", "payload": sale_payload.clone(), "local_seq": 2,
                         "occurred_at": chrono::Utc::now().to_rfc3339() }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied");
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(json!({
            "store_id": store_id, "device_id": device_employee,
            "events": [{ "id": uuid::Uuid::new_v4(), "entity_type": "sale", "entity_id": "sale-1",
                         "operation": "upsert", "payload": sale_payload.clone(), "local_seq": 3,
                         "occurred_at": chrono::Utc::now().to_rfc3339() }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "duplicate",
        "vente rejouée = doublon, jamais une 2e vente"
    );

    // 10. Vente modifiée sous le même UUID → rejet (append-only immuable, §10.4).
    let (status, res) = call_json(&app, "POST", "/v1/sync/push", Some(&employee.token), Some(json!({
        "store_id": store_id, "device_id": device_employee,
        "events": [{ "id": uuid::Uuid::new_v4(), "entity_type": "sale", "entity_id": "sale-1",
                     "operation": "upsert", "payload": json!({ "total": 99999, "items": 1 }), "local_seq": 4,
                     "occurred_at": chrono::Utc::now().to_rfc3339() }]
    }))).await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "rejected",
        "vente jamais écrasée : {res}"
    );

    // 11. Conflit versionné : même version, contenu différent → conflit tracé.
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_body(
            uuid::Uuid::new_v4(),
            5,
            json!({ "name": "Riz 10 kg", "price": 12000 }),
            1,
        )),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "conflict",
        "divergence même version : {res}"
    );
    let (status, conflicts) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/sync/conflicts"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{conflicts}");
    assert_eq!(conflicts["count"], 1, "{conflicts}");

    // 12. Avance de version (v2) → appliquée ; pull du propriétaire (autre appareil) reçoit le delta.
    let (_, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_body(
            uuid::Uuid::new_v4(),
            6,
            json!({ "name": "Riz 10 kg premium", "price": 24000 }),
            2,
        )),
    )
    .await;
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    let (status, pull) = call_json(
        &app,
        "GET",
        &format!("/v1/sync/pull?store_id={store_id}&device_id={device_owner}&since=0&limit=100"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{pull}");
    // Le propriétaire reçoit le delta : les ventes append-only et l'état courant
    // des entités consolidées — un événement dépassé (v1 obsolète) ne circule pas.
    let events = pull["events"].as_array().unwrap();
    assert!(
        events.len() >= 2,
        "le propriétaire reçoit les événements de l'employé : {}",
        events.len()
    );
    assert!(
        events
            .iter()
            .any(|e| e["entity_type"] == "sale" && e["entity_id"] == "sale-1"),
        "vente de l'employé reçue : {pull}"
    );
    assert!(
        events.iter().any(|e| e["entity_type"] == "product"
            && e["payload"] == json!({ "name": "Riz 10 kg premium", "price": 24000 })),
        "état courant du produit (v2) reçu : {pull}"
    );
    assert!(
        !events.iter().any(|e| e["payload"] == product_payload
            && e["row_version"] == 1
            && e["entity_type"] == "product"),
        "événements obsolètes du produit non poussés au-delà du curseur"
    );
    let next_cursor = pull["next_cursor"].as_i64().unwrap();

    // Deux appareils ont des compteurs local_seq indépendants : le conflit du
    // propriétaire doit être conservé, pas éliminé par la séquence de l'employé.
    let (status, collision) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_body_owner(
            uuid::Uuid::new_v4(),
            1,
            json!({ "name": "Version concurrente propriétaire", "price": 25000 }),
            2,
        )),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{collision}");
    assert_eq!(collision["acks"][0]["verdict"], "conflict", "{collision}");
    let same_local_sequence: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sync_events WHERE store_id=$1 AND entity_type='product' \
         AND entity_id='prod-1' AND local_seq=1",
    )
    .bind(uuid::Uuid::parse_str(&store_id).unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        same_local_sequence, 2,
        "les séquences locales identiques de deux appareils sont distinctes"
    );

    // 13. Isolation multi-magasins : un second propriétaire ne voit rien du magasin A.
    let stranger = register(&app, &unique("etranger")).await;
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/members"),
        Some(&stranger.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "non-membre → 404, jamais 403"
    );
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/sync/pull?store_id={store_id}&device_id={device_owner}&since={next_cursor}"),
        Some(&stranger.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "pull d'un autre magasin refusé"
    );

    // 14. Révocation d'appareil → push immédiatement refusé pour l'appareil révoqué.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/devices/{device_employee}/revoke"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_body(uuid::Uuid::new_v4(), 7, json!({ "x": 1 }), 3)),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "appareil révoqué : {res}");

    // 15. Suspension de licence → push refusé ; réactivation → opérationnel.
    let (_, lic_list) = call_json(
        &app,
        "GET",
        &format!("/v1/licenses/status?store_id={store_id}"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(lic_list["status"], "active", "{lic_list}");
    sqlx::query("UPDATE store_licenses SET status = 'suspended' WHERE id = $1")
        .bind(license_id)
        .execute(&pool)
        .await
        .unwrap();
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_body_owner(
            uuid::Uuid::new_v4(),
            8,
            json!({ "x": 2 }),
            1,
        )),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "licence suspendue → sync refusée : {res}"
    );
    sqlx::query("UPDATE store_licenses SET status = 'active' WHERE id = $1")
        .bind(license_id)
        .execute(&pool)
        .await
        .unwrap();
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_body_owner(
            uuid::Uuid::new_v4(),
            9,
            json!({ "x": 3 }),
            1,
        )),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "licence réactivée → sync OK : {res}"
    );

    // 16. L'audit du magasin reste disponible pour ses membres autorisés.
    let (status, audit) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/audit"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(audit.is_array());

    pool.close().await;
}

/// Migration idempotente : rejouer les migrations ne casse rien (§6 compatibilité).
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn migrations_rejouables() {
    let Some((_, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente");
        return;
    };
    varotra_server::MIGRATOR
        .run(&pool)
        .await
        .expect("rejeu des migrations");
    let has_platform_admin_column: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM information_schema.columns \
         WHERE table_schema = current_schema() AND table_name = 'account_users' \
         AND column_name = 'is_platform_admin')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        !has_platform_admin_column,
        "le rôle admin plateforme doit être supprimé"
    );
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' \
         AND table_name IN ('audit_log','sync_events','sync_entity_state','device_cursors','sync_conflicts',\
         'user_store_memberships','store_registers','register_bindings')",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(tables.len(), 8, "tables Phases 3-5 présentes : {tables:?}");
    pool.close().await;
}

/// Phase 5 — multi-caisses : limite de forfait, affectation caisse↔appareil↔caissier,
/// ventes simultanées de deux caisses sans doublon, consolidation, vente hors caisse
/// liée acceptée mais tracée (règle hors connexion), vue consolidée du propriétaire.
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn multi_caisses_et_consolidation() {
    let Some((app, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente");
        return;
    };

    // 1. Propriétaire + magasin + licence pro-2026 (3 caisses max).
    let owner = register(&app, &unique("proprio")).await;
    let (status, store) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&owner.token),
        Some(json!({ "name": "Magasin Multi-Caisses" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store}");
    let store_id = store["id"].as_str().unwrap().to_string();
    create_test_license(
        &pool,
        &store_id,
        "pro-2026",
        Some(chrono::Utc::now() + chrono::Duration::days(60)),
        Some(5),
    )
    .await;
    let (status, _) = call_json(
        &app,
        "POST",
        "/v1/licenses/activate",
        Some(&owner.token),
        Some(json!({ "store_id": store_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 2. Employé invité + deux appareils enrôlés (une caisse chacun).
    let (status, inv) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/invitations"),
        Some(&owner.token),
        Some(json!({ "email_or_phone": unique("caissier"), "role_code": "manager" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let employee = register(&app, inv["invitation"]["email_or_phone"].as_str().unwrap()).await;
    let (status, accepted) = call_json(
        &app,
        "POST",
        "/v1/invitations/accept",
        Some(&employee.token),
        Some(json!({ "token": inv["token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{accepted}");

    let local1 = uuid::Uuid::new_v4().to_string();
    let local2 = uuid::Uuid::new_v4().to_string();
    let mut devices = Vec::new();
    for (ctx, name) in [(&owner, "Caisse-P"), (&employee, "Caisse-E")] {
        let (status, d) = call_json(
            &app,
            "POST",
            "/v1/devices/enroll",
            Some(&ctx.token),
            Some(json!({
                "store_id": store_id, "platform": "windows",
                "device_name": name, "hardware_id": unique("hw")
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{d}");
        devices.push(d["id"].as_str().unwrap().to_string());
    }
    let (device_owner, device_employee) = (devices[0].clone(), devices[1].clone());

    // 3. Création des caisses : 3 OK (limite pro-2026), la 4e refusée 409.
    let mut register_ids = Vec::new();
    for local in [&local1, &local2] {
        let (status, r) = call_json(
            &app,
            "POST",
            &format!("/v1/stores/{store_id}/registers"),
            Some(&owner.token),
            Some(json!({ "local_id": local, "name": format!("Caisse {local}") })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{r}");
        register_ids.push(r["id"].as_str().unwrap().to_string());
    }
    let (status, r3) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/registers"),
        Some(&owner.token),
        Some(json!({ "local_id": uuid::Uuid::new_v4().to_string(), "name": "Caisse 3" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{r3}");
    let (status, r4) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/registers"),
        Some(&owner.token),
        Some(json!({ "local_id": uuid::Uuid::new_v4().to_string(), "name": "Caisse 4" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "limite de forfait : {r4}");

    // 4. Affectation caisse ↔ appareil ↔ caissier.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/registers/{}/bind", register_ids[0]),
        Some(&owner.token),
        Some(json!({ "device_id": device_owner, "user_id": employee.user_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/registers/{}/bind", register_ids[1]),
        Some(&owner.token),
        Some(json!({ "device_id": device_employee, "user_id": owner.user_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    // Re-affectation : révoque l'ancienne, accepte la nouvelle.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/registers/{}/bind", register_ids[0]),
        Some(&owner.token),
        Some(json!({ "device_id": device_owner, "user_id": owner.user_id })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "ré-affectation OK : ancienne révoquée"
    );

    // 5. Ventes simultanées des deux caisses, hors connexion puis synchronisées — aucun doublon.
    let push_sale = |ctx: &UserCtx, device: &str, reg_local: &str, seq: i64, total: i64| {
        json!({
            "store_id": store_id, "device_id": device,
            "events": [{
                "id": uuid::Uuid::new_v4(), "entity_type": "sale", "entity_id": uuid::Uuid::new_v4().to_string(),
                "operation": "upsert",
                "payload": { "register_id": reg_local, "total": total, "user_id": ctx.user_id },
                "local_seq": seq, "occurred_at": chrono::Utc::now().to_rfc3339()
            }]
        })
    };
    let sale_body = push_sale(&owner, &device_owner, &local1, 1, 12_000);
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(sale_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&employee.token),
        Some(push_sale(&employee, &device_employee, &local2, 1, 8_000)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    // Rejeu réseau de la même vente (même id, même séquence, même payload)
    // → doublon absorbé, jamais comptée deux fois.
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(sale_body),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "duplicate",
        "rejeu = doublon : {res}"
    );

    // Sessions de caisse : ouverture caisse 1, clôture caisse 2 avec écart -500.
    let (status, res) = call_json(&app, "POST", "/v1/sync/push", Some(&owner.token), Some(json!({
        "store_id": store_id, "device_id": device_owner,
        "events": [
            { "id": uuid::Uuid::new_v4(), "entity_type": "register_session", "entity_id": uuid::Uuid::new_v4().to_string(),
              "operation": "upsert", "payload": { "register_id": local1, "status": "open", "opening_float": 100000 },
              "local_seq": 3, "occurred_at": chrono::Utc::now().to_rfc3339() }
        ]
    }))).await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    let (status, res) = call_json(&app, "POST", "/v1/sync/push", Some(&employee.token), Some(json!({
        "store_id": store_id, "device_id": device_employee,
        "events": [
            { "id": uuid::Uuid::new_v4(), "entity_type": "register_session", "entity_id": uuid::Uuid::new_v4().to_string(),
              "operation": "upsert", "payload": { "register_id": local2, "status": "closed", "variance": -500 },
              "local_seq": 2, "occurred_at": chrono::Utc::now().to_rfc3339() },
            { "id": uuid::Uuid::new_v4(), "entity_type": "cash_movement", "entity_id": uuid::Uuid::new_v4().to_string(),
              "operation": "upsert", "payload": { "register_id": local2, "movement_type": "expense", "amount": 2000 },
              "local_seq": 3, "occurred_at": chrono::Utc::now().to_rfc3339() }
        ]
    }))).await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");

    // 6. Vente d'une caisse NON liée : acceptée (règle hors connexion) mais tracée.
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_sale(
            &owner,
            &device_owner,
            "caisse-inconnue",
            4,
            1_000,
        )),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "applied",
        "vente hors connexion jamais rejetée : {res}"
    );
    let detail: serde_json::Value = sqlx::query_scalar(
        "SELECT detail FROM sync_logs WHERE store_id = $1 AND direction = 'push' \
         ORDER BY started_at DESC LIMIT 1",
    )
    .bind(uuid::Uuid::parse_str(&store_id).unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        detail["unbound_register_events"], 1,
        "écart d'affectation tracé : {detail}"
    );

    // 7. Consolidation par caisse (permission reports.view — manager la possède).
    let (status, summary) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/registers/summary"),
        Some(&employee.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{summary}");
    let rows = summary.as_array().unwrap();
    let r1 = rows
        .iter()
        .find(|r| r["register_id"] == json!(register_ids[0]))
        .unwrap();
    let r2 = rows
        .iter()
        .find(|r| r["register_id"] == json!(register_ids[1]))
        .unwrap();
    assert_eq!(r1["sales_total"], 12_000, "caisse 1 : {r1}");
    assert_eq!(r1["sessions_opened"], 1, "{r1}");
    assert_eq!(r2["sales_total"], 8_000, "caisse 2 : {r2}");
    assert_eq!(r2["variance_total"], -500, "écart historisé : {r2}");
    assert_eq!(r2["cash_out"], 2_000, "dépense de caisse consolidée : {r2}");

    // 8. Résumé du magasin : CA = 12000 + 8000 + 1000 (vente hors caisse incluse).
    let (status, store_summary) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/reports/summary"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{store_summary}");
    assert_eq!(store_summary["revenue"], 21_000, "{store_summary}");
    assert_eq!(store_summary["sales_count"], 3);
    assert_eq!(store_summary["variance_total"], -500);
    assert_eq!(store_summary["sync_conflicts_pending"], 0);
    assert_eq!(store_summary["registers_active"], 3);

    // 9. Vue consolidée du propriétaire (reports.consolidated.view).
    let (status, consolidated) = call_json(
        &app,
        "GET",
        "/v1/reports/stores-summary",
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{consolidated}");
    assert_eq!(consolidated["stores"].as_array().unwrap().len(), 1);
    assert_eq!(consolidated["total_revenue"], 21_000, "{consolidated}");

    // 10. Un caissier sans reports.view est refusé : invitation cashier + contrôle.
    let (status, inv2) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/invitations"),
        Some(&owner.token),
        Some(json!({ "email_or_phone": unique("simple-caissier"), "role_code": "cashier" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{inv2}");
    let cashier = register(&app, inv2["invitation"]["email_or_phone"].as_str().unwrap()).await;
    let (status, _) = call_json(
        &app,
        "POST",
        "/v1/invitations/accept",
        Some(&cashier.token),
        Some(json!({ "token": inv2["token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/reports/summary"),
        Some(&cashier.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "cashier sans reports.view : refusé"
    );

    pool.close().await;
}

/// Phase 6-7 — portail fournisseur : inscription, partenariat, commande envoyée,
/// vue, contre-proposition, refus puis acceptation, messagerie, livraison après
/// réception locale validée (§12.5, §13) ; isolation inter-fournisseurs et RBAC.
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn portail_fournisseur_cycle_complet() {
    let Some((app, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente");
        return;
    };

    // 1. Propriétaire + magasin + licence active.
    let owner = register(&app, &unique("proprio")).await;
    let (status, store) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&owner.token),
        Some(json!({ "name": "Magasin Fournisseur", "city": "Antsirabe" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store}");
    let store_id = store["id"].as_str().unwrap().to_string();
    create_test_license(
        &pool,
        &store_id,
        "pro-2026",
        Some(chrono::Utc::now() + chrono::Duration::days(60)),
        Some(3),
    )
    .await;
    let (status, _) = call_json(
        &app,
        "POST",
        "/v1/licenses/activate",
        Some(&owner.token),
        Some(json!({ "store_id": store_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 2. Inscription fournisseur puis connexion via /auth/login standard.
    let supplier_email = unique("fournisseur");
    let (status, sup) = call_json(
        &app,
        "POST",
        "/v1/auth/register-supplier",
        None,
        Some(json!({
            "email": supplier_email, "password": "Mot-de-passe-fournisseur-2026",
            "company_name": "Fournisseur Riz SARL", "contact_name": "Rakoto Jean",
            "phone": "+261 34 11 222 333", "tax_id": "TIN-2026-RIZ"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sup}");
    let supplier_id = sup["supplier_id"].as_str().unwrap().to_string();
    let (status, sup_login) = call_json(
        &app,
        "POST",
        "/v1/auth/login",
        None,
        Some(json!({ "email": supplier_email, "password": "Mot-de-passe-fournisseur-2026" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sup_login}");
    let supplier_token = sup_login["access_token"].as_str().unwrap().to_string();

    // 3. Le fournisseur ne voit aucune commande avant partenariat (portail vide).
    let (status, orders) = call_json(
        &app,
        "GET",
        "/v1/supplier/orders",
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{orders}");
    assert_eq!(orders.as_array().unwrap().len(), 0);

    // 4. Demande de partenariat du magasin — fournisseur inconnu → 404.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/supplier-relationships"),
        Some(&owner.token),
        Some(json!({ "supplier_email": unique("inconnu") })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "fournisseur inconnu : 404");
    let (status, rel) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/supplier-relationships"),
        Some(&owner.token),
        Some(json!({ "supplier_email": supplier_email,
            "commercial_terms": { "remise_globale_pct": 3, "delai_livraison_jours": 7 } })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{rel}");
    assert_eq!(rel["status"], "pending");
    let rel_id = rel["id"].as_str().unwrap().to_string();

    // 5. Le fournisseur accepte le partenariat → actif.
    let (status, rels) = call_json(
        &app,
        "GET",
        "/v1/supplier/relationships",
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rels}");
    assert_eq!(rels[0]["status"], "pending");
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/supplier/relationships/{rel_id}/accept"),
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // 6. Garde : commande vers un fournisseur sans partenariat actif → 409.
    let (status, sup2) = call_json(
        &app,
        "POST",
        "/v1/auth/register-supplier",
        None,
        Some(
            json!({ "email": unique("fournisseur2"), "password": "Mot-de-passe-fournisseur-2026",
            "company_name": "Concurrent SARL" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sup2}");
    let (status, err) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders"),
        Some(&owner.token),
        Some(json!({
            "local_id": uuid::Uuid::new_v4().to_string(),
            "supplier_account_id": sup2["supplier_id"],
            "lines": [{ "name": "Huile 1L", "qty": 5, "unit_price": 8000 }]
        })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "sans partenariat actif : {err}"
    );

    // 7. RBAC : un manager (non owner/admin) n'a pas purchasing.order.send.
    let (status, inv) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/invitations"),
        Some(&owner.token),
        Some(json!({ "email_or_phone": unique("gestionnaire"), "role_code": "manager" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let manager = register(&app, inv["invitation"]["email_or_phone"].as_str().unwrap()).await;
    let (status, _) = call_json(
        &app,
        "POST",
        "/v1/invitations/accept",
        Some(&manager.token),
        Some(json!({ "token": inv["token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, err) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders"),
        Some(&manager.token),
        Some(json!({
            "local_id": uuid::Uuid::new_v4().to_string(),
            "supplier_account_id": supplier_id,
            "lines": [{ "name": "Sucre 1kg", "qty": 2, "unit_price": 3500 }]
        })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "manager sans purchasing.order.send : {err}"
    );

    // 8. Envoi de la commande (owner) — rejeu du même local_id → 409.
    let local_id = uuid::Uuid::new_v4().to_string();
    let order_body = json!({
        "local_id": local_id, "po_no": "PO-2026-001",
        "supplier_account_id": supplier_id,
        "expected_date": "2026-12-20",
        "lines": [
            { "sku": "RIZ5", "name": "Riz 5 kg", "qty": 10, "unit_price": 12000, "unit": "sac" },
            { "sku": "HUIL1", "name": "Huile 1 L", "qty": 24, "unit_price": 8000, "unit": "btl" }
        ],
        "total_amount": 312000,
        "notes": "Livraison avant les fêtes"
    });
    let (status, order) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders"),
        Some(&owner.token),
        Some(order_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{order}");
    assert_eq!(order["status"], "sent");
    let po_id = order["id"].as_str().unwrap().to_string();
    let (status, err) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders"),
        Some(&owner.token),
        Some(order_body),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "rejeu du même local_id : {err}"
    );

    // 9. Le fournisseur voit la commande, la marque vue, propose une contre-offre.
    let (status, list) = call_json(
        &app,
        "GET",
        "/v1/supplier/orders",
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["id"], po_id);
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/supplier/orders/{po_id}/seen"),
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, detail) = call_json(
        &app,
        "GET",
        &format!("/v1/supplier/orders/{po_id}"),
        Some(&supplier_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["status"], "seen");
    let (status, prop) = call_json(&app, "POST", &format!("/v1/supplier/orders/{po_id}/proposals"),
        Some(&supplier_token), Some(json!({
            "lines": [
                { "sku": "RIZ5", "name": "Riz 5 kg", "qty": 8, "unit_price": 11500, "unit": "sac" },
                { "sku": "HUIL1", "name": "Huile 1 L", "qty": 24, "unit_price": 8000, "unit": "btl" }
            ],
            "total_amount": 284000,
            "note": "Stock limité sur le riz — 8 sacs disponibles cette semaine"
        }))).await;
    assert_eq!(status, StatusCode::CREATED, "{prop}");
    let prop_id = prop["proposal_id"].as_str().unwrap().to_string();

    // 10. Le magasin refuse la proposition (retour à seen) puis le fournisseur accepte direct.
    let (status, upd) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders/{po_id}/proposals/{prop_id}/reject"),
        Some(&owner.token),
        Some(json!({ "note": "Besoin des 10 sacs complets" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{upd}");
    assert_eq!(upd["status"], "seen");
    let (status, _upd) = call_json(
        &app,
        "POST",
        &format!("/v1/supplier/orders/{po_id}/accept"),
        Some(&supplier_token),
        Some(json!({ "note": "Confirmation — livraison jeudi" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, detail) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/purchase-orders/{po_id}"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["status"], "accepted");

    // 11. Messagerie commerciale bilatérale sur le fil de la commande.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders/{po_id}/messages"),
        Some(&owner.token),
        Some(json!({ "body": "Livraison possible mercredi matin ?" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/supplier/orders/{po_id}/messages"),
        Some(&supplier_token),
        Some(json!({ "body": "Oui, caméra 8h — bon de livraison fourni." })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_status, detail) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/purchase-orders/{po_id}"),
        Some(&owner.token),
        None,
    )
    .await;
    let messages = detail["messages"].as_array().unwrap();
    assert_eq!(
        messages.len(),
        2,
        "les deux messages sont visibles : {detail}"
    );
    assert_eq!(messages[0]["sender_side"], "store");
    assert_eq!(messages[1]["sender_side"], "supplier");

    // 12. Historique complet du circuit : sent → seen → proposed → seen → accepted.
    let history = detail["history"].as_array().unwrap();
    let statuses: Vec<&str> = history
        .iter()
        .filter_map(|h| h["to_status"].as_str())
        .collect();
    assert_eq!(
        statuses,
        vec!["sent", "seen", "proposed", "seen", "accepted"],
        "historique horodaté : {statuses:?}"
    );

    // 13. Phase 7 — livraison : refusée tant que la commande n'est pas confirmée,
    //     tracée avec la référence de réception une fois réceptionnée localement.
    let (status, order2) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders"),
        Some(&owner.token),
        Some(json!({
            "local_id": uuid::Uuid::new_v4().to_string(), "supplier_account_id": supplier_id,
            "lines": [{ "name": "Sel 500g", "qty": 100, "unit_price": 500 }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{order2}");
    let po2 = order2["id"].as_str().unwrap().to_string();
    let (status, err) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders/{po2}/deliver"),
        Some(&owner.token),
        Some(json!({ "reception_id": uuid::Uuid::new_v4().to_string() })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "livraison d'une commande non confirmée : {err}"
    );
    let (status, _) = call_json(&app, "POST", &format!("/v1/stores/{store_id}/purchase-orders/{po_id}/deliver"),
        Some(&owner.token), Some(json!({ "reception_id": local_id, "note": "Réception validée localement, FIFO appliqué" }))).await;
    assert_eq!(status, StatusCode::OK);
    let (_status, detail) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/purchase-orders/{po_id}"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(detail["status"], "delivered");

    // 14. La 2e commande est annulée (statuts ouverts uniquement).
    let (status, upd) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/purchase-orders/{po2}/cancel"),
        Some(&owner.token),
        Some(json!({ "note": "Quantité regroupée dans PO-2026-001" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{upd}");
    assert_eq!(upd["status"], "canceled");

    // 15. Isolation : le fournisseur 2 ne voit rien du cycle du fournisseur 1.
    let (_status, sup2_login) = call_json(&app, "POST", "/v1/auth/login", None,
        Some(json!({ "email": sup2["email"].as_str().unwrap_or("x@x.mg"), "password": "Mot-de-passe-fournisseur-2026" }))).await;
    if sup2_login["access_token"].as_str().is_some() {
        let sup2_token = sup2_login["access_token"].as_str().unwrap().to_string();
        let (status, _) = call_json(
            &app,
            "GET",
            &format!("/v1/supplier/orders/{po_id}"),
            Some(&sup2_token),
            None,
        )
        .await;
        assert_eq!(
            status,
            StatusCode::NOT_FOUND,
            "commande d'un autre fournisseur : 404"
        );
        let (_status, other) =
            call_json(&app, "GET", "/v1/supplier/orders", Some(&sup2_token), None).await;
        assert_eq!(other.as_array().unwrap().len(), 0);
    }

    // 16. Le fournisseur 1 ne voit pas la commande d'un magasin auquel il n'est pas lié.
    let stranger = register(&app, &unique("proprio2")).await;
    let (status, store2) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&stranger.token),
        Some(json!({ "name": "Autre Magasin" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store2}");
    let store2_id = store2["id"].as_str().unwrap().to_string();
    let (status, order3) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store2_id}/purchase-orders"),
        Some(&stranger.token),
        Some(json!({
            "local_id": uuid::Uuid::new_v4().to_string(),
            "supplier_account_id": supplier_id,
            "lines": [{ "name": "Test", "qty": 1, "unit_price": 100 }]
        })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "magasin 2 sans partenariat → 409 (jamais créée)"
    );
    let _ = order3;

    pool.close().await;
}

/// Phase 9 — comptabilité centrale : consolidation mensuelle depuis les
/// événements répliqués, clôture avec snapshot, garde de synchronisation sur
/// période clôturée, réouverture propriétaire, rapprochement définitif,
/// RBAC (manager sans accounting.view → 403).
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn phase9_compta_consolidation_cloture_garde() {
    use chrono::Datelike;
    let Some((app, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente — tests d'intégration annulés");
        return;
    };

    // 1. Propriétaire + magasin actif.
    let owner = register(&app, &unique("proprio-compta")).await;
    let (status, store) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&owner.token),
        Some(json!({ "name": "Magasin Comptable", "city": "Antananarivo" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store}");
    let store_id = store["id"].as_str().unwrap().to_string();
    create_test_license(
        &pool,
        &store_id,
        "pro-2026",
        Some(chrono::Utc::now() + chrono::Duration::days(30)),
        Some(3),
    )
    .await;
    let (status, activated) = call_json(
        &app,
        "POST",
        "/v1/licenses/activate",
        Some(&owner.token),
        Some(json!({ "store_id": store_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{activated}");
    let (status, d1) = call_json(
        &app,
        "POST",
        "/v1/devices/enroll",
        Some(&owner.token),
        Some(json!({ "store_id": store_id, "platform": "windows", "device_name": "Caisse-1", "hardware_id": unique("hw") })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{d1}");
    let device_owner = d1["id"].as_str().unwrap().to_string();

    let push = |entity_type: &str,
                entity_id: &str,
                payload: Value,
                seq: i64,
                when: chrono::DateTime<chrono::Utc>| {
        json!({
            "store_id": store_id, "device_id": device_owner,
            "events": [{
                "id": uuid::Uuid::new_v4(), "entity_type": entity_type, "entity_id": entity_id,
                "operation": "upsert", "payload": payload, "local_seq": seq,
                "occurred_at": when.to_rfc3339()
            }]
        })
    };

    // 2. Données du mois courant : 2 ventes (15 000), 1 remboursement (2 000),
    //    1 entrée de caisse (15 000), 1 clôture de session avec écart −500.
    let now = chrono::Utc::now();
    let current_month = now.format("%Y-%m").to_string();
    for (etype, eid, payload, seq) in [
        (
            "sale",
            "sale-a1",
            json!({ "register_id": "reg-1", "total": 10_000 }),
            10i64,
        ),
        (
            "sale",
            "sale-a2",
            json!({ "register_id": "reg-1", "total": 5_000 }),
            11,
        ),
        (
            "sale",
            "sale-r1",
            json!({ "register_id": "reg-1", "total": 2_000, "kind": "refund" }),
            12,
        ),
        (
            "cash_movement",
            "cm-1",
            json!({ "register_id": "reg-1", "movement_type": "sale", "amount": 15_000 }),
            13,
        ),
        (
            "register_session",
            "sess-1",
            json!({ "register_id": "reg-1", "status": "closed", "variance": -500 }),
            14,
        ),
    ] {
        let (status, res) = call_json(
            &app,
            "POST",
            "/v1/sync/push",
            Some(&owner.token),
            Some(push(etype, eid, payload, seq, now)),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{res}");
        assert_eq!(
            res["acks"][0]["verdict"], "applied",
            "{etype}/{eid} : {res}"
        );
    }

    // 3. RBAC : un manager (sans accounting.view) ne voit ni périodes ni consolidation.
    let (status, inv) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/invitations"),
        Some(&owner.token),
        Some(json!({ "email_or_phone": unique("caissier-compta"), "role_code": "cashier" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{inv}");
    let manager = register(&app, inv["invitation"]["email_or_phone"].as_str().unwrap()).await;
    let (status, _) = call_json(
        &app,
        "POST",
        "/v1/invitations/accept",
        Some(&manager.token),
        Some(json!({ "token": inv["token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/compta/periods"),
        Some(&manager.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "caissier sans accounting.view"
    );
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/compta/consolidation"),
        Some(&manager.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 4. Consolidation JSON : le mois courant agrège exactement les événements poussés.
    let (status, consol) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/compta/consolidation?months=2"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{consol}");
    assert!(consol["store_code"].is_string(), "code magasin présent");
    let months = consol["months"].as_array().unwrap();
    assert_eq!(months.len(), 2);
    let cur = months.last().unwrap();
    assert_eq!(
        cur["month"],
        current_month.as_str(),
        "fenêtre mensuelle triée"
    );
    assert_eq!(cur["sales_count"], 2, "2 ventes non-remboursement");
    assert_eq!(cur["revenue"], 15_000);
    assert_eq!(cur["refunds"], 2_000);
    assert_eq!(cur["cash_in"], 15_000);
    assert_eq!(cur["variance_total"], -500, "écart de session historisé");
    assert_eq!(cur["events_count"], 5);

    // 5. Export CSV : type MIME et en-tête comptable.
    let builder = Request::builder()
        .method("GET")
        .uri(format!(
            "/v1/stores/{store_id}/compta/consolidation?months=2&format=csv"
        ))
        .header("Authorization", format!("Bearer {}", owner.token))
        .header("Content-Type", "application/json")
        .body(Body::empty())
        .unwrap();
    let res = app.clone().oneshot(builder).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()["content-type"], "text/csv; charset=utf-8");
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
        .await
        .unwrap();
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(text.starts_with(
        "month,sales_count,revenue,refunds,cash_in,cash_out,variance_total,events_count"
    ));
    assert!(
        text.contains(&format!("{current_month},2,15000,2000,15000,0,-500,5")),
        "ligne du mois courant : {text}"
    );

    // 6. Consolidation multi-magasins (propriétaire) : totaux fusionnés.
    let (status, all) = call_json(
        &app,
        "GET",
        "/v1/reports/compta-consolidated?months=2",
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{all}");
    assert_eq!(all["stores"].as_array().unwrap().len(), 1);
    let totals = all["totals"].as_array().unwrap();
    assert_eq!(totals.last().unwrap()["month"], current_month.as_str());
    assert_eq!(
        totals.last().unwrap()["revenue"],
        15_000,
        "fusion des magasins du compte"
    );

    // 7. Clôture du mois courant : snapshot fidèle, statut closed.
    let (status, closed) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{current_month}/close"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{closed}");
    assert_eq!(closed["status"], "closed");
    assert_eq!(
        closed["snapshot"]["revenue"], 15_000,
        "snapshot = agrégats à la clôture"
    );
    assert_eq!(closed["snapshot"]["eventsCount"], 5);

    // 8. Garde : une vente datée dans le mois clôturé est REJETÉE au push.
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push(
            "sale",
            "sale-late",
            json!({ "register_id": "reg-1", "total": 7_000 }),
            20,
            now,
        )),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "rejected",
        "période clôturée protégée : {res}"
    );
    assert!(res["acks"][0]["detail"]
        .as_str()
        .unwrap_or("")
        .contains("clôturée"));

    // 9. Consolidation inchangée après la garde (la vente rejetée n'entre pas).
    let (status, consol2) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/compta/consolidation?months=2"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{consol2}");
    assert_eq!(
        consol2["months"].as_array().unwrap().last().unwrap()["revenue"],
        15_000
    );

    // 10. Clôture d'une période future → 400.
    let future = if now.month() == 12 {
        format!("{}-01", now.year() + 1)
    } else {
        format!("{}-{:02}", now.year(), now.month() + 1)
    };
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{future}/close"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "jamais de clôture d'un mois futur"
    );

    // 11. Réouverture (propriétaire) : la garde tombe, la vente repoussée passe.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{current_month}/reopen"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push(
            "sale",
            "sale-late",
            json!({ "register_id": "reg-1", "total": 7_000 }),
            20,
            now,
        )),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(
        res["acks"][0]["verdict"], "applied",
        "événement repoussé après réouverture : {res}"
    );

    // 12. Re-clôture (snapshot inclut la vente tardive) puis rapprochement définitif.
    let (status, closed2) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{current_month}/close"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{closed2}");
    assert_eq!(
        closed2["snapshot"]["revenue"], 22_000,
        "15 000 + 7 000 après réouverture"
    );
    let (status, rec) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{current_month}/reconcile"),
        Some(&owner.token),
        Some(json!({ "note": "Écart de caisse −500 vérifié, justificatif MG-2026-118" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rec}");
    assert!(rec["reconciled_at"].is_string(), "rapprochement horodaté");

    // 13. Réouverture après rapprochement → 409 (période définitivement figée).
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/stores/{store_id}/compta/periods/{current_month}/reopen"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "période rapprochée : jamais réouverte"
    );

    // 14. La liste des périodes montre la période rapprochée avec sa note.
    let (status, periods) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/compta/periods"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{periods}");
    let arr = periods.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["period_month"], current_month.as_str());
    assert_eq!(
        arr[0]["reconcile_note"],
        "Écart de caisse −500 vérifié, justificatif MG-2026-118"
    );

    pool.close().await;
}

/// Phase 13 — notifications push : enregistrement/révocation de jeton par
/// appareil, enfilement transactionnel au conflit de synchronisation,
/// livraison via l'adapteur (log), visibilité outbox (RBAC plateforme).
#[tokio::test]
#[ignore = "requiert VAROTRA_TEST_DATABASE_URL"]
async fn phase13_push_jetons_outbox_conflits() {
    let Some((app, pool)) = setup().await else {
        eprintln!("SKIP : VAROTRA_TEST_DATABASE_URL absente — tests d'intégration annulés");
        return;
    };

    // 1. Propriétaire + magasin actif + appareil enrôlé.
    let owner = register(&app, &unique("proprio-push")).await;
    let (status, store) = call_json(
        &app,
        "POST",
        "/v1/stores",
        Some(&owner.token),
        Some(json!({ "name": "Magasin Push", "city": "Antananarivo" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{store}");
    let store_id = store["id"].as_str().unwrap().to_string();
    create_test_license(&pool, &store_id, "lifetime", None, None).await;
    let (status, activated) = call_json(
        &app,
        "POST",
        "/v1/licenses/activate",
        Some(&owner.token),
        Some(json!({ "store_id": store_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{activated}");
    assert!(activated["expires_at"].is_null());
    assert!(
        activated["max_devices"].is_null(),
        "aucun plafond d'appareils pour une licence à vie"
    );
    for register_number in 1..=4 {
        let (status, register) = call_json(
            &app,
            "POST",
            &format!("/v1/stores/{store_id}/registers"),
            Some(&owner.token),
            Some(json!({ "local_id": uuid::Uuid::new_v4().to_string(),
                "name": format!("Caisse-{register_number}") })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{register}");
    }
    let (status, d1) = call_json(&app, "POST", "/v1/devices/enroll", Some(&owner.token),
        Some(json!({ "store_id": store_id, "platform": "android", "device_name": "Tablette-1", "hardware_id": unique("hw") }))).await;
    assert_eq!(status, StatusCode::CREATED, "{d1}");
    let device_owner = d1["id"].as_str().unwrap().to_string();

    // 2. Enregistrement du jeton push (appareil du compte → 200).
    let (status, res) = call_json(
        &app,
        "POST",
        &format!("/v1/devices/{device_owner}/push-token"),
        Some(&owner.token),
        Some(json!({ "token": "fcm-token-owner-1" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    assert_eq!(res["registered"], true);
    // Un appareil tiers ne peut pas recevoir un jeton (secret de livraison).
    let stranger = register(&app, &unique("etranger-push")).await;
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/devices/{device_owner}/push-token"),
        Some(&stranger.token),
        Some(json!({ "token": "fcm-token-vole" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "jeton refusé sur appareil tiers"
    );

    // Deuxième appareil du magasin (destinataire) avec son propre jeton —
    // les notifications excluent l'appareil émetteur du conflit.
    let (status, d2) = call_json(&app, "POST", "/v1/devices/enroll", Some(&owner.token),
        Some(json!({ "store_id": store_id, "platform": "android", "device_name": "Tablette-2", "hardware_id": unique("hw2") }))).await;
    assert_eq!(status, StatusCode::CREATED, "{d2}");
    let device_owner2 = d2["id"].as_str().unwrap().to_string();
    for device_number in 3..=4 {
        let (status, device) = call_json(
            &app,
            "POST",
            "/v1/devices/enroll",
            Some(&owner.token),
            Some(json!({ "store_id": store_id, "platform": "windows",
                "device_name": format!("Poste-{device_number}"), "hardware_id": unique("hw") })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{device}");
    }
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/devices/{device_owner2}/push-token"),
        Some(&owner.token),
        Some(json!({ "token": "fcm-token-owner-2" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 3. Conflit de synchronisation : produit v1 puis version divergente →
    //    record_conflict → l'outbox reçoit UNE ligne (appareil à jeton).
    // row_version = version d'entité (conflit si identique + payload divergent) ;
    // local_seq = identité locale de l'événement, toujours distincte (dédup §10.2).
    let push_product = |id: &str, name: &str, seq: i64| {
        json!({
            "store_id": store_id, "device_id": device_owner,
            "events": [{ "id": uuid::Uuid::new_v4(), "entity_type": "product", "entity_id": id,
                         "operation": "upsert", "payload": json!({ "name": name, "price": 12000 }),
                         "local_seq": seq, "row_version": 1,
                         "occurred_at": chrono::Utc::now().to_rfc3339() }]
        })
    };
    let (_status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_product("prod-push", "Riz 5 kg", 1)),
    )
    .await;
    assert_eq!(res["acks"][0]["verdict"], "applied", "{res}");
    let (_status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_product("prod-push", "Riz 5 kg PREMIUM", 2)),
    )
    .await;
    assert_eq!(res["acks"][0]["verdict"], "conflict", "{res}");

    // 4. Outbox (owner/admin, platform.sync.view) : 1 notification pending.
    let (status, outbox) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/push/outbox"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{outbox}");
    let rows = outbox.as_array().unwrap();
    assert_eq!(rows.len(), 1, "un conflit = une notification : {outbox}");
    assert_eq!(rows[0]["kind"], "sync_conflict");
    assert_eq!(rows[0]["status"], "pending");
    assert_eq!(rows[0]["device_id"], device_owner2, "l'émetteur est exclu");
    assert_eq!(rows[0]["payload"]["entityId"], "prod-push");
    // Statut inconnu → 400.
    let (status, _) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/push/outbox?status=inconnu"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // 5. Livraison via l'adapteur (log) : pending → sent.
    let (sent, failed) = varotra_server::push::deliver_pending(&pool)
        .await
        .expect("livraison");
    assert_eq!((sent, failed), (1, 0), "adapteur log : envoyée sans échec");
    let (status, outbox) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/push/outbox?status=sent"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(outbox.as_array().unwrap().len(), 1);

    // 6. Révocation du jeton → les conflits suivants n'enfilent plus rien.
    let (status, res) = call_json(
        &app,
        "DELETE",
        &format!("/v1/devices/{device_owner}/push-token"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{res}");
    let (status, _) = call_json(
        &app,
        "DELETE",
        &format!("/v1/devices/{device_owner2}/push-token"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_status, res) = call_json(
        &app,
        "POST",
        "/v1/sync/push",
        Some(&owner.token),
        Some(push_product("prod-push", "Riz 5 kg SPECIAL", 3)),
    )
    .await;
    assert_eq!(res["acks"][0]["verdict"], "conflict", "{res}");
    let (status, outbox) = call_json(
        &app,
        "GET",
        &format!("/v1/stores/{store_id}/push/outbox"),
        Some(&owner.token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        outbox.as_array().unwrap().len(),
        1,
        "jeton révoqué : aucune nouvelle notification"
    );

    // 7. Jeton vide ou trop long → 400.
    let (status, _) = call_json(
        &app,
        "POST",
        &format!("/v1/devices/{device_owner}/push-token"),
        Some(&owner.token),
        Some(json!({ "token": "   " })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    pool.close().await;
}

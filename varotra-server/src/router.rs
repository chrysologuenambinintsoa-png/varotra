//! Assemblage du routeur : santé, API v1, Swagger UI, tracing HTTP.

use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderValue, Method};
use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;
use utoipa::OpenApi;
use utoipa_swagger_ui::SwaggerUi;

use crate::openapi::ApiDoc;
use crate::routes::{
    audit_routes, auth_routes, compta, devices, files, health, invitations, licenses, members,
    notifications, portal, purchase_orders, push, registers, reports, stores, supplier_portal,
    sync,
};
use crate::state::AppState;

pub fn build_router(state: AppState) -> Router {
    let allowed_origins = state
        .config
        .allowed_origins
        .iter()
        .map(|origin| HeaderValue::from_str(origin).expect("origine CORS validée au démarrage"))
        .collect::<Vec<_>>();
    let cors = CorsLayer::new()
        .allow_origin(allowed_origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
            header::HeaderName::from_static("x-device-token"),
            header::HeaderName::from_static("x-file-name"),
            header::HeaderName::from_static("x-portal-gate-token"),
        ])
        .expose_headers([header::CONTENT_DISPOSITION]);
    let api = Router::new()
        .route("/auth/register", post(auth_routes::register))
        .route("/catalog/plans", get(portal::public_catalog_plans))
        .route("/catalog/faqs", get(portal::public_catalog_faqs))
        .route("/catalog/settings", get(portal::public_catalog_settings))
        .route("/catalog/releases", get(portal::public_catalog_releases))
        .route(
            "/auth/email-availability",
            get(auth_routes::email_availability),
        )
        .route("/auth/login", post(auth_routes::login))
        .route(
            "/auth/two-factor/resend",
            post(auth_routes::resend_two_factor),
        )
        .route(
            "/auth/two-factor/verify",
            post(auth_routes::verify_two_factor),
        )
        .route("/auth/refresh", post(auth_routes::refresh))
        .route("/auth/logout", post(auth_routes::logout))
        .route("/auth/me", get(auth_routes::me))
        .route("/portal/captcha", get(portal::create_captcha))
        .route("/portal/turnstile/verify", post(portal::verify_turnstile))
        .route("/portal/plans", get(portal::list_plans))
        .route("/portal/auth/google", post(auth_routes::google_login))
        .route("/portal/auth/register", post(portal::web_register))
        .route("/portal/auth/login", post(portal::web_login))
        .route(
            "/portal/auth/password-reset/request",
            post(portal::request_password_reset),
        )
        .route(
            "/portal/auth/password-reset/confirm",
            post(portal::confirm_password_reset),
        )
        .route(
            "/portal/license-requests",
            post(portal::create_license_request).get(portal::my_license_requests),
        )
        .route(
            "/portal/license-requests/:id/download",
            get(portal::download_license),
        )
        .route(
            "/portal/profile",
            get(portal::get_profile).patch(portal::update_profile),
        )
        .route(
            "/portal/profile/avatar",
            axum::routing::put(portal::update_profile_avatar),
        )
        .route("/portal/profile/password", post(portal::change_password))
        .route(
            "/portal/profile/sessions",
            axum::routing::delete(portal::revoke_profile_sessions),
        )
        .route(
            "/portal/profile/deactivate",
            post(portal::deactivate_account),
        )
        .route("/portal/notifications", get(notifications::portal_list))
        .route(
            "/portal/notifications/read-all",
            post(notifications::portal_mark_all_read),
        )
        .route(
            "/portal/notifications/:id/read",
            post(notifications::portal_mark_read),
        )
        .route(
            "/portal/push-token",
            post(notifications::register_portal_push_token)
                .delete(notifications::revoke_portal_push_token),
        )
        .route(
            "/portal/tickets",
            get(portal::my_tickets).post(portal::create_ticket),
        )
        .route("/portal/faqs", get(portal::client_faqs))
        .route(
            "/portal/admin/license-requests",
            get(portal::admin_license_requests),
        )
        .route(
            "/portal/admin/license-requests/:id/decision",
            post(portal::decide_license_request),
        )
        .route("/portal/admin/users", get(portal::admin_users))
        .route("/portal/admin/stores", get(portal::admin_stores))
        .route("/portal/admin/devices", get(portal::admin_devices))
        .route("/portal/admin/alerts", get(portal::admin_alerts))
        .route("/portal/admin/tickets", get(portal::admin_tickets))
        .route(
            "/portal/admin/tickets/:id/reply",
            post(portal::reply_ticket),
        )
        .route("/portal/admin/audit-logs", get(portal::admin_audit_logs))
        .route(
            "/portal/admin/settings",
            get(portal::get_site_settings).put(portal::save_site_settings),
        )
        .route(
            "/portal/admin/faqs",
            get(portal::list_faqs).post(portal::create_faq),
        )
        .route(
            "/portal/admin/faqs/:id",
            axum::routing::delete(portal::delete_faq),
        )
        .route(
            "/portal/admin/users/:id/status",
            axum::routing::patch(portal::set_user_status),
        )
        .route(
            "/auth/register-supplier",
            post(supplier_portal::register_supplier),
        )
        .route(
            "/stores",
            post(stores::create_store).get(stores::list_stores),
        )
        .route("/stores/:id", get(stores::get_store))
        // RBAC, invitations, appareils, membres, audit (Phase 3, §16)
        .route(
            "/stores/:id/invitations",
            post(invitations::create_invitation).get(invitations::list_invitations),
        )
        .route("/stores/:id/devices", get(devices::list_devices))
        .route(
            "/stores/:id/pairing-codes",
            post(devices::create_pairing_code),
        )
        .route("/stores/:id/members", get(members::list_members))
        .route(
            "/stores/:id/members/:user_id",
            axum::routing::patch(members::update_member),
        )
        .route("/stores/:id/audit", get(audit_routes::store_audit))
        .route(
            "/stores/:id/sync/conflicts",
            get(audit_routes::store_sync_conflicts),
        )
        .route(
            "/stores/:id/sync/conflicts/resolve",
            post(sync::resolve_conflicts),
        )
        .route(
            "/stores/:id/offline-copy/pull",
            get(sync::pull_offline_copy),
        )
        .route("/invitations/mine", get(invitations::my_invitations))
        .route("/invitations/accept", post(invitations::accept_invitation))
        .route(
            "/invitations/:id/revoke",
            post(invitations::revoke_invitation),
        )
        .route("/devices/pair", post(devices::pair_device))
        .route("/devices/me", get(devices::device_profile))
        .route("/devices/me/notifications", get(notifications::device_list))
        .route(
            "/devices/me/notifications/read-all",
            post(notifications::device_mark_all_read),
        )
        .route(
            "/devices/me/notifications/:id/read",
            post(notifications::device_mark_read),
        )
        .route("/devices/enroll", post(devices::enroll_device))
        .route("/devices/:id", axum::routing::patch(devices::update_device))
        .route("/devices/:id/revoke", post(devices::revoke_device))
        .route("/devices/:id/heartbeat", post(devices::device_heartbeat))
        .route("/files", post(files::upload))
        .route("/files/:id", get(files::download).delete(files::delete))
        // Multi-caisses et consolidation (Phase 5, §E)
        .route(
            "/stores/:id/registers",
            post(registers::create_register).get(registers::list_registers),
        )
        .route(
            "/stores/:id/registers/summary",
            get(registers::registers_summary),
        )
        .route(
            "/stores/:id/registers/:register_id/bind",
            post(registers::bind_register),
        )
        .route(
            "/stores/:id/registers/:register_id/unbind",
            post(registers::unbind_register),
        )
        .route("/stores/:id/reports/summary", get(reports::store_summary))
        .route(
            "/reports/stores-summary",
            get(reports::owner_stores_summary),
        )
        // Comptabilité centrale — consolidation, périodes clôturées (Phase 9)
        // Notifications push (Phase 13) — jetons appareils + outbox magasin
        .route(
            "/devices/:id/push-token",
            post(push::set_push_token).delete(push::revoke_push_token),
        )
        .route("/stores/:id/push/outbox", get(push::store_outbox))
        .route("/stores/:id/compta/periods", get(compta::list_periods))
        .route(
            "/stores/:id/compta/periods/:month/close",
            post(compta::close_period),
        )
        .route(
            "/stores/:id/compta/periods/:month/reopen",
            post(compta::reopen_period),
        )
        .route(
            "/stores/:id/compta/periods/:month/reconcile",
            post(compta::reconcile_period),
        )
        .route(
            "/stores/:id/compta/consolidation",
            get(compta::store_consolidation),
        )
        .route(
            "/reports/compta-consolidated",
            get(compta::owner_consolidation),
        )
        // Portail fournisseur — commandes multi-parties (Phase 6, §13)
        .route(
            "/stores/:id/supplier-relationships",
            post(purchase_orders::create_relationship).get(purchase_orders::list_relationships),
        )
        .route(
            "/stores/:id/supplier-relationships/:rel_id/end",
            post(purchase_orders::end_relationship),
        )
        .route(
            "/stores/:id/purchase-orders",
            post(purchase_orders::create_purchase_order).get(purchase_orders::list_purchase_orders),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id",
            get(purchase_orders::get_purchase_order),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id/cancel",
            post(purchase_orders::cancel_purchase_order),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id/proposals/:prop_id/accept",
            post(purchase_orders::accept_proposal),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id/proposals/:prop_id/reject",
            post(purchase_orders::reject_proposal),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id/messages",
            post(purchase_orders::post_order_message),
        )
        .route(
            "/stores/:id/purchase-orders/:po_id/deliver",
            post(purchase_orders::deliver_purchase_order),
        )
        .route(
            "/supplier/relationships",
            get(supplier_portal::list_relationships),
        )
        .route(
            "/supplier/relationships/:rel_id/accept",
            post(supplier_portal::accept_relationship),
        )
        .route(
            "/supplier/relationships/:rel_id/reject",
            post(supplier_portal::reject_relationship),
        )
        .route(
            "/supplier/relationships/:rel_id/end",
            post(supplier_portal::end_relationship),
        )
        .route("/supplier/orders", get(supplier_portal::list_orders))
        .route("/supplier/orders/:po_id", get(supplier_portal::get_order))
        .route(
            "/supplier/orders/:po_id/seen",
            post(supplier_portal::mark_seen),
        )
        .route(
            "/supplier/orders/:po_id/accept",
            post(supplier_portal::accept_order),
        )
        .route(
            "/supplier/orders/:po_id/reject",
            post(supplier_portal::reject_order),
        )
        .route(
            "/supplier/orders/:po_id/proposals",
            post(supplier_portal::create_proposal),
        )
        .route(
            "/supplier/orders/:po_id/messages",
            post(supplier_portal::post_message),
        )
        // Synchronisation hors connexion (Phase 4, §10)
        .route("/sync/push", post(sync::push))
        .route("/sync/pull", get(sync::pull))
        .route("/sync/ack", post(sync::ack))
        // Licences
        .route("/licenses/redeem", post(licenses::redeem_license_code))
        .route("/licenses/status", get(licenses::license_status))
        .route("/licenses/claim", post(licenses::claim_license))
        .route("/licenses/activate", post(licenses::activate_license));
    let api = api.route_layer(axum::middleware::from_fn_with_state(
        state.clone(),
        crate::auth::portal_gate::require_portal_gate,
    ));

    let router = Router::new()
        .route("/health", get(health::health))
        .route("/health/ready", get(health::ready))
        .nest("/v1", api)
        .route_layer(DefaultBodyLimit::max(10 * 1024 * 1024))
        .layer(cors)
        .layer(TraceLayer::new_for_http());
    let router = if state.config.swagger_enabled {
        router.merge(SwaggerUi::new("/swagger-ui").url("/api-docs/openapi.json", ApiDoc::openapi()))
    } else {
        router
    };
    router.with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::tokens;
    use crate::config::Config;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use chrono::Utc;
    use std::sync::Arc;
    use tower::ServiceExt;

    /// Pool « paresseux » : aucune connexion réelle n'est ouverte tant qu'
    /// aucune requête SQL n'est exécutée. Les tests ici n'en exécutent pas.
    fn test_state() -> AppState {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .connect_lazy("postgres://tests:tests@127.0.0.1:5/inexistant")
            .expect("pool paresseux");
        let config = Config {
            database_url: "postgres://tests:tests@127.0.0.1:5/inexistant".to_string(),
            bind_addr: "127.0.0.1:0".to_string(),
            jwt_secret: "secret-de-test-0123456789abcdef0123456789abcdef".to_string(),
            access_ttl_secs: 900,
            refresh_ttl_secs: 2_592_000,
            license_grace_days: 7,
            allowed_origins: vec!["http://localhost:1420".to_string()],
            firebase_web_api_key: None,
            firebase_service_account_json: None,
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
            swagger_enabled: true,
        };
        AppState {
            pool,
            config: Arc::new(config),
        }
    }

    async fn call(
        app: Router,
        method: &str,
        uri: &str,
        headers: &[(&str, &str)],
        body: Option<&str>,
    ) -> axum::response::Response {
        let mut builder = Request::builder().method(method).uri(uri);
        for (k, v) in headers {
            builder = builder.header(*k, *v);
        }
        let body = match body {
            Some(s) => Body::from(s.to_string()),
            None => Body::empty(),
        };
        app.oneshot(builder.body(body).unwrap()).await.unwrap()
    }

    fn make_token(typ: &str, ttl_secs: i64) -> String {
        let now = Utc::now().timestamp();
        let claims = tokens::Claims {
            sub: "00000000-0000-0000-0000-000000000001".to_string(),
            typ: typ.to_string(),
            iat: now,
            exp: now + ttl_secs,
            store_id: None,
        };
        tokens::encode_token("secret-de-test-0123456789abcdef0123456789abcdef", &claims).unwrap()
    }

    #[tokio::test]
    async fn health_repond_200() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/health", &[], None).await;
        assert_eq!(res.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn contrat_openapi_serve() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/api-docs/openapi.json", &[], None).await;
        assert_eq!(res.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn license_code_redeem_rejects_malformed_input_without_database_access() {
        let app = build_router(test_state());
        let res = call(
            app,
            "POST",
            "/v1/licenses/redeem",
            &[("Content-Type", "application/json")],
            Some(r#"{"activation_code":"BAD"}"#),
        )
        .await;
        assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn license_code_redeem_allows_browser_preflight() {
        let app = build_router(test_state());
        let res = call(
            app,
            "OPTIONS",
            "/v1/licenses/redeem",
            &[
                ("Origin", "http://localhost:1420"),
                ("Access-Control-Request-Method", "POST"),
                ("Access-Control-Request-Headers", "content-type"),
            ],
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers().get("access-control-allow-origin").unwrap(),
            "http://localhost:1420"
        );
    }

    #[tokio::test]
    async fn cors_rejete_une_origine_non_autorisee() {
        let app = build_router(test_state());
        let res = call(
            app,
            "OPTIONS",
            "/v1/licenses/redeem",
            &[
                ("Origin", "https://attaque.example"),
                ("Access-Control-Request-Method", "POST"),
                ("Access-Control-Request-Headers", "content-type"),
            ],
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK);
        assert!(res.headers().get("access-control-allow-origin").is_none());
    }

    #[tokio::test]
    async fn stores_sans_jeton_rejete_401() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/v1/stores", &[], None).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn offline_copy_sans_jeton_rejete_401() {
        let app = build_router(test_state());
        let res = call(
            app,
            "GET",
            "/v1/stores/00000000-0000-0000-0000-000000000001/offline-copy/pull?since=0&limit=500",
            &[],
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn jeton_expire_rejete_401() {
        let app = build_router(test_state());
        let token = make_token(tokens::TOKEN_TYPE_ACCESS, -10);
        let res = call(
            app,
            "GET",
            "/v1/stores",
            &[("Authorization", &format!("Bearer {token}"))],
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn refresh_token_n_ouvre_pas_les_routes_metier() {
        let app = build_router(test_state());
        // Jeton de type "refresh" (opaque côté serveur) : ne doit pas ouvrir les routes métier.
        let token = make_token("refresh", 3_600);
        let res = call(
            app,
            "GET",
            "/v1/stores",
            &[("Authorization", &format!("Bearer {token}"))],
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn login_champs_manquants_422() {
        let app = build_router(test_state());
        // JSON syntaxiquement valide mais email/password absents → rejet de
        // désérialisation (422). Une syntaxe invalide renverrait 400.
        let res = call(
            app,
            "POST",
            "/v1/auth/login",
            &[("Content-Type", "application/json")],
            Some("{}"),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[tokio::test]
    async fn readiness_sans_base_503() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/health/ready", &[], None).await;
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    // ---------- Phase 3-4 : garde-fous des nouvelles routes (sans base) ----------

    #[tokio::test]
    async fn sync_pull_sans_jeton_rejete_401() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/v1/sync/pull?store_id=00000000-0000-0000-0000-000000000001&device_id=00000000-0000-0000-0000-000000000002", &[], None).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn device_profile_sans_jeton_appareil_rejete_401() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/v1/devices/me", &[], None).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn sync_push_avec_refresh_token_rejete_401() {
        let app = build_router(test_state());
        // Un refresh token n'ouvre jamais les routes métier, sync comprise.
        let token = make_token("refresh", 3_600);
        let body = r#"{"store_id":"00000000-0000-0000-0000-000000000001","device_id":"00000000-0000-0000-0000-000000000002","events":[]}"#;
        let res = call(
            app,
            "POST",
            "/v1/sync/push",
            &[
                ("Authorization", &format!("Bearer {token}")),
                ("Content-Type", "application/json"),
            ],
            Some(body),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn routes_audit_et_gestion_magasin_sans_jeton_rejetees_401() {
        for (method, uri) in [
            (
                "GET",
                "/v1/stores/00000000-0000-0000-0000-000000000003/audit",
            ),
            (
                "GET",
                "/v1/stores/00000000-0000-0000-0000-000000000003/members",
            ),
            (
                "GET",
                "/v1/stores/00000000-0000-0000-0000-000000000003/devices",
            ),
            (
                "POST",
                "/v1/stores/00000000-0000-0000-0000-000000000003/sync/conflicts/resolve",
            ),
            ("GET", "/v1/invitations/mine"),
        ] {
            let res = call(build_router(test_state()), method, uri, &[], None).await;
            assert_eq!(
                res.status(),
                StatusCode::UNAUTHORIZED,
                "{uri} doit exiger un jeton"
            );
        }
    }

    #[tokio::test]
    async fn routes_portail_et_admin_protegees_sans_jeton() {
        for (method, uri) in [
            ("GET", "/v1/portal/license-requests"),
            ("GET", "/v1/portal/notifications"),
            ("POST", "/v1/portal/notifications/read-all"),
            ("GET", "/v1/portal/admin/license-requests"),
            ("GET", "/v1/portal/admin/users"),
            ("GET", "/v1/portal/admin/stores"),
            ("GET", "/v1/portal/admin/devices"),
            ("GET", "/v1/portal/admin/alerts"),
            (
                "POST",
                "/v1/portal/admin/license-requests/00000000-0000-0000-0000-000000000001/decision",
            ),
            (
                "PATCH",
                "/v1/portal/admin/users/00000000-0000-0000-0000-000000000001/status",
            ),
        ] {
            let response = call(build_router(test_state()), method, uri, &[], None).await;
            assert!(
                response.status() == StatusCode::UNAUTHORIZED
                    || response.status() == StatusCode::FORBIDDEN,
                "{uri} doit exiger une vérification anti-robot et une session"
            );
        }
    }

    #[tokio::test]
    async fn routes_notifications_appareil_exigent_un_jeton_appareil() {
        for (method, uri) in [
            ("GET", "/v1/devices/me/notifications"),
            ("POST", "/v1/devices/me/notifications/read-all"),
        ] {
            let response = call(build_router(test_state()), method, uri, &[], None).await;
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{uri}");
        }
    }

    #[tokio::test]
    async fn routes_portail_exigent_une_preuve_turnstile() {
        let response = call(
            build_router(test_state()),
            "GET",
            "/v1/portal/plans",
            &[],
            None,
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn routes_administration_plateforme_supprimees() {
        for (method, uri) in [
            ("POST", "/v1/auth/bootstrap-admin"),
            ("GET", "/v1/admin/stores"),
            ("GET", "/v1/admin/audit"),
            ("POST", "/v1/admin/licenses"),
            ("POST", "/v1/admin/license-activation-codes"),
        ] {
            let res = call(build_router(test_state()), method, uri, &[], None).await;
            assert_eq!(
                res.status(),
                StatusCode::NOT_FOUND,
                "{uri} doit être absent"
            );
        }
    }

    #[tokio::test]
    async fn accept_invitation_sans_jeton_rejete_401() {
        let app = build_router(test_state());
        let res = call(
            app,
            "POST",
            "/v1/invitations/accept",
            &[("Content-Type", "application/json")],
            Some(r#"{"token":"abc"}"#),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn contrat_openapi_expose_les_routes_phases_3_4() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/api-docs/openapi.json", &[], None).await;
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
            .await
            .unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let paths = doc["paths"].as_object().expect("paths présents");
        for route in [
            "/v1/sync/push",
            "/v1/sync/pull",
            "/v1/sync/ack",
            "/v1/stores/{id}/sync/conflicts/resolve",
            "/v1/invitations/accept",
            "/v1/devices/enroll",
            "/v1/devices/pair",
            "/v1/devices/me",
            "/v1/devices/{id}",
            "/v1/stores/{id}/pairing-codes",
            "/v1/stores/{id}/members",
            "/v1/stores/{id}/audit",
        ] {
            assert!(
                paths.contains_key(route),
                "route manquante du contrat : {route}"
            );
        }
        assert!(!paths.contains_key("/v1/auth/bootstrap-admin"));
        assert!(!paths.keys().any(|path| path.starts_with("/v1/admin/")));
        assert_eq!(
            doc["components"]["securitySchemes"]["deviceToken"]["name"],
            "x-device-token"
        );
        assert!(doc["paths"]["/v1/sync/push"]["post"]["security"]
            .as_array()
            .unwrap()
            .iter()
            .any(|requirement| requirement.get("deviceToken").is_some()));
    }

    // ---------- Phase 5 : multi-caisses et consolidation ----------

    #[tokio::test]
    async fn routes_caisses_et_rapports_sans_jeton_rejetees_401() {
        for (method, uri) in [
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/registers"),
            ("GET", "/v1/stores/00000000-0000-0000-0000-000000000001/registers"),
            ("GET", "/v1/stores/00000000-0000-0000-0000-000000000001/registers/summary"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/registers/00000000-0000-0000-0000-000000000002/bind"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/registers/00000000-0000-0000-0000-000000000002/unbind"),
            ("GET", "/v1/stores/00000000-0000-0000-0000-000000000001/reports/summary"),
            ("GET", "/v1/reports/stores-summary"),
        ] {
            let res = call(build_router(test_state()), method, uri, &[], None).await;
            assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{uri} doit exiger un jeton");
        }
    }

    #[tokio::test]
    async fn contrat_openapi_expose_les_routes_phase_5() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/api-docs/openapi.json", &[], None).await;
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
            .await
            .unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let paths = doc["paths"].as_object().expect("paths présents");
        for route in [
            "/v1/stores/{id}/registers",
            "/v1/stores/{id}/registers/summary",
            "/v1/stores/{id}/registers/{register_id}/bind",
            "/v1/stores/{id}/registers/{register_id}/unbind",
            "/v1/stores/{id}/reports/summary",
            "/v1/reports/stores-summary",
        ] {
            assert!(
                paths.contains_key(route),
                "route manquante du contrat : {route}"
            );
        }
    }

    // ---------- Phase 6 : portail fournisseur ----------

    #[tokio::test]
    async fn routes_portail_fournisseur_sans_jeton_rejetees_401() {
        for (method, uri) in [
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders"),
            ("GET", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders"),
            ("GET", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders/00000000-0000-0000-0000-000000000002"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders/00000000-0000-0000-0000-000000000002/cancel"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders/00000000-0000-0000-0000-000000000002/proposals/00000000-0000-0000-0000-000000000003/accept"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders/00000000-0000-0000-0000-000000000002/messages"),
            ("POST", "/v1/stores/00000000-0000-0000-0000-000000000001/purchase-orders/00000000-0000-0000-0000-000000000002/deliver"),
            ("GET", "/v1/supplier/relationships"),
            ("GET", "/v1/supplier/orders"),
        ] {
            let res = call(build_router(test_state()), method, uri, &[], None).await;
            assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{uri} doit exiger un jeton");
        }
    }

    #[tokio::test]
    async fn inscription_fournisseur_champs_manquants_422() {
        let app = build_router(test_state());
        let res = call(
            app,
            "POST",
            "/v1/auth/register-supplier",
            &[("Content-Type", "application/json")],
            Some("{}"),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[test]
    fn machine_a_etats_commandes_transitions_autorisees() {
        use crate::routes::purchase_orders::transition_allowed;
        // Chaîne nominale sent → seen → proposed → accepted → delivered.
        for (from, to) in [
            ("sent", "seen"),
            ("sent", "proposed"),
            ("seen", "proposed"),
            ("proposed", "accepted"),
            ("accepted", "delivered"),
        ] {
            assert!(
                transition_allowed(from, to),
                "{from} → {to} doit être permis"
            );
        }
        // Statuts terminaux : rien ne part de delivered/rejected/canceled.
        for from in ["delivered", "rejected", "canceled"] {
            for to in [
                "sent",
                "seen",
                "proposed",
                "accepted",
                "delivered",
                "rejected",
                "canceled",
            ] {
                assert!(
                    !transition_allowed(from, to),
                    "{from} → {to} doit être interdit"
                );
            }
        }
        // Une annulation/rejet ne peut pas venir d'une commande confirmée.
        assert!(!transition_allowed("accepted", "canceled"));
        assert!(!transition_allowed("accepted", "rejected"));
        // Le fournisseur ne peut pas confirmer une commande jamais envoyée.
        assert!(!transition_allowed("delivered", "accepted"));
    }

    #[tokio::test]
    async fn contrat_openapi_expose_les_routes_phase_6() {
        let app = build_router(test_state());
        let res = call(app, "GET", "/api-docs/openapi.json", &[], None).await;
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
            .await
            .unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let paths = doc["paths"].as_object().expect("paths présents");
        for route in [
            "/v1/auth/register-supplier",
            "/v1/stores/{id}/supplier-relationships",
            "/v1/stores/{id}/purchase-orders",
            "/v1/stores/{id}/purchase-orders/{po_id}",
            "/v1/stores/{id}/purchase-orders/{po_id}/proposals/{prop_id}/accept",
            "/v1/stores/{id}/purchase-orders/{po_id}/deliver",
            "/v1/supplier/orders",
            "/v1/supplier/orders/{po_id}",
            "/v1/supplier/orders/{po_id}/proposals",
        ] {
            assert!(
                paths.contains_key(route),
                "route manquante du contrat : {route}"
            );
        }
    }
}

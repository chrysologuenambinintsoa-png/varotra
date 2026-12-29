//! varotra-server — serveur central VAROTRA (Phases 2-4, doc d'architecture §21.1).
//! Axum + SQLx/PostgreSQL : auth JWT, magasins, memberships, licences hybrides,
//! RBAC serveur, invitations, appareils, audit central, synchronisation hors connexion.
//! Les modules applicatifs vivent dans `lib.rs` (exposés aux tests d'intégration).

use std::net::SocketAddr;
use std::sync::Arc;

use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use varotra_server::config::Config;
use varotra_server::router::build_router;
use varotra_server::state::AppState;

#[tokio::main]
async fn main() {
    match dotenvy::from_path("deploy/.env") {
        Ok(_) => {}
        Err(dotenvy::Error::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            eprintln!("Impossible de charger deploy/.env : {error}");
            std::process::exit(1);
        }
    }
    if cfg!(debug_assertions) {
        match dotenvy::from_path_override("deploy/.env.development.local") {
            Ok(_) => {}
            Err(dotenvy::Error::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                eprintln!("Impossible de charger deploy/.env.development.local : {error}");
                std::process::exit(1);
            }
        }
    }

    // Sous-commande `--healthcheck` (HEALTHCHECK Docker, Phase 12) : vérifie la
    // connectivité PostgreSQL puis sort — 0 = prêt, 1 = indisponible.
    if std::env::args().any(|a| a == "--healthcheck") {
        let url = std::env::var("VAROTRA_DATABASE_URL").unwrap_or_default();
        let ok = match PgPoolOptions::new().max_connections(1).connect(&url).await {
            Ok(pool) => sqlx::query_scalar::<_, i32>("SELECT 1")
                .fetch_one(&pool)
                .await
                .is_ok(),
            Err(_) => false,
        };
        if ok {
            std::process::exit(0);
        }
        std::process::exit(1);
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("varotra_server=info,tower_http=info")),
        )
        .init();

    let config = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Configuration invalide : {e}");
            std::process::exit(1);
        }
    };

    let pool = match PgPoolOptions::new()
        .max_connections(10)
        .connect(&config.database_url)
        .await
    {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Connexion PostgreSQL impossible : {e}");
            std::process::exit(1);
        }
    };

    match sqlx::migrate!().run(&pool).await {
        Ok(_) => tracing::info!("migrations appliquées"),
        Err(e) => {
            eprintln!("Migrations impossibles : {e}");
            std::process::exit(1);
        }
    }

    let state = AppState {
        pool,
        config: Arc::new(config),
    };
    tokio::spawn(varotra_server::mail_outbox::run_worker(state.clone()));
    tokio::spawn(varotra_server::push::run_worker(state.clone()));
    let addr: SocketAddr = state
        .config
        .bind_addr
        .parse()
        .unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], 8080)));
    let listener = match TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Écoute {addr} impossible : {e}");
            std::process::exit(1);
        }
    };
    tracing::info!(%addr, "varotra-server démarré — API : /v1, docs : /swagger-ui");
    if let Err(e) = axum::serve(listener, build_router(state).into_make_service()).await {
        eprintln!("Serveur arrêté : {e}");
        std::process::exit(1);
    }
}

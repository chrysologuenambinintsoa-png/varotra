//! Endpoints de santé : liveness sans base, readiness avec ping PostgreSQL.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::json;
use std::time::Duration;
use utoipa::ToSchema;

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthDto {
    pub status: String,
    pub service: &'static str,
    pub version: &'static str,
}

/// Liveness — le processus répond ; ne contacte jamais la base.
#[utoipa::path(get, path = "/health", tag = "santé",
    responses((status = 200, description = "Processus vivant", body = HealthDto)))]
pub async fn health() -> Json<HealthDto> {
    Json(HealthDto {
        status: "ok".to_string(),
        service: "varotra-server",
        version: env!("CARGO_PKG_VERSION"),
    })
}

/// Readiness — ping PostgreSQL (2 s max). 503 si la base est injoignable.
#[utoipa::path(get, path = "/health/ready", tag = "santé",
    responses(
        (status = 200, description = "Prêt, base joignable"),
        (status = 503, description = "Base injoignable")
    ))]
pub async fn ready(State(state): State<crate::state::AppState>) -> Response {
    let db_ok = tokio::time::timeout(
        Duration::from_secs(2),
        sqlx::query("SELECT 1").execute(&state.pool),
    )
    .await
    .map(|r| r.is_ok())
    .unwrap_or(false);

    let (status, db) = if db_ok {
        (StatusCode::OK, "up")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "down")
    };
    (
        status,
        Json(json!({ "status": if db_ok { "ready" } else { "degraded" }, "database": db })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dto_sante_serialisable() {
        let dto = HealthDto {
            status: "ok".into(),
            service: "varotra-server",
            version: "1.0.0",
        };
        let s = serde_json::to_string(&dto).unwrap();
        assert!(s.contains("\"status\":\"ok\""));
    }
}

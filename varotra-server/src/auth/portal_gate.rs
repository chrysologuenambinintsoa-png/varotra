use axum::extract::State;
use axum::http::header::HeaderName;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::auth::tokens;
use crate::error::AppError;
use crate::state::AppState;

const GATE_HEADER: HeaderName = HeaderName::from_static("x-portal-gate-token");

fn portal_turnstile_disabled(debug_build: bool, setting: Option<&str>) -> bool {
    debug_build && setting.is_some_and(|value| value.eq_ignore_ascii_case("true"))
}

pub async fn require_portal_gate(
    State(state): State<AppState>,
    request: axum::http::Request<axum::body::Body>,
    next: Next,
) -> Response {
    let path = request.uri().path();
    if !path.contains("/portal/") || path.ends_with("/portal/turnstile/verify") {
        return next.run(request).await;
    }
    if portal_turnstile_disabled(
        cfg!(debug_assertions),
        std::env::var("VAROTRA_PORTAL_TURNSTILE_DISABLED")
            .ok()
            .as_deref(),
    ) {
        return next.run(request).await;
    }

    let Some(token) = request
        .headers()
        .get(&GATE_HEADER)
        .and_then(|value| value.to_str().ok())
    else {
        return AppError::Forbidden("vérification anti-robot requise".to_string()).into_response();
    };
    match tokens::decode_token(&state.config.jwt_secret, token) {
        Ok(claims) if claims.typ == "portal_gate" && claims.sub == "portal" => {
            next.run(request).await
        }
        _ => AppError::Forbidden("vérification anti-robot expirée ou invalide".to_string())
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::portal_turnstile_disabled;

    #[test]
    fn turnstile_bypass_requires_debug_build_and_explicit_opt_in() {
        assert!(portal_turnstile_disabled(true, Some("true")));
        assert!(portal_turnstile_disabled(true, Some("TRUE")));
        assert!(!portal_turnstile_disabled(false, Some("true")));
        assert!(!portal_turnstile_disabled(true, None));
        assert!(!portal_turnstile_disabled(true, Some("false")));
    }
}

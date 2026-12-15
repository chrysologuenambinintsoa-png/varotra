//! Endpoints `/v1/stores/{id}/members` — administration des membres du
//! magasin (doc §16) : listing avec permissions effectives calculées côté
//! serveur, modification de rôle / overrides / suspension. Le propriétaire
//! n'est jamais modifiable ici (transfert de propriété hors périmètre v1).

use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::auth::middleware::AuthUser;
use crate::error::{AppError, AppResult};
use crate::rbac;
use crate::state::AppState;

#[derive(Debug, Deserialize, IntoParams)]
#[allow(dead_code)] // champ consommé par l'extractor axum::Path, jamais lu dans le handler
pub struct StorePath {
    pub id: Uuid,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct MemberPath {
    pub id: Uuid,
    pub user_id: Uuid,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MemberDto {
    pub user_id: String,
    pub email: String,
    pub full_name: String,
    /// `owner` | `admin` | `manager` | `stock_manager` | `accountant` | `cashier`.
    pub role_code: String,
    /// Permissions effectives (base rôle + overrides, deny gagnant) — calculées
    /// côté serveur ; l'UI ne fait que les afficher.
    pub effective_permissions: Vec<String>,
    /// Overrides explicites du membre.
    pub permission_overrides: serde_json::Value,
    /// `active` | `suspended`.
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, sqlx::FromRow)]
struct MemberRow {
    user_id: Uuid,
    email: String,
    full_name: String,
    role_code: String,
    permission_overrides: serde_json::Value,
    status: String,
    created_at: DateTime<Utc>,
}

/// Liste des membres avec permissions effectives (permission `employees.view`).
#[utoipa::path(get, path = "/v1/stores/{id}/members", tag = "membres",
    security(("bearerAuth" = [])),
    params(StorePath),
    responses(
        (status = 200, description = "Membres du magasin", body = [MemberDto]),
        (status = 404, description = "Magasin introuvable ou accès refusé")
    ))]
pub async fn list_members(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(store_id): Path<Uuid>,
) -> AppResult<Json<Vec<MemberDto>>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.view").await?;
    let rows: Vec<MemberRow> = sqlx::query_as(
        "SELECT m.user_id, u.email, u.full_name, m.role_code, m.permission_overrides, m.status, m.created_at \
         FROM user_store_memberships m JOIN account_users u ON u.id = m.user_id \
         WHERE m.store_id = $1 ORDER BY m.created_at LIMIT 500",
    )
    .bind(store_id)
    .fetch_all(&state.pool)
    .await?;
    let members = rows
        .into_iter()
        .map(|r| {
            let effective = rbac::resolve(&r.role_code, &r.permission_overrides);
            let mut perms: Vec<String> = effective.into_iter().collect();
            perms.sort();
            MemberDto {
                user_id: r.user_id.to_string(),
                email: r.email,
                full_name: r.full_name,
                role_code: r.role_code,
                effective_permissions: perms,
                permission_overrides: r.permission_overrides,
                status: r.status,
                created_at: r.created_at.to_rfc3339(),
            }
        })
        .collect();
    Ok(Json(members))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateMemberRequest {
    /// Nouveau rôle (optionnel).
    #[serde(default)]
    pub role_code: Option<String>,
    /// Overrides remplaces intégralement si fournis (défensif : patch complet).
    #[serde(default)]
    pub permission_overrides: Option<serde_json::Value>,
    /// `active` | `suspended`.
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UpdateMemberResponse {
    pub user_id: String,
    pub role_code: String,
    pub status: String,
    pub effective_permissions: Vec<String>,
}

/// Modifie un membre : rôle, overrides, suspension. Vérifications serveur :
/// permission `employees.manage`, cible non-propriétaire, overrides valides
/// (codes connus, verdicts allow/deny), rôle connu. Toute modification est
/// journalisée dans l'audit central (§17).
#[utoipa::path(patch, path = "/v1/stores/{id}/members/{user_id}", tag = "membres",
    security(("bearerAuth" = [])),
    request_body = UpdateMemberRequest,
    params(StorePath, MemberPath),
    responses(
        (status = 200, description = "Membre modifié", body = UpdateMemberResponse),
        (status = 400, description = "Rôle, statut ou override invalide"),
        (status = 403, description = "Permission requise"),
        (status = 404, description = "Membre introuvable ou accès refusé")
    ))]
pub async fn update_member(
    State(state): State<AppState>,
    auth: AuthUser,
    Path((store_id, target_user)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateMemberRequest>,
) -> AppResult<Json<UpdateMemberResponse>> {
    rbac::require_permission(&state.pool, &auth.user_id, store_id, "employees.manage").await?;

    let mut tx = state.pool.begin().await?;
    #[derive(sqlx::FromRow)]
    struct Current {
        role_code: String,
        permission_overrides: serde_json::Value,
        status: String,
    }
    let current: Option<Current> = sqlx::query_as(
        "SELECT role_code, permission_overrides, status FROM user_store_memberships \
         WHERE store_id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(store_id)
    .bind(target_user)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(current) = current else {
        return Err(AppError::NotFound(
            "membre introuvable dans ce magasin".to_string(),
        ));
    };
    if current.role_code == "owner" {
        return Err(AppError::Forbidden(
            "le propriétaire ne peut pas être modifié via cette route".to_string(),
        ));
    }

    let new_role = match &req.role_code {
        Some(r) => {
            let r = r.trim().to_lowercase();
            if r == "owner" {
                return Err(AppError::BadRequest(
                    "le rôle owner ne peut pas être attribué ici".to_string(),
                ));
            }
            rbac::validate_role(&r)?;
            r
        }
        None => current.role_code.clone(),
    };

    let new_overrides = match &req.permission_overrides {
        Some(v) => {
            let Some(map) = v.as_object() else {
                return Err(AppError::BadRequest(
                    "permission_overrides doit être un objet".to_string(),
                ));
            };
            let mut clean = serde_json::Map::new();
            for (code, verdict) in map {
                let known = rbac::FULL_CATALOGUE.contains(&code.as_str())
                    || rbac::PLATFORM_PERMISSIONS.contains(&code.as_str());
                if !known {
                    return Err(AppError::BadRequest(format!(
                        "code de permission inconnu : {code}"
                    )));
                }
                match verdict.as_str() {
                    Some("allow") | Some("deny") => {
                        clean.insert(code.clone(), verdict.clone());
                    }
                    _ => {
                        return Err(AppError::BadRequest(format!(
                            "verdict invalide pour {code} : allow ou deny attendu"
                        )))
                    }
                }
            }
            serde_json::Value::Object(clean)
        }
        None => current.permission_overrides.clone(),
    };

    let new_status = match &req.status {
        Some(s) => match s.as_str() {
            "active" | "suspended" => s.clone(),
            _ => {
                return Err(AppError::BadRequest(
                    "statut attendu : active ou suspended".to_string(),
                ))
            }
        },
        None => current.status.clone(),
    };

    sqlx::query(
        "UPDATE user_store_memberships SET role_code = $1, permission_overrides = $2, status = $3, \
         updated_at = now() WHERE store_id = $4 AND user_id = $5",
    )
    .bind(&new_role)
    .bind(&new_overrides)
    .bind(&new_status)
    .bind(store_id)
    .bind(target_user)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let effective = rbac::resolve(&new_role, &new_overrides);
    let mut perms: Vec<String> = effective.into_iter().collect();
    perms.sort();

    crate::audit::record(
        &state.pool,
        Some(store_id),
        Uuid::parse_str(&auth.user_id).ok(),
        None,
        "member.updated",
        Some("membership"),
        Some(&target_user.to_string()),
        serde_json::json!({
            "avant": { "role": current.role_code, "statut": current.status, "overrides": current.permission_overrides },
            "apres": { "role": new_role, "statut": new_status, "overrides": new_overrides }
        }),
    )
    .await;

    Ok(Json(UpdateMemberResponse {
        user_id: target_user.to_string(),
        role_code: new_role,
        status: new_status,
        effective_permissions: perms,
    }))
}

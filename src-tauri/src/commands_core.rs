//! Commandes Tauri — noyau : système, assistant de configuration, authentification,
//! licence, paramètres. Toutes les commandes exigent une session valide sauf
//! boot_status / login / unlock_pin / licence / récupération.

use crate::state::AppState;
use tauri::{Manager, State};
use varotra_core::services::auth::{self, AuthContext};

type R<T> = Result<T, crate::state::CommandError>;

fn ctx(state: &State<AppState>, token: &str) -> R<AuthContext> {
    Ok(state.session(token)?)
}

fn conn<'a>(
    state: &'a State<AppState>,
) -> R<parking_lot::MutexGuard<'a, Option<rusqlite::Connection>>> {
    Ok(state.conn()?)
}

// ---------------------------------------------------------------------------
// Système
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn boot_status(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let status =
        varotra_core::services::store::boot_status(c, &state.install(), &state.app_version)?;
    Ok(serde_json::to_value(&status)
        .map_err(|e| crate::state::CommandError::from(format!("INTERNAL|{e}")))?)
}

#[tauri::command]
pub fn app_info(state: State<AppState>) -> R<serde_json::Value> {
    let mut info = serde_json::json!({
        "name": "VAROTRA",
        "version": state.app_version,
        "installId": state.install(),
        "offline": true,
    });
    info["dataDir"] = serde_json::json!(std::path::Path::new(&state.db_path())
        .parent()
        .and_then(|p| p.to_str())
        .unwrap_or(""));
    Ok(info)
}

#[tauri::command]
pub fn db_integrity(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let result = varotra_core::db::integrity_check(c)?;
    Ok(serde_json::json!({ "result": result }))
}

/// Copie un fichier importé (logo, image produit, justificatif, document
/// fournisseur) dans le dossier de données — gestion sécurisée des fichiers.
#[tauri::command]
pub fn import_file(state: State<AppState>, source_path: String, kind: String) -> R<String> {
    let valid_kinds = ["logo", "product", "receipt", "supplier-doc"];
    if !valid_kinds.contains(&kind.as_str()) {
        return Err("INVALID|type de fichier non autorisé".into());
    }
    let dir = std::path::Path::new(&state.db_path())
        .parent()
        .unwrap()
        .join("files")
        .join(&kind);
    std::fs::create_dir_all(&dir).map_err(|e| format!("INVALID|dossier : {e}"))?;
    let src = std::path::Path::new(&source_path);
    if !src.exists() {
        return Err("NOT_FOUND|fichier source introuvable".into());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin")
        .to_lowercase();
    let allowed = [
        "png", "jpg", "jpeg", "gif", "webp", "pdf", "csv", "xlsx", "xls", "json",
    ];
    if !allowed.contains(&ext.as_str()) {
        return Err("INVALID|type de fichier non pris en charge".into());
    }
    let dest = dir.join(format!(
        "{}-{}.{}",
        uuid::Uuid::new_v4().simple(),
        kind,
        ext
    ));
    std::fs::copy(src, &dest).map_err(|e| format!("INVALID|copie : {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

/// Écrit un contenu texte/bytes dans un fichier choisi par l'utilisateur
/// (exports CSV / PDF / sauvegardes).
#[tauri::command]
pub fn save_file(path: String, content_b64: String) -> R<String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content_b64.trim())
        .map_err(|e| format!("INVALID|base64 : {e}"))?;
    std::fs::write(&path, bytes).map_err(|e| format!("INVALID|écriture : {e}"))?;
    Ok(path)
}

#[tauri::command]
pub fn read_file_b64(path: String) -> R<String> {
    use base64::Engine;
    let bytes = std::fs::read(&path).map_err(|e| format!("NOT_FOUND|lecture : {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Ouvre un fichier ou un dossier avec l'application par défaut du système.
#[tauri::command]
pub fn open_path(path: String) -> R<()> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("INVALID|{e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .ok();
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("INVALID|{e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Assistant de configuration + magasin
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_store(state: State<AppState>) -> R<Option<serde_json::Value>> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let store = varotra_core::services::store::get_store(c)?;
    Ok(store.map(|s| serde_json::to_value(&s).unwrap()))
}

#[tauri::command]
pub async fn complete_setup(
    app: tauri::AppHandle,
    payload: serde_json::Value,
) -> R<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut guard = state.db.lock();
        let c = guard.as_mut().ok_or_else(|| {
            crate::state::CommandError::from(
                "DB_CLOSED|base de données fermée (restauration en cours ?)",
            )
        })?;
        let setup: varotra_core::models::SetupPayload = serde_json::from_value(payload)
            .map_err(|e| crate::state::CommandError::from(format!("INVALID|{e}")))?;
        let install = state.install();
        let result = varotra_core::services::store::complete_setup(c, &setup, &install)?;
        serde_json::to_value(&result)
            .map_err(|e| crate::state::CommandError::from(format!("INTERNAL|{e}")))
    })
    .await
    .map_err(|e| {
        crate::state::CommandError::from(format!("INTERNAL|configuration task failed: {e}"))
    })?
}

#[tauri::command]
pub fn update_store(state: State<AppState>, token: String, store: serde_json::Value) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let update: varotra_core::models::StoreInfo =
        serde_json::from_value(store).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::store::update_store(c, &update).map_err(crate::state::err)
}

fn require_store_admin(ctx: &AuthContext) -> R<()> {
    if ctx
        .roles
        .iter()
        .any(|role| role == "admin" || role == "owner")
    {
        Ok(())
    } else {
        Err("PERMISSION|administrateur ou propriétaire requis".into())
    }
}

fn clear_imported_files(db_path: &str, include_logo: bool) -> R<()> {
    let data_dir = std::path::Path::new(db_path).parent().ok_or_else(|| {
        crate::state::CommandError::from("INVALID|dossier de données introuvable")
    })?;
    let kinds = if include_logo {
        vec!["logo", "product", "receipt", "supplier-doc"]
    } else {
        vec!["product", "receipt", "supplier-doc"]
    };
    for kind in kinds {
        let dir = data_dir.join("files").join(kind);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| {
                crate::state::CommandError::from(format!(
                    "INVALID|suppression des fichiers {kind} : {e}"
                ))
            })?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reset_business_data(state: State<AppState>, token: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    require_store_admin(&auth_ctx)?;
    {
        let mut guard = conn(&state)?;
        let c = guard.as_mut().unwrap();
        varotra_core::services::maintenance::reset_business_data(c).map_err(crate::state::err)?;
    }
    clear_imported_files(&state.db_path(), false)
}

#[tauri::command]
pub fn delete_store_account(state: State<AppState>, token: String) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    require_store_admin(&auth_ctx)?;
    {
        let mut guard = conn(&state)?;
        let c = guard.as_mut().unwrap();
        varotra_core::services::maintenance::delete_store_account(c).map_err(crate::state::err)?;
    }
    state.sessions.lock().clear();
    clear_imported_files(&state.db_path(), true)
}

// ---------------------------------------------------------------------------
// Authentification
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn login(state: State<AppState>, username: String, password: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let auth_ctx = auth::login(c, &username, &password).map_err(crate::state::err)?;
    let (token, auth_ctx) = state.create_session(auth_ctx)?;
    Ok(serde_json::json!({ "token": token, "context": auth_ctx }))
}

#[tauri::command]
pub fn unlock_pin(state: State<AppState>, username: String, pin: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let auth_ctx = auth::unlock_with_pin(c, &username, &pin).map_err(crate::state::err)?;
    let (token, auth_ctx) = state.create_session(auth_ctx)?;
    Ok(serde_json::json!({ "token": token, "context": auth_ctx }))
}

#[tauri::command]
pub fn logout(state: State<AppState>, token: String) -> R<()> {
    state.drop_session(&token);
    Ok(())
}

#[tauri::command]
pub fn me(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let ctx = state.session(&token)?;
    Ok(serde_json::to_value(&ctx).unwrap())
}

#[tauri::command]
pub fn change_password(
    state: State<AppState>,
    token: String,
    target_user: Option<String>,
    new_password: String,
) -> R<()> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::set_password(c, &ctx, &target, &new_password).map_err(crate::state::err)
}

#[tauri::command]
pub fn set_pin(
    state: State<AppState>,
    token: String,
    target_user: Option<String>,
    pin: String,
) -> R<()> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::set_pin(c, &ctx, &target, &pin).map_err(crate::state::err)
}

#[tauri::command]
pub fn generate_recovery_code(
    state: State<AppState>,
    token: String,
    target_user: Option<String>,
) -> R<String> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::generate_recovery_code(c, &ctx, &target).map_err(crate::state::err)
}

#[tauri::command]
pub fn recover_admin(
    state: State<AppState>,
    username: String,
    recovery_code: String,
    new_password: String,
) -> R<()> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    auth::recover_admin(c, &username, &recovery_code, &new_password).map_err(crate::state::err)
}

#[tauri::command]
pub fn users_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let users = auth::list_users(guard.as_ref().unwrap()).map_err(crate::state::err)?;
    serde_json::to_value(users).map_err(|e| format!("INTERNAL|{e}").into())
}

#[tauri::command]
pub fn roles_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let roles = auth::list_roles(guard.as_ref().unwrap()).map_err(crate::state::err)?;
    serde_json::to_value(roles).map_err(|e| format!("INTERNAL|{e}").into())
}

#[tauri::command]
pub fn permissions_list(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let permissions = auth::list_permissions(guard.as_ref().unwrap())
        .map_err(crate::state::err)?
        .into_iter()
        .map(|(code, module, description)| {
            serde_json::json!({
                "code": code,
                "module": module,
                "description": description,
            })
        })
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(permissions))
}

#[tauri::command]
pub fn user_create(
    state: State<AppState>,
    token: String,
    username: String,
    full_name: String,
    password: String,
    pin: Option<String>,
    role_ids: Vec<String>,
) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    auth::create_user(
        guard.as_ref().unwrap(),
        &auth_ctx,
        &auth::NewUser {
            username,
            full_name,
            password,
            pin,
            role_ids,
        },
    )
    .map_err(crate::state::err)
}

#[tauri::command]
pub fn user_roles_set(
    state: State<AppState>,
    token: String,
    user_id: String,
    role_ids: Vec<String>,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    auth::set_user_roles(guard.as_ref().unwrap(), &auth_ctx, &user_id, &role_ids)
        .map_err(crate::state::err)?;
    state.drop_user_sessions(&user_id);
    Ok(())
}

#[tauri::command]
pub fn user_active_set(
    state: State<AppState>,
    token: String,
    user_id: String,
    active: bool,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    auth::update_user_active(guard.as_ref().unwrap(), &auth_ctx, &user_id, active)
        .map_err(crate::state::err)?;
    state.drop_user_sessions(&user_id);
    Ok(())
}

#[tauri::command]
pub fn role_save(state: State<AppState>, token: String, role: serde_json::Value) -> R<String> {
    let auth_ctx = ctx(&state, &token)?;
    let role: auth::RoleDef = serde_json::from_value(role).map_err(|e| format!("INVALID|{e}"))?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let affected_users = if let Some(role_id) = role.id.as_deref() {
        let mut stmt = c
            .prepare("SELECT user_id FROM user_roles WHERE role_id=?1")
            .map_err(crate::state::err)?;
        let rows = stmt
            .query_map([role_id], |row| row.get::<_, String>(0))
            .map_err(crate::state::err)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(crate::state::err)?
    } else {
        Vec::new()
    };
    let saved_id = auth::save_role(c, &auth_ctx, &role).map_err(crate::state::err)?;
    for user_id in affected_users {
        state.drop_user_sessions(&user_id);
    }
    Ok(saved_id)
}

#[tauri::command]
pub fn sync_config_get(state: State<AppState>, token: String) -> R<serde_json::Value> {
    ctx(&state, &token)?;
    let guard = conn(&state)?;
    serde_json::to_value(
        varotra_core::services::sync::config(guard.as_ref().unwrap()).map_err(crate::state::err)?,
    )
    .map_err(|e| format!("INTERNAL|{e}").into())
}

#[tauri::command]
pub fn sync_configure(
    state: State<AppState>,
    token: String,
    store_id: String,
    device_id: String,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(crate::state::err)?;
    let mut guard = conn(&state)?;
    varotra_core::services::sync::configure(guard.as_mut().unwrap(), &store_id, &device_id)
        .map_err(crate::state::err)
}

#[tauri::command]
pub fn device_profile_get(state: State<AppState>) -> R<Option<serde_json::Value>> {
    let path = state.data_dir.join("device-profile.json");
    match std::fs::read_to_string(path) {
        Ok(contents) => {
            let profile: serde_json::Value = serde_json::from_str(&contents)
                .map_err(|error| format!("INTERNAL|profil appareil illisible : {error}"))?;
            validate_device_profile(&profile)?;
            Ok(Some(profile))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("INTERNAL|lecture du profil appareil : {error}").into()),
    }
}

#[tauri::command]
pub fn device_profile_save(state: State<AppState>, profile: serde_json::Value) -> R<()> {
    validate_device_profile(&profile)?;
    let path = state.data_dir.join("device-profile.json");
    let temporary_path = state.data_dir.join("device-profile.tmp");
    let serialized = serde_json::to_vec(&profile)
        .map_err(|error| format!("INTERNAL|sérialisation du profil appareil : {error}"))?;
    std::fs::write(&temporary_path, serialized)
        .map_err(|error| format!("INTERNAL|écriture du profil appareil : {error}"))?;
    std::fs::rename(&temporary_path, &path)
        .map_err(|error| format!("INTERNAL|enregistrement du profil appareil : {error}").into())
}

#[tauri::command]
pub fn device_profile_clear(state: State<AppState>) -> R<()> {
    let path = state.data_dir.join("device-profile.json");
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("INTERNAL|suppression du profil appareil : {error}").into()),
    }
}

#[tauri::command]
pub fn device_role_apply(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let context = state.apply_terminal_role_to_session(&token)?;
    serde_json::to_value(context)
        .map_err(|error| format!("INTERNAL|contexte terminal : {error}").into())
}

#[tauri::command]
pub fn device_role_bypass(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let context = state.bypass_terminal_role_for_session(&token)?;
    serde_json::to_value(context)
        .map_err(|error| format!("INTERNAL|contexte administrateur : {error}").into())
}

#[tauri::command]
pub fn sync_configure_paired(state: State<AppState>, store_id: String, device_id: String) -> R<()> {
    let mut guard = conn(&state)?;
    varotra_core::services::sync::configure(guard.as_mut().unwrap(), &store_id, &device_id)
        .map_err(crate::state::err)
}

fn validate_device_profile(profile: &serde_json::Value) -> R<()> {
    let token = profile
        .get("device_token")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| crate::state::CommandError::from("INVALID|jeton appareil manquant"))?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("INVALID|jeton appareil invalide".into());
    }
    for path in ["device_id", "store.id"] {
        let value = path
            .split('.')
            .try_fold(profile, |node, key| node.get(key))
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| {
                crate::state::CommandError::from("INVALID|identifiant appareil ou magasin manquant")
            })?;
        uuid::Uuid::parse_str(value).map_err(|_| {
            crate::state::CommandError::from("INVALID|identifiant appareil ou magasin invalide")
        })?;
    }
    let permissions = profile
        .pointer("/role/permissions")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| {
            crate::state::CommandError::from("INVALID|permissions du rôle terminal manquantes")
        })?;
    if permissions.len() > 128
        || permissions.iter().any(|permission| {
            permission
                .as_str()
                .map_or(true, |value| value.trim().is_empty() || value.len() > 128)
        })
    {
        return Err("INVALID|permissions du rôle terminal invalides".into());
    }
    Ok(())
}

#[tauri::command]
pub fn sync_outbox_pending(
    state: State<AppState>,
    token: String,
    limit: Option<i64>,
) -> R<serde_json::Value> {
    ctx(&state, &token)?;
    let guard = conn(&state)?;
    let rows = varotra_core::services::sync::pending(guard.as_ref().unwrap(), limit.unwrap_or(100))
        .map_err(crate::state::err)?;
    serde_json::to_value(rows).map_err(|e| format!("INTERNAL|{e}").into())
}

#[tauri::command]
pub fn sync_outbox_record_result(
    state: State<AppState>,
    token: String,
    result: serde_json::Value,
) -> R<()> {
    ctx(&state, &token)?;
    let result: varotra_core::services::sync::OutboxResult =
        serde_json::from_value(result).map_err(|e| format!("INVALID|{e}"))?;
    let guard = conn(&state)?;
    varotra_core::services::sync::record_result(guard.as_ref().unwrap(), &result)
        .map_err(crate::state::err)
}

#[tauri::command]
pub fn sync_outbox_defer(
    state: State<AppState>,
    token: String,
    event_id: String,
    detail: String,
) -> R<()> {
    ctx(&state, &token)?;
    let guard = conn(&state)?;
    varotra_core::services::sync::defer(guard.as_ref().unwrap(), &event_id, &detail)
        .map_err(crate::state::err)
}

#[tauri::command]
pub fn sync_apply_remote(
    state: State<AppState>,
    token: String,
    events: Vec<varotra_core::services::sync::RemoteSyncEvent>,
    next_cursor: i64,
) -> R<serde_json::Value> {
    ctx(&state, &token)?;
    let mut guard = conn(&state)?;
    let result =
        varotra_core::services::sync::apply_remote(guard.as_mut().unwrap(), &events, next_cursor)
            .map_err(crate::state::err)?;
    serde_json::to_value(result).map_err(|error| format!("INTERNAL|{error}").into())
}

#[tauri::command]
pub fn sync_local_conflicts(state: State<AppState>, token: String) -> R<serde_json::Value> {
    ctx(&state, &token)?;
    let guard = conn(&state)?;
    let conflicts = varotra_core::services::sync::local_conflicts(guard.as_ref().unwrap(), 100)
        .map_err(crate::state::err)?;
    serde_json::to_value(conflicts).map_err(|error| format!("INTERNAL|{error}").into())
}

#[tauri::command]
pub fn sync_local_conflict_resolve(
    state: State<AppState>,
    token: String,
    conflict_id: i64,
    choice: String,
) -> R<()> {
    let auth_ctx = ctx(&state, &token)?;
    auth::require(&auth_ctx, "employees.manage").map_err(crate::state::err)?;
    let mut guard = conn(&state)?;
    varotra_core::services::sync::resolve_local_conflict(
        guard.as_mut().unwrap(),
        conflict_id,
        &choice,
    )
    .map_err(crate::state::err)
}

#[tauri::command]
pub fn sync_stats(state: State<AppState>, token: String) -> R<serde_json::Value> {
    ctx(&state, &token)?;
    let guard = conn(&state)?;
    serde_json::to_value(
        varotra_core::services::sync::stats(guard.as_ref().unwrap()).map_err(crate::state::err)?,
    )
    .map_err(|e| format!("INTERNAL|{e}").into())
}

// ---------------------------------------------------------------------------
// Licence
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn license_status(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let status = varotra_core::licensing::get_status(c, &state.install())?;
    Ok(serde_json::to_value(&status).unwrap())
}

#[tauri::command]
pub fn license_activate(state: State<AppState>, token_payload: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let status = varotra_core::licensing::activate(
        c,
        &varotra_core::licensing::ActivateInput {
            token: token_payload,
        },
        &state.install(),
    )?;
    Ok(serde_json::to_value(&status).unwrap())
}

#[tauri::command]
pub fn license_cloud_entitlement_token(state: State<AppState>) -> R<Option<String>> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::licensing::cloud_entitlement_token(c, &state.install()).map_err(crate::state::err)
}

#[tauri::command]
pub fn license_history(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::licensing::history(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn license_deactivate(state: State<AppState>, token: String) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::licensing::deactivate(c).map_err(crate::state::err)
}

// ---------------------------------------------------------------------------
// Paramètres
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn settings_get(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let _ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::services::settings::get_all(c).map_err(crate::state::err)
}

#[tauri::command]
pub fn settings_set(state: State<AppState>, token: String, values: serde_json::Value) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::services::settings::set_many(c, &values).map_err(crate::state::err)
}

#[tauri::command]
pub fn currencies_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::settings::list_currencies(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn currency_save(state: State<AppState>, token: String, currency: serde_json::Value) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let cur: varotra_core::services::settings::Currency =
        serde_json::from_value(currency).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::settings::upsert_currency(c, &cur).map_err(crate::state::err)
}

#[tauri::command]
pub fn currency_set_main(state: State<AppState>, token: String, code: String) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::services::settings::set_main_currency(c, &code).map_err(crate::state::err)
}

#[tauri::command]
pub fn exchange_rates(state: State<AppState>, code: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::services::settings::list_exchange_rates(c, &code).map_err(crate::state::err)
}

#[tauri::command]
pub fn taxes_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::settings::list_taxes(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn tax_save(state: State<AppState>, token: String, tax: serde_json::Value) -> R<String> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let t: varotra_core::services::settings::TaxRate =
        serde_json::from_value(tax).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::settings::save_tax(c, &t).map_err(crate::state::err)
}

#[tauri::command]
pub fn payment_modes_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::settings::list_payment_modes(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn payment_mode_save(
    state: State<AppState>,
    token: String,
    mode: serde_json::Value,
) -> R<String> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let m: varotra_core::services::settings::PaymentMode =
        serde_json::from_value(mode).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::settings::save_payment_mode(c, &m).map_err(crate::state::err)
}

#[tauri::command]
pub fn expense_categories_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::settings::list_expense_categories(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn expense_category_save(
    state: State<AppState>,
    token: String,
    category: serde_json::Value,
) -> R<String> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let cat: varotra_core::services::settings::ExpenseCategory =
        serde_json::from_value(category).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::settings::save_expense_category(c, &cat).map_err(crate::state::err)
}

#[tauri::command]
pub fn units_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let rows = varotra_core::services::settings::list_units(c)?;
    Ok(serde_json::to_value(&rows).unwrap())
}

#[tauri::command]
pub fn unit_save(state: State<AppState>, token: String, unit: serde_json::Value) -> R<String> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let u: varotra_core::services::settings::Unit =
        serde_json::from_value(unit).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::settings::save_unit(c, &u).map_err(crate::state::err)
}

#[tauri::command]
pub fn warehouses_list(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let mut stmt = c.prepare("SELECT id, code, name, location, is_default, is_active FROM warehouses ORDER BY is_default DESC")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "code": r.get::<_, Option<String>>(1)?,
                "name": r.get::<_, String>(2)?,
                "location": r.get::<_, Option<String>>(3)?,
                "isDefault": r.get::<_, i64>(4)? != 0,
                "isActive": r.get::<_, i64>(5)? != 0,
            }))
        })?
        .filter_map(|x| x.ok())
        .collect::<Vec<_>>();
    Ok(serde_json::Value::Array(rows))
}

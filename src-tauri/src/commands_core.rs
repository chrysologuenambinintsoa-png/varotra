//! Commandes Tauri — noyau : système, assistant de configuration, authentification,
//! licence, paramètres. Toutes les commandes exigent une session valide sauf
//! boot_status / login / unlock_pin / licence / récupération.

use crate::state::{AppState, HelloChallenge};
use tauri::{Manager, State};
use varotra_core::services::auth::{self, AuthContext};
use varotra_core::util;

type R<T> = Result<T, crate::state::CommandError>;

fn ctx(state: &State<AppState>, token: &str) -> R<AuthContext> {
    Ok(state.session(token)?)
}

fn conn<'a>(state: &'a State<AppState>) -> R<parking_lot::MutexGuard<'a, Option<rusqlite::Connection>>> {
    Ok(state.conn()?)
}

// ---------------------------------------------------------------------------
// Système
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn boot_status(state: State<AppState>) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let status = varotra_core::services::store::boot_status(c, &state.install(), &state.app_version)?;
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
    info["dataDir"] = serde_json::json!(std::path::Path::new(&state.db_path()).parent().and_then(|p| p.to_str()).unwrap_or(""));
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
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_lowercase();
    let allowed = ["png", "jpg", "jpeg", "gif", "webp", "pdf", "csv", "xlsx", "xls", "json"];
    if !allowed.contains(&ext.as_str()) {
        return Err("INVALID|type de fichier non pris en charge".into());
    }
    let dest = dir.join(format!("{}-{}.{}", uuid::Uuid::new_v4().simple(), kind, ext));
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
        std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| format!("INVALID|{e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open").arg(&path).spawn().ok();
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&path).spawn().map_err(|e| format!("INVALID|{e}"))?;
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
        let c = guard
            .as_mut()
            .ok_or_else(|| {
                crate::state::CommandError::from(
                    "DB_CLOSED|base de données fermée (restauration en cours ?)",
                )
            })?;
        let setup: varotra_core::models::SetupPayload =
            serde_json::from_value(payload)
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
    let update: varotra_core::models::StoreInfo = serde_json::from_value(store).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::services::store::update_store(c, &update).map_err(crate::state::err)
}

fn require_store_admin(ctx: &AuthContext) -> R<()> {
    if ctx.roles.iter().any(|role| role == "admin" || role == "owner") {
        Ok(())
    } else {
        Err("PERMISSION|administrateur ou propriétaire requis".into())
    }
}

fn clear_imported_files(db_path: &str, include_logo: bool) -> R<()> {
    let data_dir = std::path::Path::new(db_path)
        .parent()
        .ok_or_else(|| crate::state::CommandError::from("INVALID|dossier de données introuvable"))?;
    let kinds = if include_logo {
        vec!["logo", "product", "receipt", "supplier-doc"]
    } else {
        vec!["product", "receipt", "supplier-doc"]
    };
    for kind in kinds {
        let dir = data_dir.join("files").join(kind);
        if dir.exists() {
            std::fs::remove_dir_all(&dir)
                .map_err(|e| crate::state::CommandError::from(format!("INVALID|suppression des fichiers {kind} : {e}")))?;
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
    state.hello_challenges.lock().clear();
    clear_imported_files(&state.db_path(), true)
}

#[tauri::command]
pub fn load_demo_data(state: State<AppState>, token: String) -> R<serde_json::Value> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    varotra_core::services::demo::load_demo_data(c, &ctx.user_id).map_err(crate::state::err)
}

// ---------------------------------------------------------------------------
// Authentification + Windows Hello (WebAuthn)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn login(state: State<AppState>, username: String, password: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let auth_ctx = auth::login(c, &username, &password).map_err(crate::state::err)?;
    let token = state.create_session(auth_ctx.clone());
    Ok(serde_json::json!({ "token": token, "context": auth_ctx }))
}

#[tauri::command]
pub fn unlock_pin(state: State<AppState>, username: String, pin: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let auth_ctx = auth::unlock_with_pin(c, &username, &pin).map_err(crate::state::err)?;
    let token = state.create_session(auth_ctx.clone());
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
pub fn change_password(state: State<AppState>, token: String, target_user: Option<String>, new_password: String) -> R<()> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::set_password(c, &ctx, &target, &new_password).map_err(crate::state::err)
}

#[tauri::command]
pub fn set_pin(state: State<AppState>, token: String, target_user: Option<String>, pin: String) -> R<()> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::set_pin(c, &ctx, &target, &pin).map_err(crate::state::err)
}

#[tauri::command]
pub fn generate_recovery_code(state: State<AppState>, token: String, target_user: Option<String>) -> R<String> {
    let ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let target = target_user.unwrap_or_else(|| ctx.user_id.clone());
    auth::generate_recovery_code(c, &ctx, &target).map_err(crate::state::err)
}

#[tauri::command]
pub fn recover_admin(state: State<AppState>, username: String, recovery_code: String, new_password: String) -> R<()> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    auth::recover_admin(c, &username, &recovery_code, &new_password).map_err(crate::state::err)
}

/// Disponibilité Windows Hello : demandé au front via PublicKeyCredential.
/// Ici : indique si l'utilisateur a déjà une empreinte Hello enregistrée.
#[tauri::command]
pub fn hello_status(state: State<AppState>, token: String, username: Option<String>) -> R<serde_json::Value> {
    let _ctx = ctx(&state, &token)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let name = username.unwrap_or_default();
    if name.is_empty() {
        return Ok(serde_json::json!({ "registered": false, "available": true }));
    }
    let registered: bool = c
        .query_row("SELECT hello_credential_id IS NOT NULL FROM users WHERE username=?1 COLLATE NOCASE", [&name], |r| r.get(0))
        .unwrap_or(false);
    Ok(serde_json::json!({ "registered": registered, "available": true }))
}

#[tauri::command]
pub fn hello_register_start(state: State<AppState>, token: String, username: String, rp_id: String) -> R<serde_json::Value> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let challenge = base64url_random(32);
    state.hello_challenges.lock().insert(
        username.clone(),
        HelloChallenge { username: ctx.username.clone(), challenge: challenge.clone(), rp_id },
    );
    Ok(serde_json::json!({ "challenge": challenge }))
}

#[tauri::command]
pub fn hello_register_finish(state: State<AppState>, token: String, username: String, attestation: serde_json::Value) -> R<()> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let challenge_entry = state
        .hello_challenges
        .lock()
        .remove(&username)
        .ok_or("WEBAUTHN|aucun défi actif — recommencez l'enregistrement")?;
    let att: varotra_core::webauthn::HelloAttestation =
        serde_json::from_value(attestation).map_err(|e| format!("INVALID|{e}"))?;
    let reg = varotra_core::webauthn::verify_registration(
        &challenge_entry.rp_id, &challenge_entry.challenge, &att,
    )
    .map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    c.execute(
        "UPDATE users SET hello_credential_id=?1, hello_public_key=?2, updated_at=?3 WHERE username=?4 COLLATE NOCASE",
        rusqlite::params![reg.credential_id, reg.public_key, util::now_iso(), username],
    )
    .map_err(crate::state::err)?;
    Ok(())
}

#[tauri::command]
pub fn hello_assert_start(state: State<AppState>, username: String) -> R<serde_json::Value> {
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let row: Option<(String, String)> = c
        .query_row(
            "SELECT hello_credential_id, COALESCE((SELECT value FROM application_settings WHERE key='app.rp_id'),'') 
             FROM users WHERE username=?1 COLLATE NOCASE",
            [&username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    let (credential_id, _rp) = row.ok_or("WEBAUTHN|aucune empreinte Hello enregistrée pour cet utilisateur")?;
    let challenge = base64url_random(32);
    state.hello_challenges.lock().insert(
        format!("assert:{}", username),
        HelloChallenge { username: username.clone(), challenge: challenge.clone(), rp_id: String::new() },
    );
    Ok(serde_json::json!({ "challenge": challenge, "credentialId": credential_id }))
}

#[tauri::command]
pub fn hello_assert_finish(state: State<AppState>, username: String, rp_id: String, assertion: serde_json::Value) -> R<serde_json::Value> {
    let entry = state
        .hello_challenges
        .lock()
        .remove(&format!("assert:{}", username))
        .ok_or("WEBAUTHN|aucun défi actif — recommencez")?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let (credential_id, public_key): (String, String) = c
        .query_row(
            "SELECT hello_credential_id, hello_public_key FROM users WHERE username=?1 COLLATE NOCASE",
            [&username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| "WEBAUTHN|utilisateur sans empreinte Hello".to_string())?;
    let assertion: varotra_core::webauthn::HelloAssertion =
        serde_json::from_value(assertion).map_err(|e| format!("INVALID|{e}"))?;
    varotra_core::webauthn::verify_assertion(&rp_id, &entry.challenge, &credential_id, &public_key, &assertion)
        .map_err(crate::state::err)?;
    // Hello validé : la session est créée directement (aucun PIN demandé)
    let (user_id, full_name): (String, String) = c
        .query_row(
            "SELECT id, full_name FROM users WHERE username=?1 COLLATE NOCASE",
            [&username],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(crate::state::err)?;
    let permissions = auth::permissions_for_user(c, &user_id).map_err(crate::state::err)?;
    let roles = auth::roles_for_user(c, &user_id).map_err(crate::state::err)?;
    c.execute(
        "UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=?1 WHERE id=?2",
        rusqlite::params![util::now_iso(), user_id],
    )
    .map_err(crate::state::err)?;
    let ctx_final = AuthContext {
        user_id,
        username,
        full_name,
        roles: roles.into_iter().map(|(_, name)| name).collect(),
        permissions,
    };
    let token = state.create_session(ctx_final.clone());
    Ok(serde_json::json!({ "token": token, "context": ctx_final }))
}

fn base64url_random(n: usize) -> String {
    use base64::Engine;
    use rand::RngCore;
    let mut buf = vec![0u8; n];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf)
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
    let status = varotra_core::licensing::activate(c, &varotra_core::licensing::ActivateInput { token: token_payload }, &state.install())?;
    Ok(serde_json::to_value(&status).unwrap())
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
    let t: varotra_core::services::settings::TaxRate = serde_json::from_value(tax).map_err(|e| format!("INVALID|{e}"))?;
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
pub fn payment_mode_save(state: State<AppState>, token: String, mode: serde_json::Value) -> R<String> {
    let ctx = ctx(&state, &token)?;
    auth::require(&ctx, "settings.manage").map_err(crate::state::err)?;
    let guard = conn(&state)?;
    let c = guard.as_ref().unwrap();
    let m: varotra_core::services::settings::PaymentMode = serde_json::from_value(mode).map_err(|e| format!("INVALID|{e}"))?;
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
pub fn expense_category_save(state: State<AppState>, token: String, category: serde_json::Value) -> R<String> {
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
    let u: varotra_core::services::settings::Unit = serde_json::from_value(unit).map_err(|e| format!("INVALID|{e}"))?;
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

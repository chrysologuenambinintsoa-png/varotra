//! Authentification : Argon2id, verrouillage anti-force brute, PIN, sessions,
//! rôles et permissions granulaires, récupération administrateur.

use crate::errors::{CoreError, CoreResult};
use crate::util;
use argon2::password_hash::{
    rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::Argon2;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

const MAX_ATTEMPTS: i64 = 5;
const LOCK_MINUTES: i64 = 15;

pub fn hash_secret(secret: &str) -> CoreResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(secret.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| CoreError::Internal(format!("hachage : {e}")))
}

pub fn verify_secret(secret: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(secret.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

fn validate_password(password: &str) -> CoreResult<()> {
    if password.len() < 8 {
        return Err(CoreError::Invalid(
            "mot de passe : 8 caractères minimum".into(),
        ));
    }
    if !password.chars().any(|c| c.is_alphabetic()) || !password.chars().any(|c| c.is_ascii_digit())
    {
        return Err(CoreError::Invalid(
            "mot de passe : lettres et chiffres requis".into(),
        ));
    }
    Ok(())
}

fn validate_pin(pin: &str) -> CoreResult<()> {
    if !(4..=8).contains(&pin.len()) || !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err(CoreError::Invalid("PIN : 4 à 8 chiffres".into()));
    }
    Ok(())
}

fn now_locked() -> String {
    let now = chrono::Utc::now() + chrono::Duration::minutes(LOCK_MINUTES);
    now.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

struct UserRow {
    id: String,
    username: String,
    full_name: String,
    password_hash: String,
    pin_hash: Option<String>,
    is_active: bool,
    failed_attempts: i64,
    locked_until: Option<String>,
}

fn load_user(conn: &Connection, username: &str) -> CoreResult<UserRow> {
    conn.query_row(
        "SELECT id, username, full_name, password_hash, pin_hash, is_active, failed_attempts, locked_until
         FROM users WHERE username=?1 COLLATE NOCASE",
        [username],
        |r| {
            Ok(UserRow {
                id: r.get(0)?,
                username: r.get(1)?,
                full_name: r.get(2)?,
                password_hash: r.get(3)?,
                pin_hash: r.get(4)?,
                is_active: r.get::<_, i64>(5)? != 0,
                failed_attempts: r.get(6)?,
                locked_until: r.get(7)?,
            })
        },
    )
    .map_err(|_| CoreError::BadCredentials)
}

fn check_lock(user: &UserRow) -> CoreResult<()> {
    if let Some(until) = &user.locked_until {
        if until.as_str() > util::now_iso().as_str() {
            return Err(CoreError::Locked(until.clone()));
        }
    }
    Ok(())
}

fn register_failure(conn: &Connection, user: &UserRow) -> CoreResult<()> {
    let attempts = user.failed_attempts + 1;
    if attempts >= MAX_ATTEMPTS {
        conn.execute(
            "UPDATE users SET failed_attempts=0, locked_until=?1 WHERE id=?2",
            rusqlite::params![now_locked(), user.id],
        )?;
        crate::audit::log(
            conn,
            None,
            Some(&user.username),
            "account.locked",
            "security",
            None,
            None,
            None,
        );
        Err(CoreError::Locked(now_locked()))
    } else {
        conn.execute(
            "UPDATE users SET failed_attempts=?1 WHERE id=?2",
            rusqlite::params![attempts, user.id],
        )?;
        Err(CoreError::BadCredentials)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthContext {
    pub user_id: String,
    pub username: String,
    pub full_name: String,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
}

pub fn permissions_for_user(conn: &Connection, user_id: &str) -> CoreResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT p.code FROM permissions p
         JOIN role_permissions rp ON rp.permission_id=p.id
         JOIN user_roles ur ON ur.role_id=rp.role_id
         WHERE ur.user_id=?1",
    )?;
    let rows = stmt.query_map([user_id], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn roles_for_user(conn: &Connection, user_id: &str) -> CoreResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT r.id, r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?1",
    )?;
    let rows = stmt.query_map([user_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn role_codes_for_user(conn: &Connection, user_id: &str) -> CoreResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT r.code FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?1",
    )?;
    let rows = stmt.query_map([user_id], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Connexion par mot de passe (avec verrouillage anti-force brute).
pub fn login(conn: &Connection, username: &str, password: &str) -> CoreResult<AuthContext> {
    let user = load_user(conn, username)?;
    if !user.is_active {
        return Err(CoreError::PermissionDenied("compte désactivé".into()));
    }
    check_lock(&user)?;
    if verify_secret(password, &user.password_hash) {
        conn.execute(
            "UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=?1 WHERE id=?2",
            rusqlite::params![util::now_iso(), user.id],
        )?;
        crate::audit::log(
            conn,
            Some(&user.id),
            Some(&user.username),
            "auth.login",
            "security",
            None,
            None,
            None,
        );
        Ok(build_context(
            conn,
            &user.id,
            &user.username,
            &user.full_name,
        )?)
    } else {
        register_failure(conn, &user)?;
        Err(CoreError::BadCredentials)
    }
}

/// Déverrouillage rapide par PIN.
pub fn unlock_with_pin(conn: &Connection, username: &str, pin: &str) -> CoreResult<AuthContext> {
    let user = load_user(conn, username)?;
    if !user.is_active {
        return Err(CoreError::PermissionDenied("compte désactivé".into()));
    }
    check_lock(&user)?;
    match &user.pin_hash {
        Some(hash) if verify_secret(pin, hash) => {
            conn.execute(
                "UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=?1 WHERE id=?2",
                rusqlite::params![util::now_iso(), user.id],
            )?;
            crate::audit::log(
                conn,
                Some(&user.id),
                Some(&user.username),
                "auth.unlock_pin",
                "security",
                None,
                None,
                None,
            );
            build_context(conn, &user.id, &user.username, &user.full_name)
        }
        _ => {
            register_failure(conn, &user)?;
            Err(CoreError::BadCredentials)
        }
    }
}

fn build_context(
    conn: &Connection,
    user_id: &str,
    username: &str,
    full_name: &str,
) -> CoreResult<AuthContext> {
    let roles = role_codes_for_user(conn, user_id)?;
    let permissions = permissions_for_user(conn, user_id)?;
    Ok(AuthContext {
        user_id: user_id.into(),
        username: username.into(),
        full_name: full_name.into(),
        roles,
        permissions,
    })
}

/// Vérifie qu'un contexte possède une permission.
pub fn require(ctx: &AuthContext, permission: &str) -> CoreResult<()> {
    if ctx.permissions.iter().any(|p| p == permission) {
        Ok(())
    } else {
        Err(CoreError::PermissionDenied(permission.into()))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewUser {
    pub username: String,
    pub full_name: String,
    pub password: String,
    pub pin: Option<String>,
    pub role_ids: Vec<String>,
}

pub fn create_user(conn: &Connection, ctx: &AuthContext, new: &NewUser) -> CoreResult<String> {
    require(ctx, "employees.manage")?;
    if new.username.trim().len() < 3 {
        return Err(CoreError::Invalid(
            "nom d'utilisateur : 3 caractères minimum".into(),
        ));
    }
    if new.full_name.trim().is_empty() {
        return Err(CoreError::Invalid("le nom complet est requis".into()));
    }
    if new.role_ids.is_empty() {
        return Err(CoreError::Invalid(
            "au moins un rôle doit être attribué".into(),
        ));
    }
    validate_assignable_roles(conn, &new.role_ids)?;
    validate_password(&new.password)?;
    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users WHERE username=?1 COLLATE NOCASE",
        [new.username.trim()],
        |r| r.get(0),
    )?;
    if exists > 0 {
        return Err(CoreError::Conflict("nom d'utilisateur déjà utilisé".into()));
    }
    let id = util::new_id();
    let now = util::now_iso();
    let pin_hash = match new.pin.as_deref() {
        Some(pin) if !pin.is_empty() => {
            validate_pin(pin)?;
            Some(hash_secret(pin)?)
        }
        _ => None,
    };
    conn.execute(
        "INSERT INTO users (id, username, full_name, password_hash, pin_hash, is_active, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,1,?6,?6)",
        rusqlite::params![
            id,
            new.username.trim(),
            new.full_name.trim(),
            hash_secret(&new.password)?,
            pin_hash,
            now
        ],
    )?;
    for role in &new.role_ids {
        conn.execute(
            "INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?1,?2)",
            rusqlite::params![id, role],
        )?;
    }
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "users.create",
        "employees",
        Some("users"),
        Some(&id),
        Some(&serde_json::json!({"username": new.username})),
    );
    Ok(id)
}

pub fn update_user_active(
    conn: &Connection,
    ctx: &AuthContext,
    user_id: &str,
    active: bool,
) -> CoreResult<()> {
    require(ctx, "employees.manage")?;
    if !active {
        if ctx.user_id == user_id {
            return Err(CoreError::PermissionDenied(
                "vous ne pouvez pas désactiver votre propre compte".into(),
            ));
        }
        let has_owner_role: i64 = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?1 AND r.code='owner')",
            [user_id],
            |r| r.get(0),
        )?;
        if has_owner_role != 0 {
            return Err(CoreError::PermissionDenied(
                "le compte propriétaire ne peut pas être désactivé".into(),
            ));
        }
        let has_admin_role: i64 = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?1 AND r.code='admin')",
            [user_id],
            |r| r.get(0),
        )?;
        if has_admin_role != 0 {
            let active_admins: i64 = conn.query_row(
                "SELECT COUNT(DISTINCT u.id) FROM users u \
                 JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id \
                 WHERE u.is_active=1 AND r.code IN ('owner','admin')",
                [],
                |r| r.get(0),
            )?;
            if active_admins <= 1 {
                return Err(CoreError::Conflict(
                    "impossible de désactiver le dernier administrateur actif".into(),
                ));
            }
        }
    }
    let updated = conn.execute(
        "UPDATE users SET is_active=?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![active as i64, util::now_iso(), user_id],
    )?;
    if updated == 0 {
        return Err(CoreError::NotFound("utilisateur introuvable".into()));
    }
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "users.set_active",
        "employees",
        Some("users"),
        Some(user_id),
        Some(&serde_json::json!({"active": active})),
    );
    Ok(())
}

pub fn set_password(
    conn: &Connection,
    ctx: &AuthContext,
    target_user: &str,
    new_password: &str,
) -> CoreResult<()> {
    let self_change = ctx.user_id == target_user;
    if !self_change {
        require(ctx, "employees.manage")?;
    }
    validate_password(new_password)?;
    conn.execute(
        "UPDATE users SET password_hash=?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![hash_secret(new_password)?, util::now_iso(), target_user],
    )?;
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "users.password_changed",
        "security",
        Some("users"),
        Some(target_user),
        None,
    );
    Ok(())
}

pub fn set_pin(
    conn: &Connection,
    ctx: &AuthContext,
    target_user: &str,
    pin: &str,
) -> CoreResult<()> {
    if ctx.user_id != target_user {
        require(ctx, "employees.manage")?;
    }
    validate_pin(pin)?;
    conn.execute(
        "UPDATE users SET pin_hash=?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![hash_secret(pin)?, util::now_iso(), target_user],
    )?;
    Ok(())
}

// Validations exposées pour l'assistant de configuration
pub(crate) fn validate_password_for_setup(password: &str) -> CoreResult<()> {
    validate_password(password)
}

pub(crate) fn validate_pin_for_setup(pin: &str) -> CoreResult<()> {
    validate_pin(pin)
}

#[derive(Debug)]
pub struct AdminAccountCreated {
    pub user_id: String,
    pub recovery_code: String,
}

/// Crée le compte administrateur initial (hors transaction : Argon2 est coûteux).
pub(crate) fn create_admin_account(
    conn: &Connection,
    admin: &super::super::models::AdminInput,
) -> CoreResult<AdminAccountCreated> {
    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users WHERE username=?1 COLLATE NOCASE",
        [admin.username.trim()],
        |r| r.get(0),
    )?;
    if exists > 0 {
        return Err(CoreError::Conflict("nom d'utilisateur déjà utilisé".into()));
    }
    let id = util::new_id();
    let now = util::now_iso();
    conn.execute(
        "INSERT INTO users (id, username, full_name, password_hash, pin_hash, is_active, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,1,?6,?6)",
        rusqlite::params![
            id,
            admin.username.trim(),
            admin.full_name.trim(),
            hash_secret(&admin.password)?,
            hash_secret(&admin.pin)?,
            now
        ],
    )?;
    // Rôle administrateur + propriétaire
    conn.execute(
        "INSERT OR IGNORE INTO user_roles (user_id, role_id)
         SELECT ?1, id FROM roles WHERE code IN ('admin','owner')",
        [&id],
    )?;
    // Code de récupération (affiché une seule fois)
    let code = format!(
        "{}-{}-{}-{}",
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase()
    );
    conn.execute(
        "UPDATE users SET recovery_hash=?1 WHERE id=?2",
        rusqlite::params![hash_secret(&code)?, id],
    )?;
    Ok(AdminAccountCreated {
        user_id: id,
        recovery_code: code,
    })
}

/// Code de récupération administrateur : généré une fois, affiché une fois,
/// stocké uniquement haché. Utilisable pour réinitialiser le mot de passe admin.
pub fn generate_recovery_code(
    conn: &Connection,
    ctx: &AuthContext,
    target_user: &str,
) -> CoreResult<String> {
    if ctx.user_id != target_user {
        require(ctx, "employees.manage")?;
    }
    let code = format!(
        "{}-{}-{}-{}",
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase(),
        hex::encode(rand::random::<[u8; 2]>()).to_uppercase()
    );
    conn.execute(
        "UPDATE users SET recovery_hash=?1, updated_at=?2 WHERE id=?3",
        rusqlite::params![hash_secret(&code)?, util::now_iso(), target_user],
    )?;
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "users.recovery_code_generated",
        "security",
        Some("users"),
        Some(target_user),
        None,
    );
    Ok(code)
}

/// Récupération sécurisée : le code à usage unique réinitialise le mot de passe.
pub fn recover_admin(
    conn: &Connection,
    username: &str,
    recovery_code: &str,
    new_password: &str,
) -> CoreResult<()> {
    let user = load_user(conn, username)?;
    validate_password(new_password)?;
    let hash: Option<String> = conn
        .query_row(
            "SELECT recovery_hash FROM users WHERE id=?1",
            [&user.id],
            |r| r.get(0),
        )
        .ok();
    match hash {
        Some(h) if verify_secret(recovery_code, &h) => {
            conn.execute(
                "UPDATE users SET password_hash=?1, recovery_hash=NULL, failed_attempts=0, locked_until=NULL, updated_at=?2 WHERE id=?3",
                rusqlite::params![hash_secret(new_password)?, util::now_iso(), user.id],
            )?;
            crate::audit::log(
                conn,
                Some(&user.id),
                Some(username),
                "auth.recovery_used",
                "security",
                None,
                None,
                None,
            );
            Ok(())
        }
        _ => Err(CoreError::BadCredentials),
    }
}

// ---------------------------------------------------------------------------
// Gestion des rôles et permissions (Paramètres → Sécurité)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleDef {
    pub id: Option<String>,
    pub code: String,
    pub name: String,
    pub permissions: Vec<String>,
    #[serde(default)]
    pub is_system: bool,
}

pub fn list_roles(conn: &Connection) -> CoreResult<Vec<RoleDef>> {
    let mut stmt =
        conn.prepare("SELECT id, code, name, is_system FROM roles ORDER BY is_system DESC, code")?;
    let mut out = Vec::new();
    let rows = stmt.query_map([], |r| {
        Ok(RoleDef {
            id: Some(r.get(0)?),
            code: r.get(1)?,
            name: r.get(2)?,
            permissions: vec![],
            is_system: r.get::<_, i64>(3)? != 0,
        })
    })?;
    for row in rows {
        let mut role = row?;
        let mut p = conn.prepare(
            "SELECT p.code FROM permissions p JOIN role_permissions rp ON rp.permission_id=p.id WHERE rp.role_id=?1",
        )?;
        role.permissions = p
            .query_map([&role.id.clone().unwrap_or_default()], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(role);
    }
    Ok(out)
}

pub fn list_permissions(conn: &Connection) -> CoreResult<Vec<(String, String, String)>> {
    let mut stmt =
        conn.prepare("SELECT code, module, description FROM permissions ORDER BY module, code")?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_role(conn: &Connection, ctx: &AuthContext, role: &RoleDef) -> CoreResult<String> {
    require(ctx, "employees.manage")?;
    let name = role.name.trim();
    if name.is_empty() {
        return Err(CoreError::Invalid("le nom du rôle est requis".into()));
    }
    if role.permissions.is_empty() {
        return Err(CoreError::Invalid(
            "un rôle doit contenir au moins une autorisation".into(),
        ));
    }
    let mut unique_permissions = std::collections::HashSet::new();
    for code in &role.permissions {
        let known: i64 = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM permissions WHERE code=?1)",
            [code],
            |r| r.get(0),
        )?;
        if known == 0 || !unique_permissions.insert(code) {
            return Err(CoreError::Invalid(format!(
                "permission inconnue ou dupliquée : {code}"
            )));
        }
    }
    let id = match &role.id {
        Some(id) => {
            let (is_system, existing_code): (i64, String) =
                conn.query_row("SELECT is_system, code FROM roles WHERE id=?1", [id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            if is_system != 0 || !existing_code.starts_with("custom_") {
                return Err(CoreError::PermissionDenied(
                    "les rôles système ne sont pas modifiables".into(),
                ));
            }
            let assigned_to_self: i64 = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM user_roles WHERE user_id=?1 AND role_id=?2)",
                rusqlite::params![ctx.user_id, id],
                |r| r.get(0),
            )?;
            if assigned_to_self != 0 {
                return Err(CoreError::PermissionDenied(
                    "vous ne pouvez pas modifier un rôle qui vous est attribué".into(),
                ));
            }
            conn.execute(
                "UPDATE roles SET name=?1 WHERE id=?2",
                rusqlite::params![name, id],
            )?;
            id.clone()
        }
        None => {
            let code = role.code.trim().to_lowercase();
            if !code.starts_with("custom_")
                || code.len() <= "custom_".len()
                || !code
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
            {
                return Err(CoreError::Invalid(
                    "le code du rôle doit commencer par custom_".into(),
                ));
            }
            let id = util::new_id();
            conn.execute(
                "INSERT INTO roles (id, code, name, is_system) VALUES (?1,?2,?3,0)",
                rusqlite::params![id, code, name],
            )?;
            id
        }
    };
    conn.execute("DELETE FROM role_permissions WHERE role_id=?1", [&id])?;
    for code in &role.permissions {
        conn.execute(
            "INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
             SELECT ?1, id FROM permissions WHERE code=?2",
            rusqlite::params![id, code],
        )?;
    }
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "roles.update",
        "security",
        Some("roles"),
        Some(&id),
        Some(&serde_json::json!({"permissions": role.permissions.len()})),
    );
    Ok(id)
}

pub fn set_user_roles(
    conn: &Connection,
    ctx: &AuthContext,
    user_id: &str,
    role_ids: &[String],
) -> CoreResult<()> {
    require(ctx, "employees.manage")?;
    if ctx.user_id == user_id {
        return Err(CoreError::PermissionDenied(
            "vous ne pouvez pas modifier vos propres rôles".into(),
        ));
    }
    let user_exists: i64 = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM users WHERE id=?1)",
        [user_id],
        |r| r.get(0),
    )?;
    if user_exists == 0 {
        return Err(CoreError::NotFound("utilisateur introuvable".into()));
    }
    if role_ids.is_empty() {
        return Err(CoreError::Invalid(
            "au moins un rôle doit être attribué".into(),
        ));
    }
    let owns_store: i64 = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=?1 AND r.code='owner')",
        [user_id],
        |r| r.get(0),
    )?;
    if owns_store != 0 {
        return Err(CoreError::PermissionDenied(
            "le rôle du propriétaire ne peut pas être modifié".into(),
        ));
    }
    validate_assignable_roles(conn, role_ids)?;
    conn.execute("DELETE FROM user_roles WHERE user_id=?1", [user_id])?;
    for r in role_ids {
        conn.execute(
            "INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?1,?2)",
            rusqlite::params![user_id, r],
        )?;
    }
    crate::audit::log(
        conn,
        Some(&ctx.user_id),
        Some(&ctx.username),
        "users.roles_changed",
        "security",
        Some("users"),
        Some(user_id),
        None,
    );
    Ok(())
}

pub fn list_users(conn: &Connection) -> CoreResult<Vec<crate::models::UserView>> {
    let mut stmt = conn.prepare(
        "SELECT id, username, full_name, is_active, last_login_at, created_at FROM users ORDER BY created_at",
    )?;
    let mut out = Vec::new();
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, Option<String>>(4)?,
            r.get::<_, String>(5)?,
        ))
    })?;
    for row in rows {
        let (id, username, full_name, is_active, last_login_at, created_at) = row?;
        let mut roles_stmt = conn.prepare(
            "SELECT r.id, r.code, r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?1",
        )?;
        let roles = roles_stmt
            .query_map([&id], |r| {
                Ok(crate::models::RoleView {
                    id: r.get(0)?,
                    code: r.get(1)?,
                    name: r.get(2)?,
                    permissions: vec![],
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(crate::models::UserView {
            id,
            username,
            full_name,
            is_active: is_active != 0,
            roles,
            last_login_at,
            created_at,
        });
    }
    Ok(out)
}

fn validate_assignable_roles(conn: &Connection, role_ids: &[String]) -> CoreResult<()> {
    let mut seen = std::collections::HashSet::new();
    for role_id in role_ids {
        if !seen.insert(role_id) {
            return Err(CoreError::Invalid("rôle attribué plusieurs fois".into()));
        }
        let code: Option<String> = conn
            .query_row("SELECT code FROM roles WHERE id=?1", [role_id], |r| {
                r.get(0)
            })
            .optional()?;
        match code {
            None => return Err(CoreError::Invalid("rôle introuvable".into())),
            Some(code) if code == "owner" => {
                return Err(CoreError::PermissionDenied(
                    "le rôle propriétaire ne peut pas être attribué".into(),
                ));
            }
            Some(_) => {}
        }
    }
    Ok(())
}

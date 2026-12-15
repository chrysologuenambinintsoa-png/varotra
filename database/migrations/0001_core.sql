-- ============================================================
-- VAROTRA — Migration 0001 : Noyau (magasin, utilisateurs, sécurité,
-- licences, devises, unités, taxes, référentiels, comptabilité de base)
--
-- Conventions globales :
--   * IDs : TEXT (UUID v4)
--   * Montants : INTEGER en unités mineures (centimes / iraimanja)
--   * Quantités : INTEGER en milli-unités (×1000, pour les poids/volumes)
--   * Taux / pourcentages : INTEGER en points de base (1 % = 100 bp)
--   * Dates et heures : TEXT ISO-8601 UTC
--   * PRAGMA foreign_keys = ON activé à l'ouverture
-- ============================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
    version    TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);

-- ------------------------------------------------------------
-- Magasin et propriétaire
-- ------------------------------------------------------------
CREATE TABLE owners (
    id         TEXT PRIMARY KEY,
    full_name  TEXT NOT NULL,
    phone      TEXT,
    address    TEXT,
    email      TEXT,
    identifier TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE stores (
    id             TEXT PRIMARY KEY,
    owner_id       TEXT REFERENCES owners(id),
    name           TEXT NOT NULL,
    legal_name     TEXT,
    shop_type      TEXT NOT NULL DEFAULT 'grocery',
    address        TEXT,
    city           TEXT,
    region         TEXT,
    country        TEXT DEFAULT 'Madagascar',
    phone          TEXT,
    email          TEXT,
    logo_path      TEXT,
    nif            TEXT,
    stat           TEXT,
    rcs            TEXT,
    other_legal    TEXT,
    main_currency  TEXT NOT NULL DEFAULT 'MGA',
    timezone       TEXT NOT NULL DEFAULT 'Indian/Antananarivo',
    date_format    TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
    number_format  TEXT NOT NULL DEFAULT 'fr-FR',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Devises et taux de change (100 % local, taux saisis manuellement)
-- ------------------------------------------------------------
CREATE TABLE currencies (
    code             TEXT PRIMARY KEY,       -- MGA, EUR, USD, ...
    name             TEXT NOT NULL,
    symbol           TEXT NOT NULL,
    decimals         INTEGER NOT NULL DEFAULT 2,
    is_main          INTEGER NOT NULL DEFAULT 0,
    rate_to_main     INTEGER NOT NULL DEFAULT 1000000, -- ×1e6 : 1 devise = rate_to_main/1e6 devise principale
    rate_updated_at  TEXT,
    is_active        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE exchange_rates (
    id            TEXT PRIMARY KEY,
    currency_code TEXT NOT NULL REFERENCES currencies(code),
    rate_scaled   INTEGER NOT NULL,          -- ×1e6
    source        TEXT NOT NULL DEFAULT 'manual',
    applied_at    TEXT NOT NULL,
    created_by    TEXT
);

-- ------------------------------------------------------------
-- Utilisateurs, rôles, permissions
-- ------------------------------------------------------------
CREATE TABLE users (
    id                   TEXT PRIMARY KEY,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name            TEXT NOT NULL,
    password_hash        TEXT NOT NULL,      -- Argon2id (PHC string)
    pin_hash             TEXT,               -- Argon2id
    recovery_hash        TEXT,               -- code de récupération administrateur (usage unique)
    is_active            INTEGER NOT NULL DEFAULT 1,
    failed_attempts      INTEGER NOT NULL DEFAULT 0,
    locked_until         TEXT,
    last_login_at        TEXT,
    hello_credential_id  TEXT,               -- Windows Hello / WebAuthn (ID d'assertion)
    hello_public_key     TEXT,               -- COSE ES256 en base64
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);

CREATE TABLE roles (
    id        TEXT PRIMARY KEY,
    code      TEXT NOT NULL UNIQUE,
    name      TEXT NOT NULL,
    is_system INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE permissions (
    id          TEXT PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    module      TEXT NOT NULL,
    description TEXT
);

CREATE TABLE role_permissions (
    role_id       TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_roles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

-- ------------------------------------------------------------
-- Licences (Ed25519, vérification locale hors connexion)
-- ------------------------------------------------------------
CREATE TABLE licenses (
    id           TEXT PRIMARY KEY,
    licensee     TEXT,
    license_type TEXT NOT NULL,              -- perpetual | term | demo
    edition      TEXT NOT NULL DEFAULT 'Standard',
    token        TEXT NOT NULL,              -- charge utile signée complète
    payload_json TEXT NOT NULL,
    signature    TEXT NOT NULL,
    issued_at    TEXT,
    activated_at TEXT,
    expires_at   TEXT,
    install_id   TEXT,
    status       TEXT NOT NULL DEFAULT 'active',  -- active | expired | invalid | deactivated
    created_at   TEXT NOT NULL
);

CREATE TABLE license_activations (
    id          TEXT PRIMARY KEY,
    license_id  TEXT REFERENCES licenses(id),
    event       TEXT NOT NULL,               -- activated | rejected | expired | deactivated | reactivated
    detail      TEXT,
    occurred_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Journal d'audit et notifications
-- ------------------------------------------------------------
CREATE TABLE audit_logs (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    username    TEXT,
    action      TEXT NOT NULL,
    module      TEXT,
    entity_type TEXT,
    entity_id   TEXT,
    details     TEXT,                        -- JSON libre
    occurred_at TEXT NOT NULL
);

CREATE TABLE notifications (
    id         TEXT PRIMARY KEY,
    level      TEXT NOT NULL DEFAULT 'info', -- info | warning | danger | success
    title      TEXT NOT NULL,
    message    TEXT,
    module     TEXT,
    entity_id  TEXT,
    is_read    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Paramètres applicatifs
-- ------------------------------------------------------------
CREATE TABLE application_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT,                         -- JSON
    updated_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Unités de mesure et conversions
-- ------------------------------------------------------------
CREATE TABLE units (
    id        TEXT PRIMARY KEY,
    code      TEXT NOT NULL UNIQUE,
    name      TEXT NOT NULL,
    kind      TEXT NOT NULL DEFAULT 'unit',  -- unit | weight | volume | length
    decimals  INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE unit_conversions (
    id            TEXT PRIMARY KEY,
    from_unit_id  TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    to_unit_id    TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    factor_scaled INTEGER NOT NULL,          -- ×1e6 : 1 from = factor/1e6 to
    UNIQUE (from_unit_id, to_unit_id)
);

-- ------------------------------------------------------------
-- Taxes et modes de paiement
-- ------------------------------------------------------------
CREATE TABLE tax_rates (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    rate_bp    INTEGER NOT NULL,             -- points de base : 20 % = 2000
    is_default INTEGER NOT NULL DEFAULT 0,
    is_active  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE payment_modes (
    id           TEXT PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    requires_ref INTEGER NOT NULL DEFAULT 0,  -- référence obligatoire (chèque, mobile money...)
    is_cash_like INTEGER NOT NULL DEFAULT 0,  -- alimente la caisse physique
    sort         INTEGER NOT NULL DEFAULT 0,
    is_active    INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE expense_categories (
    id        TEXT PRIMARY KEY,
    code      TEXT,
    name      TEXT NOT NULL,
    is_system INTEGER NOT NULL DEFAULT 0,
    sort      INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

-- ------------------------------------------------------------
-- Comptabilité : plan, journaux, périodes
-- ------------------------------------------------------------
CREATE TABLE accounting_accounts (
    id        TEXT PRIMARY KEY,
    code      TEXT NOT NULL UNIQUE,
    name      TEXT NOT NULL,
    class     INTEGER NOT NULL,              -- 1..7
    acc_type  TEXT NOT NULL,                 -- asset | liability | equity | revenue | expense
    parent_id TEXT REFERENCES accounting_accounts(id),
    is_system INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE accounting_journals (
    id   TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    jtype TEXT NOT NULL DEFAULT 'general'     -- sales | purchase | cash | bank | general
);

CREATE TABLE accounting_periods (
    id        TEXT PRIMARY KEY,
    year      INTEGER NOT NULL UNIQUE,
    start_date TEXT NOT NULL,
    end_date  TEXT NOT NULL,
    status    TEXT NOT NULL DEFAULT 'open',  -- open | closed
    closed_at TEXT,
    closed_by TEXT
);

-- ------------------------------------------------------------
-- Sauvegardes
-- ------------------------------------------------------------
CREATE TABLE backup_history (
    id          TEXT PRIMARY KEY,
    path        TEXT NOT NULL,
    size_bytes  INTEGER NOT NULL DEFAULT 0,
    sha256      TEXT,
    kind        TEXT NOT NULL DEFAULT 'manual', -- manual | auto | on_close | periodic
    app_version TEXT,
    db_version  TEXT,
    verified    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Séquences de numérotation des documents
-- ------------------------------------------------------------
CREATE TABLE sequences (
    id          TEXT PRIMARY KEY,
    store_id    TEXT NOT NULL,
    doc_type    TEXT NOT NULL,               -- invoice | ticket | sale | po | receipt | expense | revenue | loss | refund | entry
    year        INTEGER NOT NULL,
    prefix      TEXT NOT NULL,
    next_number INTEGER NOT NULL DEFAULT 1,
    UNIQUE (store_id, doc_type, year)
);

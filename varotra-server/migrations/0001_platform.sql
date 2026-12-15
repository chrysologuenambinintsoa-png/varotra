-- Plateforme VAROTRA — tables sources de vérité serveur (doc d'architecture §7.1, Phase 2).
-- Conventions : PK UUID v4, montants en unités mineures (BIGINT), horodatage TIMESTAMPTZ UTC,
-- suppressions RESTRICT sur les données commerciales, statuts contraints par CHECK.
-- La synchronisation métier (sync_events, cursors…) arrivera avec la Phase 3 (0002_sync.sql).

-- ============ Comptes globaux ============

CREATE TABLE account_users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    phone TEXT,
    password_hash TEXT NOT NULL,                      -- Argon2id (format PHC), même primitive que le client
    full_name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'user' CHECK (account_type IN ('user', 'supplier', 'customer')),
    supplier_id UUID,                                 -- liaison portail fournisseur (Phase 5)
    customer_id UUID,                                 -- liaison espace client (Phase 8)
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,                         -- verrouillage anti-force brute
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============ Magasins ============

CREATE TABLE stores (
    id UUID PRIMARY KEY,
    owner_account_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    store_code TEXT NOT NULL UNIQUE,                  -- ex. VTR-8F3K2 : identifiant lisible, jamais authentifiant (règle absolue 16)
    name TEXT NOT NULL,
    legal_name TEXT,
    shop_type TEXT,
    address TEXT,
    city TEXT,
    region TEXT,
    country TEXT,
    phone TEXT,
    email TEXT,
    nif TEXT,
    stat TEXT,
    main_currency TEXT NOT NULL DEFAULT 'MGA',
    timezone TEXT NOT NULL DEFAULT 'Indian/Antananarivo',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'terminated'))
);

CREATE INDEX idx_stores_owner ON stores(owner_account_id);

CREATE TABLE user_store_memberships (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    role_code TEXT NOT NULL CHECK (role_code IN ('owner', 'admin', 'manager', 'cashier')),
    permission_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, store_id)
);

CREATE INDEX idx_memberships_store ON user_store_memberships(store_id);

CREATE TABLE store_invitations (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    email_or_phone TEXT NOT NULL,
    role_code TEXT NOT NULL CHECK (role_code IN ('admin', 'manager', 'cashier')),   -- jamais 'owner'
    permission_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
    token_hash TEXT NOT NULL UNIQUE,                  -- SHA-256 du jeton ; le jeton brut n'est jamais stocké
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    accepted_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'expired', 'revoked')),
    created_by UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_invitations_store ON store_invitations(store_id);

-- ============ Appareils et sessions ============

CREATE TABLE devices (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    platform TEXT NOT NULL CHECK (platform IN ('windows', 'android')),
    device_name TEXT NOT NULL,
    hardware_id TEXT NOT NULL,
    push_token TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ
);

-- Un seul appareil actif par matériel et par magasin (ré-enrôlement possible après révocation).
CREATE UNIQUE INDEX uq_devices_active_hardware ON devices(store_id, hardware_id) WHERE status = 'active';
CREATE INDEX idx_devices_store ON devices(store_id);

CREATE TABLE device_sessions (
    id UUID PRIMARY KEY,
    -- Écart documenté vs doc §7.1 : device_id nullable tant que l'enrôlement
    -- Phase 2 n'est pas branché (squelette) ; user_id ajouté pour résoudre le
    -- propriétaire d'un refresh token sans passer par l'appareil.
    device_id UUID REFERENCES devices(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL UNIQUE,          -- SHA-256 ; le jeton brut n'est jamais stocké
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    revoked_reason TEXT                               -- 'rotation' | 'déconnexion' | révocation à distance
);

CREATE INDEX idx_sessions_user ON device_sessions(user_id);
CREATE INDEX idx_sessions_active_expiry ON device_sessions(expires_at) WHERE revoked_at IS NULL;

-- ============ Licences hybrides (doc §9) ============

CREATE TABLE license_plans (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    max_registers INTEGER NOT NULL,
    max_stores INTEGER NOT NULL,
    max_users INTEGER NOT NULL,
    cloud_storage_mb INTEGER NOT NULL,
    features JSONB NOT NULL DEFAULT '[]'::jsonb,
    retention_days INTEGER NOT NULL,
    price BIGINT NOT NULL DEFAULT 0,                  -- unités mineures (à définir par l'éditeur)
    currency TEXT NOT NULL DEFAULT 'MGA',
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Forfaits de départ (Phase 2 — cohérents avec le jeton cible §9.3).
INSERT INTO license_plans (code, name, max_registers, max_stores, max_users, cloud_storage_mb, features, retention_days) VALUES
    ('standard-2026', 'Standard', 1, 1, 3, 512,
     '["pos", "inventory", "accounting"]'::jsonb, 365),
    ('pro-2026', 'Pro', 3, 3, 10, 5120,
     '["pos", "inventory", "accounting", "sync", "supplier-portal"]'::jsonb, 730);

CREATE TABLE store_licenses (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    plan_code TEXT NOT NULL REFERENCES license_plans(code) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired', 'suspended', 'terminated')),
    issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    activated_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    grace_until TIMESTAMPTZ,                          -- période de grâce : jamais de suppression de données (règle absolue 11)
    max_devices INTEGER NOT NULL,
    token TEXT,                                       -- jeton Ed25519 base64(payload).base64(signature) émis par la console éditeur
    payload JSONB,                                    -- payload du jeton (store_id, store_code, plan_code, features…)
    signature TEXT,                                   -- signature Ed25519 (base64)
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_licenses_store ON store_licenses(store_id, created_at DESC);

CREATE TABLE license_payments (
    id UUID PRIMARY KEY,
    store_license_id UUID NOT NULL REFERENCES store_licenses(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL,                           -- unités mineures
    currency TEXT NOT NULL DEFAULT 'MGA',
    method TEXT NOT NULL,
    reference TEXT,
    paid_at TIMESTAMPTZ NOT NULL,
    recorded_by UUID REFERENCES account_users(id) ON DELETE SET NULL
);

CREATE TABLE license_history (
    id UUID PRIMARY KEY,
    store_license_id UUID NOT NULL REFERENCES store_licenses(id) ON DELETE RESTRICT,
    event TEXT NOT NULL CHECK (event IN
        ('issued', 'activated', 'renewed', 'suspended', 'reactivated', 'expired', 'terminated', 'rejected')),
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor UUID REFERENCES account_users(id) ON DELETE SET NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_license_history_license ON license_history(store_license_id, occurred_at);

-- ============ Portails (comptes fournisseurs et clients, Phases 5 et 8) ============

CREATE TABLE supplier_accounts (
    id UUID PRIMARY KEY,
    company_name TEXT NOT NULL,
    contact_name TEXT,
    email TEXT NOT NULL UNIQUE,
    phone TEXT,
    address TEXT,
    tax_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'ended')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supplier_store_relationships (
    id UUID PRIMARY KEY,
    supplier_id UUID NOT NULL REFERENCES supplier_accounts(id) ON DELETE RESTRICT,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'ended')),
    commercial_terms JSONB NOT NULL DEFAULT '{}'::jsonb,
    associated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (supplier_id, store_id)
);

CREATE TABLE customer_accounts (
    id UUID PRIMARY KEY,
    email_or_phone TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'ended')),
    loyalty_policy JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customer_store_relationships (
    id UUID PRIMARY KEY,
    customer_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE RESTRICT,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'ended')),
    features_enabled JSONB NOT NULL DEFAULT '{}'::jsonb,   -- options activées par le magasin
    loyalty_points BIGINT NOT NULL DEFAULT 0,
    credit_limit BIGINT NOT NULL DEFAULT 0,                -- unités mineures
    credit_balance BIGINT NOT NULL DEFAULT 0,
    associated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (customer_id, store_id)
);

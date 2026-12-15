-- Phase 3 (RBAC étendu) + Phase 4 (moteur de synchronisation) — doc §7.3, §10, §16.
-- Conventions identiques à 0001 : UUID v4, unités mineures, TIMESTAMPTZ UTC,
-- suppressions RESTRICT sur les données commerciales, statuts contraints par CHECK.

-- ============ Rôles étendus (§16.1) ============
-- Le client local (database/seeds/baseline.sql) possède déjà les rôles
-- stock_manager et accountant ; les contraintes serveur sont alignées.
ALTER TABLE user_store_memberships DROP CONSTRAINT user_store_memberships_role_code_check;
ALTER TABLE user_store_memberships ADD CONSTRAINT user_store_memberships_role_code_check
    CHECK (role_code IN ('owner', 'admin', 'manager', 'stock_manager', 'accountant', 'cashier'));

ALTER TABLE store_invitations DROP CONSTRAINT store_invitations_role_code_check;
ALTER TABLE store_invitations ADD CONSTRAINT store_invitations_role_code_check
    CHECK (role_code IN ('admin', 'manager', 'stock_manager', 'accountant', 'cashier'));  -- jamais 'owner'

-- Console éditeur : comptes plateforme distincts des comptes magasin (§17).
ALTER TABLE account_users ADD COLUMN is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- ============ Audit central (§17) ============
CREATE TABLE audit_log (
    id UUID PRIMARY KEY,
    store_id UUID REFERENCES stores(id) ON DELETE SET NULL,   -- NULL = événement plateforme (console éditeur)
    actor UUID REFERENCES account_users(id) ON DELETE SET NULL,
    device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
    action TEXT NOT NULL,                                     -- ex. 'invitation.created', 'device.revoked', 'sync.conflict'
    entity_type TEXT,
    entity_id TEXT,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_store ON audit_log(store_id, occurred_at DESC);
CREATE INDEX idx_audit_actor ON audit_log(actor, occurred_at DESC);

-- ============ Tables de synchronisation (§7.3, §10) ============
-- Journal append-first : une opération locale réussie (transaction SQLite) produit
-- un événement UUID ; le serveur déduplique et consolide. L'ordre de tirage serveur
-- (server_seq) alimente le pull incrémental par curseur d'appareil.

CREATE TABLE sync_events (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete', 'compensate')),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    local_seq BIGINT NOT NULL,
    row_version BIGINT,                                       -- entités descriptives (produits, clients…)
    occurred_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    server_seq BIGSERIAL UNIQUE,                              -- ordre de tirage serveur (pull incrémental)
    UNIQUE (entity_type, entity_id, local_seq)                -- déduplication (§10.2 étape 4)
);

CREATE INDEX idx_sync_events_store ON sync_events(store_id, server_seq);
CREATE INDEX idx_sync_events_entity ON sync_events(store_id, entity_type, entity_id);

-- Accusés de réception par appareil : un événement acquitté n'est plus retourné au pull.
CREATE TABLE sync_acks (
    id UUID PRIMARY KEY,
    event_id UUID NOT NULL REFERENCES sync_events(id) ON DELETE CASCADE,
    device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    acked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, device_id)
);

CREATE INDEX idx_sync_acks_device ON sync_acks(device_id);

-- Curseurs de pull incrémental (§7.3). Le doc prévoit un curseur par type d'entité ;
-- le pull v1 délivre un flux global inter-entités, le curseur global est porté par
-- la sentinelle '__global__' (écart documenté, réversible sans perte).
CREATE TABLE device_cursors (
    device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    entity_type TEXT NOT NULL DEFAULT '__global__',
    last_seq BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, store_id, entity_type)
);

-- Journal des sessions de synchronisation (§10.5 : panneau « journal des synchronisations »).
CREATE TABLE sync_logs (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
    direction TEXT NOT NULL CHECK (direction IN ('push', 'pull')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    pushed INTEGER NOT NULL DEFAULT 0,
    pulled INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    conflicts INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
    detail JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_sync_logs_store ON sync_logs(store_id, started_at DESC);

-- Conflits : jamais de LWW universel (§10.4) — toute résolution (auto ou manuelle) est tracée.
CREATE TABLE sync_conflicts (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    event_id UUID REFERENCES sync_events(id) ON DELETE SET NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    local_payload JSONB NOT NULL,
    remote_payload JSONB NOT NULL,
    rule_applied TEXT NOT NULL,
    resolution TEXT NOT NULL CHECK (resolution IN ('auto', 'manual', 'pending')),
    resolved_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sync_conflicts_store ON sync_conflicts(store_id, created_at DESC);

-- Miroir de consolidation : état courant serveur des entités descriptives poussées
-- par les magasins (source du pull initial et des fusions versionnées, §10.4).
-- Les données commerciales (ventes, écritures) restent append-only dans sync_events.
CREATE TABLE sync_entity_state (
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload JSONB NOT NULL,
    row_version BIGINT NOT NULL DEFAULT 1,
    deleted_at TIMESTAMPTZ,                                   -- suppression logique, jamais physique (§7.2)
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (store_id, entity_type, entity_id)
);

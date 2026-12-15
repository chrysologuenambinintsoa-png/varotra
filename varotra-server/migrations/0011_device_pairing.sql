-- Appairage des terminaux : jetons opaques, codes à usage unique et rôles
-- locaux répliqués par magasin. Les secrets ne sont jamais persistés en clair.

ALTER TABLE devices
    DROP CONSTRAINT devices_platform_check;

ALTER TABLE devices
    ADD CONSTRAINT devices_platform_check
    CHECK (platform IN ('windows', 'android', 'web'));

ALTER TABLE devices
    ADD COLUMN device_token_hash TEXT,
    ADD COLUMN role_id UUID;

CREATE UNIQUE INDEX uq_devices_device_token_hash
    ON devices(device_token_hash)
    WHERE device_token_hash IS NOT NULL;

CREATE TABLE store_device_roles (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    local_role_id TEXT NOT NULL,
    role_code TEXT NOT NULL,
    name TEXT NOT NULL,
    permissions JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(permissions) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, local_role_id),
    UNIQUE (id, store_id)
);

ALTER TABLE devices
    ADD CONSTRAINT fk_devices_store_role
    FOREIGN KEY (role_id, store_id)
    REFERENCES store_device_roles(id, store_id)
    ON DELETE RESTRICT;

CREATE TABLE device_pairing_codes (
    id UUID PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    device_name TEXT NOT NULL,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    role_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_by UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (role_id, store_id)
        REFERENCES store_device_roles(id, store_id)
        ON DELETE CASCADE
);

CREATE INDEX idx_device_pairing_codes_expiry
    ON device_pairing_codes(expires_at)
    WHERE used_at IS NULL;

CREATE INDEX idx_devices_role
    ON devices(store_id, role_id);

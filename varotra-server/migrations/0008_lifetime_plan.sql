-- Unbounded register and user entitlements are represented by NULL.
ALTER TABLE license_plans
    ALTER COLUMN max_registers DROP NOT NULL,
    ALTER COLUMN max_users DROP NOT NULL;

INSERT INTO license_plans
    (code, name, max_registers, max_stores, max_users, cloud_storage_mb, features, retention_days, currency)
VALUES
    ('lifetime', 'Licence à vie', NULL, 1, NULL, 5120,
     '["pos", "inventory", "accounting", "sync", "supplier-portal", "customer-portal"]'::jsonb,
     730, 'MGA')
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    max_registers = NULL,
    max_stores = 1,
    max_users = NULL,
    features = EXCLUDED.features,
    is_active = TRUE;

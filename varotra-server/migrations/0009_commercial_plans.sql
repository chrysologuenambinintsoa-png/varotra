-- Commercial plans shared by every active store owned by one account.
ALTER TABLE license_plans
    ADD COLUMN max_devices INTEGER;

ALTER TABLE store_licenses
    ADD COLUMN account_entitlement_id UUID;

UPDATE license_plans
SET name = 'Solo', max_stores = 1, max_devices = 1
WHERE code = 'standard-2026';

UPDATE license_plans
SET name = 'Commerce', max_stores = 3, max_devices = 5
WHERE code = 'pro-2026';

INSERT INTO license_plans
    (code, name, max_registers, max_stores, max_users, cloud_storage_mb, features, retention_days, max_devices)
VALUES
    ('multi-2026', 'Multi-Magasins', 2, 6, 100, 20480,
     '["pos", "inventory", "accounting", "sync", "supplier-portal"]'::jsonb, 730, 5)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    max_registers = EXCLUDED.max_registers,
    max_stores = EXCLUDED.max_stores,
    max_users = EXCLUDED.max_users,
    cloud_storage_mb = EXCLUDED.cloud_storage_mb,
    features = EXCLUDED.features,
    retention_days = EXCLUDED.retention_days,
    max_devices = EXCLUDED.max_devices;

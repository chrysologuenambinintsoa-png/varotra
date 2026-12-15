-- Lifetime store licences have no expiration date or device-count limit.
-- Existing term licences retain their expiration and any configured limit.
ALTER TABLE store_licenses
    ALTER COLUMN expires_at DROP NOT NULL,
    ALTER COLUMN max_devices DROP NOT NULL;

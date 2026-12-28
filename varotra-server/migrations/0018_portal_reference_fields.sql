ALTER TABLE portal_license_requests
    ADD COLUMN business_activity TEXT NOT NULL DEFAULT '',
    ADD COLUMN nif TEXT NOT NULL DEFAULT '',
    ADD COLUMN stat TEXT NOT NULL DEFAULT '',
    ADD COLUMN requested_devices INTEGER NOT NULL DEFAULT 1 CHECK (requested_devices > 0),
    ADD COLUMN device_info TEXT NOT NULL DEFAULT '',
    ADD COLUMN payment_method TEXT NOT NULL DEFAULT '',
    ADD COLUMN payment_reference TEXT NOT NULL DEFAULT '',
    ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK (payment_status IN ('unpaid', 'pending_verification', 'verified')),
    ADD COLUMN declared_stores JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN accepted_terms BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX idx_portal_license_requests_payment
    ON portal_license_requests(payment_status, created_at DESC);

UPDATE license_plans
SET price = 150000, currency = 'MGA'
WHERE code = 'standard-2026';

UPDATE license_plans
SET price = 250000, currency = 'MGA'
WHERE code = 'pro-2026';

UPDATE license_plans
SET name = 'Pro multi-appareils', price = 400000, currency = 'MGA',
    max_stores = 6, max_devices = 6
WHERE code = 'multi-2026';

UPDATE license_plans
SET name = 'Solo', max_stores = 1, max_devices = 1
WHERE code = 'standard-2026';

UPDATE license_plans
SET name = 'Commerce', max_stores = 3, max_devices = 3
WHERE code = 'pro-2026';

UPDATE store_licenses
SET account_entitlement_id = id
WHERE account_entitlement_id IS NULL;

CREATE TABLE portal_captcha_challenges (
    id UUID PRIMARY KEY,
    answer_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_portal_captcha_expiry ON portal_captcha_challenges(expires_at);

CREATE TABLE portal_license_requests (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    plan_code TEXT NOT NULL REFERENCES license_plans(code) ON DELETE RESTRICT,
    contact_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    address TEXT NOT NULL,
    store_name TEXT NOT NULL,
    store_id UUID REFERENCES stores(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    decision_note TEXT,
    decided_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    store_license_id UUID REFERENCES store_licenses(id) ON DELETE RESTRICT,
    license_token TEXT,
    license_file JSONB,
    download_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_portal_license_requests_user
    ON portal_license_requests(user_id, created_at DESC);
CREATE INDEX idx_portal_license_requests_admin
    ON portal_license_requests(status, created_at DESC);

CREATE TABLE portal_email_outbox (
    id UUID PRIMARY KEY,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    html_content TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_portal_email_outbox_pending
    ON portal_email_outbox(available_at, created_at)
    WHERE sent_at IS NULL AND attempts < 8;

CREATE TABLE cloud_license_claims (
    license_fingerprint TEXT PRIMARY KEY,
    owner_account_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    plan_code TEXT NOT NULL REFERENCES license_plans(code) ON DELETE RESTRICT,
    entitlement_id UUID NOT NULL UNIQUE,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_cloud_license_claims_owner
    ON cloud_license_claims(owner_account_id, claimed_at DESC);

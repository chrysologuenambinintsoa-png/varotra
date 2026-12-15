CREATE TABLE license_activation_codes (
    id UUID PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    token TEXT NOT NULL,
    created_by UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_redeemed_at TIMESTAMPTZ,
    redemption_count BIGINT NOT NULL DEFAULT 0 CHECK (redemption_count >= 0)
);

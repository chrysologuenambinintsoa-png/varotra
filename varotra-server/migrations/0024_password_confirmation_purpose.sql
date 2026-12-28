ALTER TABLE password_reset_tokens
    ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'password_reset';

ALTER TABLE password_reset_tokens
    ADD COLUMN IF NOT EXISTS pending_password_hash TEXT;

CREATE INDEX IF NOT EXISTS password_reset_tokens_purpose_idx
    ON password_reset_tokens(user_id, purpose, created_at DESC);

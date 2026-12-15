-- Vérification à deux facteurs pour la connexion au serveur central.
-- Seuls les hashes des codes et du jeton de challenge sont conservés.

CREATE TABLE central_login_challenges (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL UNIQUE REFERENCES account_users(id) ON DELETE CASCADE,
    challenge_token_hash TEXT NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    resend_available_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_central_login_challenges_expiry
    ON central_login_challenges(expires_at)
    WHERE used_at IS NULL;

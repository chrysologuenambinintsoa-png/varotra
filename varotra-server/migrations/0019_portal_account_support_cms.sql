ALTER TABLE account_users
    ADD COLUMN company_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN tax_identifier TEXT NOT NULL DEFAULT '',
    ADD COLUMN statistical_identifier TEXT NOT NULL DEFAULT '',
    ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'fr'
        CHECK (preferred_language IN ('fr', 'mg', 'en')),
    ADD COLUMN two_factor_preference BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE portal_support_tickets (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    subject TEXT NOT NULL,
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'answered', 'closed')),
    admin_reply TEXT,
    replied_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    replied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_portal_tickets_user ON portal_support_tickets(user_id, created_at DESC);
CREATE INDEX idx_portal_tickets_admin ON portal_support_tickets(status, created_at DESC);

CREATE TABLE portal_site_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE portal_faq (
    id UUID PRIMARY KEY,
    question_fr TEXT NOT NULL,
    answer_fr TEXT NOT NULL,
    question_en TEXT NOT NULL DEFAULT '',
    answer_en TEXT NOT NULL DEFAULT '',
    question_mg TEXT NOT NULL DEFAULT '',
    answer_mg TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Licences',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

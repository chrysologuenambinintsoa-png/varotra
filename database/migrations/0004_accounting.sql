-- ============================================================
-- VAROTRA — Migration 0004 : Écritures comptables
-- ============================================================

CREATE TABLE accounting_entries (
    id           TEXT PRIMARY KEY,
    entry_no     TEXT NOT NULL,
    journal_id   TEXT NOT NULL REFERENCES accounting_journals(id),
    entry_date   TEXT NOT NULL,
    reference    TEXT,
    memo         TEXT,
    origin_type  TEXT NOT NULL DEFAULT 'manual', -- sale | purchase | expense | revenue | loss | payment | cash | close | refund | manual
    origin_id    TEXT,
    status       TEXT NOT NULL DEFAULT 'draft', -- draft | validated | reversed
    amount_debit  INTEGER NOT NULL DEFAULT 0,
    amount_credit INTEGER NOT NULL DEFAULT 0,
    currency     TEXT NOT NULL DEFAULT 'MGA',
    reversal_of  TEXT REFERENCES accounting_entries(id),
    created_by   TEXT,
    created_at   TEXT NOT NULL,
    validated_by TEXT,
    validated_at TEXT
);

CREATE TABLE accounting_entry_lines (
    id         TEXT PRIMARY KEY,
    entry_id   TEXT NOT NULL REFERENCES accounting_entries(id) ON DELETE CASCADE,
    line_no    INTEGER NOT NULL DEFAULT 1,
    account_id TEXT NOT NULL REFERENCES accounting_accounts(id),
    debit      INTEGER NOT NULL DEFAULT 0,
    credit     INTEGER NOT NULL DEFAULT 0,
    label      TEXT,
    CHECK (debit >= 0 AND credit >= 0 AND (debit > 0 OR credit > 0))
);

CREATE INDEX idx_entries_date ON accounting_entries(entry_date);
CREATE INDEX idx_entries_origin ON accounting_entries(origin_type, origin_id);
CREATE INDEX idx_entry_lines_entry ON accounting_entry_lines(entry_id);
CREATE INDEX idx_entry_lines_account ON accounting_entry_lines(account_id);

CREATE TABLE sync_outbox (
    local_seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete', 'compensate')),
    payload TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'failed', 'conflict')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL,
    synced_at TEXT
);

CREATE INDEX idx_sync_outbox_pending
    ON sync_outbox(status, next_attempt_at, local_seq);

CREATE TABLE sync_journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('push', 'pull')),
    outcome TEXT NOT NULL,
    detail TEXT,
    occurred_at TEXT NOT NULL
);

INSERT OR IGNORE INTO app_meta (key, value) VALUES
    ('cloud_store_id', NULL),
    ('cloud_device_id', NULL),
    ('sync_last_success_at', NULL);

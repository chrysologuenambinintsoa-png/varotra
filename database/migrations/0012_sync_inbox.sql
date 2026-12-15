ALTER TABLE sync_outbox ADD COLUMN row_version INTEGER;
ALTER TABLE sync_outbox ADD COLUMN resolved_at TEXT;

CREATE TABLE sync_entity_versions (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    row_version INTEGER NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE sync_inbox (
    event_id TEXT PRIMARY KEY,
    server_seq INTEGER NOT NULL UNIQUE,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    row_version INTEGER,
    outcome TEXT NOT NULL,
    payload TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    received_at TEXT NOT NULL
);

CREATE TABLE sync_local_conflicts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    server_seq INTEGER NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    row_version INTEGER NOT NULL DEFAULT 1,
    occurred_at TEXT NOT NULL,
    local_payload TEXT NOT NULL,
    remote_payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE INDEX idx_sync_local_conflicts_pending
    ON sync_local_conflicts(resolved_at, created_at);

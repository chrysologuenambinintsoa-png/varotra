-- local_seq restarts on every SQLite database; sequence collisions are only
-- duplicates when they originate from the same enrolled device.
ALTER TABLE sync_events
    DROP CONSTRAINT IF EXISTS sync_events_entity_type_entity_id_local_seq_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_events_device_entity_seq
    ON sync_events (device_id, entity_type, entity_id, local_seq);

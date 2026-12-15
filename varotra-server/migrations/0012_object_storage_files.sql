-- Fichiers externes Backblaze B2 : métadonnées seulement en PostgreSQL.
-- Les clés d'accès B2 restent dans les secrets Render, jamais dans le frontend.

CREATE TABLE object_storage_files (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES account_users(id) ON DELETE RESTRICT,
    object_key TEXT NOT NULL UNIQUE,
    b2_file_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_object_storage_files_owner
    ON object_storage_files(owner_id, created_at DESC);

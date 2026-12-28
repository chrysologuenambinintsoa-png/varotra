ALTER TABLE account_users
    ADD COLUMN avatar_file_id UUID REFERENCES object_storage_files(id) ON DELETE SET NULL,
    ADD COLUMN license_notifications BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN support_notifications BOOLEAN NOT NULL DEFAULT TRUE;

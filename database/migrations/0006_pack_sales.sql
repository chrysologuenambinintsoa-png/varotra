-- Optional pack sale: stock remains tracked in individual base units.
ALTER TABLE products ADD COLUMN pack_size INTEGER;

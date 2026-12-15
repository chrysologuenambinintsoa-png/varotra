-- ============================================================
-- VAROTRA — Migration 0002 : Catalogue et stock
-- ============================================================

CREATE TABLE categories (
    id         TEXT PRIMARY KEY,
    parent_id  TEXT REFERENCES categories(id) ON DELETE CASCADE,
    code       TEXT,
    name       TEXT NOT NULL,
    sort       INTEGER NOT NULL DEFAULT 0,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE brands (
    id        TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE warehouses (
    id         TEXT PRIMARY KEY,
    code       TEXT,
    name       TEXT NOT NULL,
    location   TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    is_active  INTEGER NOT NULL DEFAULT 1
);

-- ------------------------------------------------------------
-- Fournisseurs
-- ------------------------------------------------------------
CREATE TABLE suppliers (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    contact_name TEXT,
    phone        TEXT,
    email        TEXT,
    address      TEXT,
    city         TEXT,
    country      TEXT,
    logo_path    TEXT,
    nif          TEXT,
    stat         TEXT,
    payment_terms TEXT,                     -- conditions de paiement
    credit_days  INTEGER NOT NULL DEFAULT 0,
    notes        TEXT,
    balance      INTEGER NOT NULL DEFAULT 0, -- dette fournisseur (unités mineures)
    is_active    INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

-- Documents fournisseurs importés localement (PDF, images, CSV, Excel...)
CREATE TABLE supplier_documents (
    id                  TEXT PRIMARY KEY,
    supplier_id         TEXT REFERENCES suppliers(id),
    doc_type            TEXT NOT NULL DEFAULT 'invoice', -- invoice | delivery | other
    file_name           TEXT NOT NULL,
    file_path           TEXT NOT NULL,
    mime                TEXT,
    doc_date            TEXT,
    amount              INTEGER,
    currency            TEXT,
    extracted_json      TEXT,                -- données extraites localement (CSV/Excel) — jamais enregistrées sans validation
    status              TEXT NOT NULL DEFAULT 'imported', -- imported | matched | archived
    matched_purchase_id TEXT,
    notes               TEXT,
    created_at          TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Clients
-- ------------------------------------------------------------
CREATE TABLE customers (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    phone        TEXT,
    email        TEXT,
    address      TEXT,
    city         TEXT,
    notes        TEXT,
    credit_limit INTEGER NOT NULL DEFAULT 0, -- unités mineures, 0 = pas de crédit
    balance      INTEGER NOT NULL DEFAULT 0, -- solde dû (unités mineures)
    is_active    INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Produits
-- ------------------------------------------------------------
CREATE TABLE products (
    id                   TEXT PRIMARY KEY,
    sku                  TEXT UNIQUE,
    name                 TEXT NOT NULL,
    description          TEXT,
    image_path           TEXT,
    category_id          TEXT REFERENCES categories(id),
    brand_id             TEXT REFERENCES brands(id),
    unit_id              TEXT REFERENCES units(id),
    sale_unit_id         TEXT REFERENCES units(id),  -- unité de vente (paquet, pièce...)
    sale_type            TEXT NOT NULL DEFAULT 'unit', -- unit | weight | volume | lot
    track_stock          INTEGER NOT NULL DEFAULT 1,
    track_lot            INTEGER NOT NULL DEFAULT 0,
    track_expiry         INTEGER NOT NULL DEFAULT 0,
    is_drink             INTEGER NOT NULL DEFAULT 0,
    cost_price           INTEGER NOT NULL DEFAULT 0,  -- prix d'achat unitaire (mineures)
    sale_price           INTEGER NOT NULL DEFAULT 0,  -- prix de vente TTC si prix inclusifs de taxe
    promo_price          INTEGER,
    promo_starts         TEXT,
    promo_ends           TEXT,
    tax_rate_id          TEXT REFERENCES tax_rates(id),
    tax_inclusive        INTEGER NOT NULL DEFAULT 1,  -- prix affichés TTC
    min_stock            INTEGER NOT NULL DEFAULT 0,  -- milli-unités
    max_stock            INTEGER NOT NULL DEFAULT 0,
    default_warehouse_id TEXT REFERENCES warehouses(id),
    default_supplier_id  TEXT REFERENCES suppliers(id),
    valuation_method     TEXT NOT NULL DEFAULT 'cump', -- fifo | cump
    deposit              INTEGER NOT NULL DEFAULT 0,  -- consigne éventuelle
    shelf_life_days      INTEGER,
    status               TEXT NOT NULL DEFAULT 'active', -- active | archived
    created_by           TEXT,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);

CREATE TABLE product_variants (
    id         TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    sku        TEXT UNIQUE,
    cost_price INTEGER NOT NULL DEFAULT 0,
    sale_price INTEGER NOT NULL DEFAULT 0,
    promo_price INTEGER,
    barcode    TEXT,
    sort       INTEGER NOT NULL DEFAULT 0,
    is_active  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE product_barcodes (
    id         TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
    barcode    TEXT NOT NULL UNIQUE,
    btype      TEXT NOT NULL DEFAULT 'ean13',
    is_primary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE price_history (
    id         TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    variant_id TEXT,
    field      TEXT NOT NULL,                -- cost | sale | promo
    old_value  INTEGER,
    new_value  INTEGER,
    changed_by TEXT,
    changed_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Stock
-- ------------------------------------------------------------
-- variant_id : chaîne vide '' = sans variante (permet l'unicité avec NULL impossible)
CREATE TABLE stock_levels (
    id           TEXT PRIMARY KEY,
    product_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    variant_id   TEXT NOT NULL DEFAULT '',
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    quantity     INTEGER NOT NULL DEFAULT 0, -- milli-unités (signé)
    cump_cost    INTEGER NOT NULL DEFAULT 0, -- coût moyen pondéré courant (mineures)
    UNIQUE (product_id, variant_id, warehouse_id)
);

CREATE TABLE stock_lots (
    id             TEXT PRIMARY KEY,
    product_id     TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    warehouse_id   TEXT NOT NULL REFERENCES warehouses(id),
    lot_code       TEXT NOT NULL,
    quantity       INTEGER NOT NULL DEFAULT 0, -- milli-unités restantes
    unit_cost      INTEGER NOT NULL,
    manufactured_at TEXT,
    expires_at     TEXT,
    received_at    TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'available', -- available | depleted | expired | quarantine
    supplier_id    TEXT REFERENCES suppliers(id)
);

CREATE TABLE stock_movements (
    id             TEXT PRIMARY KEY,
    movement_no    TEXT,
    product_id     TEXT NOT NULL REFERENCES products(id),
    variant_id     TEXT,
    warehouse_id   TEXT NOT NULL REFERENCES warehouses(id),
    lot_id         TEXT REFERENCES stock_lots(id),
    movement_type  TEXT NOT NULL,             -- in | out | adjust | transfer_in | transfer_out | return_in | return_out | loss | expiry | inventory | initial
    quantity       INTEGER NOT NULL,          -- milli-unités, signé (+ entrée / − sortie)
    unit_cost      INTEGER NOT NULL DEFAULT 0,
    total_cost     INTEGER NOT NULL DEFAULT 0,
    reason         TEXT,
    ref_type       TEXT,                      -- sale | purchase | adjustment | transfer | inventory | loss | refund | initial | supplier_return
    ref_id         TEXT,
    balance_after  INTEGER,                   -- milli-unités après mouvement (par produit/entrepôt)
    user_id        TEXT,
    occurred_at    TEXT NOT NULL,
    created_at     TEXT NOT NULL
);

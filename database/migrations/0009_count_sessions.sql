-- 0009 — Inventaires tournants : sessions de comptage planifiées et rotation ABC.
--
-- L'inventaire complet (services::inventory::inventory_count) ajuste immédiatement
-- tout ce qu'on lui passe : adapté à un comptage général, pas à une rotation
-- régulière. Un inventaire tournant découpe le périmètre :
--   * une SESSION couvre une liste bornée de produits (rotation due, catégorie
--     ou liste explicite) ;
--   * le comptage se remplit PROGRESSIVEMENT (un poste à la fois, compteur
--     partiel autorisé) ;
--   * le stock n'est ajusté qu'à la VALIDATION — un seul ajustement tracé par
--     session, pertes agrégées en une écriture comptable (6581 / 601).
--
-- Rotation : classe ABC recalculable à la demande depuis stock_movements
-- (sorties 90 jours glissants ; A ≤ 80 % du flux cumulé, B ≤ 95 %, C au-delà),
-- intervalle de comptage par classe (A = 30 j, B = 90 j, C = 180 j).

CREATE TABLE count_sessions (
    id             TEXT PRIMARY KEY,
    session_no     TEXT NOT NULL,
    store_id       TEXT NOT NULL,
    warehouse_id   TEXT NOT NULL REFERENCES warehouses(id),
    name           TEXT NOT NULL,
    scope_type     TEXT NOT NULL DEFAULT 'list',  -- rotation | category | list
    scope_value    TEXT,                          -- id de catégorie (scope category)
    status         TEXT NOT NULL DEFAULT 'open',  -- open | validated | cancelled
    items_total    INTEGER NOT NULL DEFAULT 0,
    items_counted  INTEGER NOT NULL DEFAULT 0,
    loss_total     INTEGER NOT NULL DEFAULT 0,    -- milli-devise
    gain_total     INTEGER NOT NULL DEFAULT 0,
    entry_id       TEXT,                          -- écriture d'écart négatif
    created_by     TEXT NOT NULL,
    validated_by   TEXT,
    created_at     TEXT NOT NULL,
    validated_at   TEXT
);

CREATE INDEX idx_count_sessions_wh   ON count_sessions(warehouse_id, status);
CREATE INDEX idx_count_sessions_time ON count_sessions(created_at DESC);

CREATE TABLE count_session_items (
    id                 TEXT PRIMARY KEY,
    session_id         TEXT NOT NULL REFERENCES count_sessions(id) ON DELETE CASCADE,
    product_id         TEXT NOT NULL REFERENCES products(id),
    variant_id         TEXT NOT NULL DEFAULT '',
    theoretical_milli  INTEGER NOT NULL,   -- stock théorique au moment de l'ouverture
    counted_milli      INTEGER,            -- NULL = pas encore compté
    counted_at         TEXT,
    counted_by         TEXT,
    UNIQUE(session_id, product_id, variant_id)
);

CREATE INDEX idx_count_items_session ON count_session_items(session_id);
CREATE INDEX idx_count_items_product ON count_session_items(product_id);

-- Rotation ABC par (produit, entrepôt) : alimentée par recalculate_rotation.
CREATE TABLE count_rotation (
    product_id      TEXT NOT NULL REFERENCES products(id),
    warehouse_id    TEXT NOT NULL REFERENCES warehouses(id),
    stock_class     TEXT NOT NULL DEFAULT 'C',     -- A | B | C
    sold_milli_90d  INTEGER NOT NULL DEFAULT 0,    -- sorties quantité sur 90 j
    interval_days   INTEGER NOT NULL DEFAULT 180,  -- A=30, B=90, C=180
    last_counted_at TEXT,                          -- dernière session VALIDÉE
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (product_id, warehouse_id)
);

CREATE INDEX idx_rotation_due ON count_rotation(warehouse_id, stock_class, last_counted_at);

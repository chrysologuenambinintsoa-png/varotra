-- ============================================================
-- VAROTRA — Migration 0003 : Achats, ventes, caisse, finance
-- ============================================================

-- ------------------------------------------------------------
-- Achats fournisseurs
-- ------------------------------------------------------------
CREATE TABLE purchase_orders (
    id              TEXT PRIMARY KEY,
    po_no           TEXT NOT NULL,
    supplier_id     TEXT NOT NULL REFERENCES suppliers(id),
    warehouse_id    TEXT NOT NULL REFERENCES warehouses(id),
    status          TEXT NOT NULL DEFAULT 'draft', -- draft | sent | partial | received | cancelled
    order_date      TEXT NOT NULL,
    expected_date   TEXT,
    currency        TEXT NOT NULL DEFAULT 'MGA',
    exchange_rate_scaled INTEGER NOT NULL DEFAULT 1000000,
    total_amount    INTEGER NOT NULL DEFAULT 0,
    tax_total       INTEGER NOT NULL DEFAULT 0,
    notes           TEXT,
    created_by      TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE purchase_items (
    id                TEXT PRIMARY KEY,
    po_id             TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id        TEXT NOT NULL REFERENCES products(id),
    variant_id        TEXT,
    quantity          INTEGER NOT NULL,       -- milli-unités commandées
    received_quantity INTEGER NOT NULL DEFAULT 0,
    unit_cost         INTEGER NOT NULL,
    line_total        INTEGER NOT NULL DEFAULT 0,
    notes             TEXT
);

CREATE TABLE goods_receipts (
    id            TEXT PRIMARY KEY,
    receipt_no    TEXT NOT NULL,
    po_id         TEXT REFERENCES purchase_orders(id),
    supplier_id   TEXT NOT NULL REFERENCES suppliers(id),
    warehouse_id  TEXT NOT NULL REFERENCES warehouses(id),
    receipt_date  TEXT NOT NULL,
    invoice_no    TEXT,
    invoice_date  TEXT,
    total_amount  INTEGER NOT NULL DEFAULT 0, -- dette créée (TTC, mineures)
    tax_total     INTEGER NOT NULL DEFAULT 0,
    currency      TEXT NOT NULL DEFAULT 'MGA',
    notes         TEXT,
    entry_id      TEXT,                       -- écriture comptable générée
    created_by    TEXT,
    created_at    TEXT NOT NULL
);

CREATE TABLE goods_receipt_items (
    id             TEXT PRIMARY KEY,
    receipt_id     TEXT NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
    po_item_id     TEXT REFERENCES purchase_items(id),
    product_id     TEXT NOT NULL REFERENCES products(id),
    variant_id     TEXT,
    quantity       INTEGER NOT NULL,          -- milli-unités reçues
    unit_cost      INTEGER NOT NULL,          -- coût d'achat réel TTC/H HT selon réglage
    lot_code       TEXT,
    manufactured_at TEXT,
    expires_at     TEXT,
    line_total     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE supplier_payments (
    id         TEXT PRIMARY KEY,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    po_id      TEXT REFERENCES purchase_orders(id),
    amount     INTEGER NOT NULL,
    currency   TEXT NOT NULL DEFAULT 'MGA',
    method_id  TEXT REFERENCES payment_modes(id),
    reference  TEXT,
    paid_at    TEXT NOT NULL,
    notes      TEXT,
    entry_id   TEXT,
    user_id    TEXT,
    created_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Ventes
-- ------------------------------------------------------------
CREATE TABLE sales (
    id                   TEXT PRIMARY KEY,
    sale_no              TEXT NOT NULL,
    register_id          TEXT REFERENCES cash_registers(id),
    session_id           TEXT REFERENCES cash_sessions(id),
    warehouse_id         TEXT NOT NULL REFERENCES warehouses(id),
    customer_id          TEXT REFERENCES customers(id),
    user_id              TEXT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'completed', -- completed | cancelled | refunded | partially_refunded
    sale_date            TEXT NOT NULL,
    subtotal_ht          INTEGER NOT NULL DEFAULT 0,
    discount_total       INTEGER NOT NULL DEFAULT 0,
    tax_total            INTEGER NOT NULL DEFAULT 0,
    total                INTEGER NOT NULL,     -- TTC payé (mineures, devise principale)
    total_currency       TEXT,
    cost_total           INTEGER NOT NULL DEFAULT 0, -- coût de revient (marge brute)
    exchange_rate_scaled INTEGER NOT NULL DEFAULT 1000000,
    note                 TEXT,
    created_at           TEXT NOT NULL,
    cancelled_at         TEXT,
    cancel_reason        TEXT
);

CREATE TABLE sale_items (
    id            TEXT PRIMARY KEY,
    sale_id       TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id    TEXT NOT NULL REFERENCES products(id),
    variant_id    TEXT,
    name_snapshot TEXT NOT NULL,              -- nom au moment de la vente
    unit_id       TEXT,
    sale_type     TEXT NOT NULL DEFAULT 'unit',
    quantity      INTEGER NOT NULL,           -- milli-unités
    unit_price    INTEGER NOT NULL,           -- TTC saisi (ou HT selon réglage) avant remise
    discount_bp   INTEGER NOT NULL DEFAULT 0,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    tax_bp        INTEGER NOT NULL DEFAULT 0,
    tax_amount    INTEGER NOT NULL DEFAULT 0,
    line_ht       INTEGER NOT NULL DEFAULT 0,
    line_total    INTEGER NOT NULL DEFAULT 0, -- TTC payé pour la ligne
    unit_cost     INTEGER NOT NULL DEFAULT 0, -- coût de revient unitaire au moment de la vente
    lot_id        TEXT,
    notes         TEXT
);

CREATE TABLE sale_payments (
    id                   TEXT PRIMARY KEY,
    sale_id              TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    method_id            TEXT REFERENCES payment_modes(id),
    amount               INTEGER NOT NULL,    -- en devise de paiement
    currency             TEXT NOT NULL DEFAULT 'MGA',
    exchange_rate_scaled INTEGER NOT NULL DEFAULT 1000000,
    amount_main          INTEGER NOT NULL DEFAULT 0, -- converti en devise principale
    reference            TEXT,
    paid_at              TEXT NOT NULL
);

CREATE TABLE refunds (
    id         TEXT PRIMARY KEY,
    refund_no  TEXT NOT NULL,
    sale_id    TEXT NOT NULL REFERENCES sales(id),
    refund_type TEXT NOT NULL DEFAULT 'return', -- return | cancellation
    amount     INTEGER NOT NULL,                -- remboursé TTC
    currency   TEXT NOT NULL DEFAULT 'MGA',
    reason     TEXT,
    restocked  INTEGER NOT NULL DEFAULT 1,
    entry_id   TEXT,
    user_id    TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE refund_items (
    id           TEXT PRIMARY KEY,
    refund_id    TEXT NOT NULL REFERENCES refunds(id) ON DELETE CASCADE,
    sale_item_id TEXT REFERENCES sale_items(id),
    product_id   TEXT NOT NULL,
    quantity     INTEGER NOT NULL,            -- milli-unités retournées
    unit_price   INTEGER NOT NULL DEFAULT 0,
    line_total   INTEGER NOT NULL DEFAULT 0,
    restocked    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE customer_payments (
    id         TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    sale_id    TEXT REFERENCES sales(id),
    amount     INTEGER NOT NULL,
    currency   TEXT NOT NULL DEFAULT 'MGA',
    method_id  TEXT REFERENCES payment_modes(id),
    reference  TEXT,
    paid_at    TEXT NOT NULL,
    notes      TEXT,
    entry_id   TEXT,
    user_id    TEXT,
    created_at TEXT NOT NULL
);

-- Paniers mis en attente (persistés pour survivre aux redémarrages)
CREATE TABLE held_baskets (
    id          TEXT PRIMARY KEY,
    name        TEXT,
    register_id TEXT,
    user_id     TEXT,
    payload     TEXT NOT NULL,               -- JSON du panier
    created_at  TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Caisse physique (registres et sessions)
-- ------------------------------------------------------------
CREATE TABLE cash_registers (
    name       TEXT NOT NULL,
    location   TEXT,
    is_active  INTEGER NOT NULL DEFAULT 1,
    id         TEXT PRIMARY KEY
);

CREATE TABLE cash_sessions (
    id           TEXT PRIMARY KEY,
    register_id  TEXT NOT NULL REFERENCES cash_registers(id),
    user_id      TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'open', -- open | closed
    opened_at    TEXT NOT NULL,
    closed_at    TEXT,
    opening_float INTEGER NOT NULL DEFAULT 0,
    expected_cash INTEGER,
    counted_cash  INTEGER,
    variance     INTEGER,
    expected_json TEXT,                       -- total attendu par mode de paiement
    counted_json TEXT,                        -- total compté par mode de paiement
    close_note   TEXT,
    closed_by    TEXT
);

CREATE TABLE cash_movements (
    id           TEXT PRIMARY KEY,
    session_id   TEXT NOT NULL REFERENCES cash_sessions(id),
    register_id  TEXT NOT NULL REFERENCES cash_registers(id),
    movement_type TEXT NOT NULL,              -- open | sale | refund | expense | revenue | customer_payment | supplier_payment | in | out | close
    amount       INTEGER NOT NULL,            -- signé, mineures
    method_id    TEXT,
    reason       TEXT,
    ref_type     TEXT,
    ref_id       TEXT,
    user_id      TEXT,
    created_at   TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Dépenses, revenus, pertes
-- ------------------------------------------------------------
CREATE TABLE expenses (
    id          TEXT PRIMARY KEY,
    expense_no  TEXT,
    category_id TEXT REFERENCES expense_categories(id),
    expense_date TEXT NOT NULL,
    amount      INTEGER NOT NULL,
    currency    TEXT NOT NULL DEFAULT 'MGA',
    method_id   TEXT REFERENCES payment_modes(id),
    description TEXT,
    receipt_path TEXT,                       -- justificatif importé localement
    entry_id    TEXT,
    user_id     TEXT,
    created_at  TEXT NOT NULL
);

CREATE TABLE revenues (
    id          TEXT PRIMARY KEY,
    revenue_no  TEXT,
    label       TEXT NOT NULL,
    revenue_date TEXT NOT NULL,
    amount      INTEGER NOT NULL,
    currency    TEXT NOT NULL DEFAULT 'MGA',
    method_id   TEXT REFERENCES payment_modes(id),
    description TEXT,
    receipt_path TEXT,
    entry_id    TEXT,
    user_id     TEXT,
    created_at  TEXT NOT NULL
);

CREATE TABLE losses (
    id          TEXT PRIMARY KEY,
    loss_no     TEXT,
    loss_type   TEXT NOT NULL DEFAULT 'damage', -- damage | expiry | theft | inventory | other
    product_id  TEXT REFERENCES products(id),
    variant_id  TEXT,
    warehouse_id TEXT REFERENCES warehouses(id),
    lot_id      TEXT REFERENCES stock_lots(id),
    quantity    INTEGER NOT NULL DEFAULT 0,   -- milli-unités
    unit_cost   INTEGER NOT NULL DEFAULT 0,
    total_cost  INTEGER NOT NULL DEFAULT 0,
    amount      INTEGER NOT NULL DEFAULT 0,   -- perte non-stock (ex : écart de caisse) 
    loss_date   TEXT NOT NULL,
    reason      TEXT,
    entry_id    TEXT,
    user_id     TEXT,
    created_at  TEXT NOT NULL
);

-- ------------------------------------------------------------
-- Factures et tickets
-- ------------------------------------------------------------
CREATE TABLE invoices (
    id          TEXT PRIMARY KEY,
    invoice_no  TEXT NOT NULL,
    sale_id     TEXT REFERENCES sales(id),
    customer_id TEXT,
    format      TEXT NOT NULL DEFAULT 'a4',   -- a4 | a5 | ticket58 | ticket80 | custom
    status      TEXT NOT NULL DEFAULT 'issued', -- issued | cancelled
    issued_at   TEXT NOT NULL,
    total       INTEGER NOT NULL DEFAULT 0,
    currency    TEXT,
    pdf_path    TEXT,
    snapshot    TEXT,                          -- JSON des données imprimées
    created_at  TEXT NOT NULL
);

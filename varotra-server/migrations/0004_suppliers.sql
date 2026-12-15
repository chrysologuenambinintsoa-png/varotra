-- Phase 6 — Portail fournisseur (doc §12.5, §13) : commandes d'achat multi-parties.
-- Le serveur est le tiers de confiance entre le magasin (client Windows) et le
-- portail fournisseur : la commande envoyée, les propositions, les documents et
-- la messagerie sont horodatés et journalisés. Les identifiants locaux (local_id,
-- po_no) restent informatifs — jamais authentifiants (§C).

-- ============ Commandes d'achat (miroir des commandes locales) ============
CREATE TABLE purchase_orders (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    supplier_id UUID NOT NULL REFERENCES supplier_accounts(id) ON DELETE RESTRICT,
    local_id TEXT NOT NULL,                       -- id local de la commande (UUID v4 client)
    po_no TEXT,                                   -- numéro local, informatif
    status TEXT NOT NULL DEFAULT 'sent'
        CHECK (status IN ('sent', 'seen', 'proposed', 'accepted', 'rejected', 'canceled', 'delivered')),
    expected_date TEXT,                           -- date souhaitée, libre
    currency TEXT NOT NULL DEFAULT 'MGA',
    total_amount BIGINT NOT NULL DEFAULT 0,       -- unités mineures, informatif
    lines JSONB NOT NULL DEFAULT '[]'::jsonb,     -- [{sku, name, qty, unit_price, unit}]
    notes TEXT,
    created_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, local_id)
);

CREATE INDEX idx_purchase_orders_supplier ON purchase_orders(supplier_id, status);
CREATE INDEX idx_purchase_orders_store ON purchase_orders(store_id, status);

-- ============ Historique des statuts (traçabilité complète du circuit) ============
CREATE TABLE purchase_order_status_history (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    actor_side TEXT NOT NULL CHECK (actor_side IN ('store', 'supplier', 'system')),
    actor_user UUID REFERENCES account_users(id) ON DELETE SET NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_po_history_order ON purchase_order_status_history(order_id, created_at);

-- ============ Propositions du fournisseur (contre-offre, lignes modifiées) ============
CREATE TABLE purchase_order_proposals (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    lines JSONB NOT NULL DEFAULT '[]'::jsonb,     -- lignes proposées en remplacement
    total_amount BIGINT NOT NULL DEFAULT 0,       -- mineures, informatif
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
    created_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ
);

CREATE INDEX idx_po_proposals_order ON purchase_order_proposals(order_id, status);

-- ============ Documents commerciaux (proforma, facture, bon de livraison) ============
-- Métadonnées toujours ; contenu base64 optionnel (≤ 2 Mo) pour éviter un
-- stockage objet externe en v1. Le SHA-256 permet la vérification (perm.
-- purchasing.document.verify côté magasin).
CREATE TABLE purchase_order_documents (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL,                       -- proforma | invoice | delivery_note | other
    file_name TEXT NOT NULL,
    content_type TEXT,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    content_base64 TEXT,
    uploaded_by_side TEXT NOT NULL CHECK (uploaded_by_side IN ('store', 'supplier')),
    uploaded_by UUID REFERENCES account_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_po_documents_order ON purchase_order_documents(order_id);

-- ============ Messagerie commerciale liée à la commande ============
CREATE TABLE purchase_order_messages (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    sender_side TEXT NOT NULL CHECK (sender_side IN ('store', 'supplier')),
    sender_user UUID REFERENCES account_users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at TIMESTAMPTZ
);

CREATE INDEX idx_po_messages_order ON purchase_order_messages(order_id, created_at);

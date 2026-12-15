-- Phase 5 — Multi-caisses et consolidation (doc §E, §15.2).
-- Le client Windows reste la source d'exécution locale (cash_registers /
-- cash_sessions / cash_movements SQLite) ; le serveur tient le registre
-- d'affectation (caisse ↔ appareil ↔ caissier) et la consolidation des ventes
-- synchronisées. Un UUID local identifie chaque caisse (jamais un authentifiant).

-- ============ Registre des caisses (miroir des caisses locales) ============
CREATE TABLE store_registers (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    local_id TEXT NOT NULL,                          -- cash_registers.id local (UUID v4)
    name TEXT NOT NULL,
    location TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, local_id)
);

CREATE INDEX idx_store_registers_store ON store_registers(store_id);

-- ============ Affectation caisse ↔ appareil ↔ caissier (§15.1) ============
-- Un seul binding actif par caisse : la révocation de l'ancien binding précède
-- le nouveau. L'appareil et le caissier sont vérifiés (actifs, même magasin).
CREATE TABLE register_bindings (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    register_id UUID NOT NULL REFERENCES store_registers(id) ON DELETE CASCADE,
    device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
    user_id UUID REFERENCES account_users(id) ON DELETE SET NULL,   -- caissier affecté
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    revoked_by UUID REFERENCES account_users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX idx_register_binding_active ON register_bindings(register_id) WHERE status = 'active';
CREATE INDEX idx_register_bindings_store ON register_bindings(store_id, status);

-- 0005 — Comptabilité centrale (Phase 9) : périodes clôturées protégées.
--
-- La consolidation s'appuie sur les événements append-only déjà répliqués
-- (sync_events) : le serveur n'agrège jamais des données qu'il n'a pas reçues.
-- La table ci-dessous GÈLE une période (mois calendaire) par magasin :
--   * snapshot JSONB = agrégats comptables au moment de la clôture
--     (ventes, remboursements, caisse, écarts) — base des rapprochements ;
--   * une période clôturée REJETTE tout nouvel événement financier daté
--     à l'intérieur (garde dans routes/sync.rs, apply_event) ;
--   * la réouverture est réservée au propriétaire (jamais au comptable),
--     interdite après rapprochement.

CREATE TABLE accounting_periods (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id       UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    period_month   TEXT NOT NULL,                 -- « YYYY-MM » (UTC)
    status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    snapshot       JSONB NOT NULL DEFAULT '{}'::jsonb,
    closed_by      UUID REFERENCES account_users(id) ON DELETE SET NULL,
    closed_at      TIMESTAMPTZ,
    reconciled_by  UUID REFERENCES account_users(id) ON DELETE SET NULL,
    reconciled_at  TIMESTAMPTZ,
    reconcile_note TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, period_month)
);

CREATE INDEX idx_periods_store ON accounting_periods(store_id, period_month DESC);

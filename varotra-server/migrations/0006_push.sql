-- 0006 — Notifications push (Phase 13) : boîte d'envoi serveur.
--
-- Les jetons push sont portés par la table `devices.push_token` (0001,
-- colonne déjà prévue). L'OUTBOX est le contrat de livraison : chaque
-- événement notifiable (conflit de synchronisation en attente, message
-- fournisseur non lu) y dépose UNE ligne par appareil actif pourvu d'un
-- jeton — expéditeur exclu. Un adapteur de livraison (log par défaut ;
-- branchement FCM HTTP v1 documenté dans src/push.rs) consomme la file.
-- L'état est conservé (pending/sent/failed) pour l'observabilité opérationnelle.

CREATE TABLE push_outbox (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id    UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    device_id   UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,               -- sync_conflict | supplier_message
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
    status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    attempts    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at     TIMESTAMPTZ
);

CREATE INDEX idx_outbox_pending  ON push_outbox(status, created_at) WHERE status = 'pending';
CREATE INDEX idx_outbox_store    ON push_outbox(store_id, created_at DESC);

-- 0008 — Séquenceur de réception des lots (correctif FIFO déterministe).
--
-- Bug : la consommation FIFO/FEFO triait les lots par (expires_at, received_at, id).
-- Deux réceptions enregistrées dans la même milliseconde partageaient le même
-- received_at, le départage retombait sur l'UUID aléatoire (id) → ordre de
-- consommation non déterministe → COGS faux (test_fifo_consumption_with_lots).
--
-- Correctif : receive_seq, monotone par (produit, entrepôt), attribué à
-- l'insertion ; le tri de consommation s'appuie dessus en priorité.
--
-- NB : la colonne est ajoutée par la garde d'idempotence du runner
-- (varotra-core/src/db.rs, convention 0007) — ce fichier ne fait que le backfill.

-- Backfill déterministe : rowid = ordre d'insertion historique — l'ordre FIFO
-- des données existantes est préservé, aucune donnée n'est modifiée.
UPDATE stock_lots SET receive_seq = rowid WHERE receive_seq IS NULL;

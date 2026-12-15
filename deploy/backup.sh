#!/usr/bin/env bash
# Sauvegarde PostgreSQL VAROTRA — pg_dump compressé + rotation 7 jours (Phase 12).
# Exécution : docker compose exec backup /backup/run-backup.sh
# Cible : db:5432/varotra (réseau interne compose). Sortie : /backups/AAAA-MM-JJ_HHMM.sql.gz
set -euo pipefail

STAMP="$(date +%Y-%m-%d_%H%M)"
OUT="/backups/${STAMP}.sql.gz"

pg_dump -h db -p 5432 -U varotra -d varotra --format=plain | gzip -9 > "${OUT}"

# Vérification : le fichier existe, est non vide et contient les tables clés.
if [ ! -s "${OUT}" ]; then
  echo "ERREUR : sauvegarde vide (${OUT})" >&2
  exit 1
fi
for table in sync_events account_users stores; do
  if ! gzip -t "${OUT}" || ! zgrep -q "CREATE TABLE ${table}" "${OUT}"; then
    echo "ERREUR : sauvegarde incomplète — table ${table} absente" >&2
    rm -f "${OUT}"
    exit 1
  fi
done

# Rotation : garder les 7 sauvegardes les plus récentes.
ls -1t /backups/*.sql.gz 2>/dev/null | tail -n +8 | xargs -r rm -f

echo "Sauvegarde OK : ${OUT} ($(du -h "${OUT}" | cut -f1)) — $(ls -1 /backups/*.sql.gz | wc -l) fichier(s) conservé(s)"

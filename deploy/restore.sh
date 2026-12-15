#!/usr/bin/env bash
# Restauration VAROTRA — recharge une sauvegarde pg_dump dans la base.
# Exécution : docker compose exec -T backup /backup/restore.sh /backups/<fichier>.sql.gz
# ATTENTION : écrase le contenu actuel de la base varotra (arrêter le serveur d'abord :
#   docker compose stop server)
set -euo pipefail

FILE="${1:?usage : restore.sh /backups/<fichier>.sql.gz}"
[ -f "${FILE}" ] || { echo "fichier introuvable : ${FILE}" >&2; exit 1; }

echo "— restauration de ${FILE} dans varotra@db —"
gunzip -c "${FILE}" | psql -h db -p 5432 -U varotra -d varotra -q -v ON_ERROR_STOP=1

echo "— vérification : comptages des tables clés —"
psql -h db -U varotra -d varotra -tA -c \
  "SELECT 'stores='||count(*) FROM stores UNION ALL SELECT 'sync_events='||count(*) FROM sync_events UNION ALL SELECT 'account_users='||count(*) FROM account_users;"

echo "Restauration terminée. Relancer : docker compose start server"

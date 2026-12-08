#!/usr/bin/env bash
# Lot R : restauration d'une sauvegarde de backup-db.sh dans une base VIDE.
# Usage : DATABASE_URL=<base cible vide> bash scripts/restore-db.sh <fichier.dump>
#
# - DATABASE_URL est toujours explicite (jamais lu dans .env : ce serait la base en service).
# - Refuse une base qui contient déjà des tables : la restauration n'écrase jamais une base en
#   service (le grand-livre et le journal d'audit refusent d'ailleurs UPDATE/DELETE/TRUNCATE).
# - Restaure en une seule transaction : un échec ne laisse pas une base à moitié remplie.
# - Vérifie ensuite que les migrations de la sauvegarde correspondent au code
#   (`prisma migrate status`) : un code plus récent se met à niveau par `npm run prisma:deploy`.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL est requis (base cible, vide)}"
FILE="${1:?Fichier de sauvegarde attendu}"
[ -f "$FILE" ] || { echo "Fichier introuvable : $FILE" >&2; exit 1; }
# Lot AA : chemin absolu avant le `cd` (un chemin relatif ne se trouvait plus ensuite).
FILE="$(cd "$(dirname "$FILE")" && pwd)/$(basename "$FILE")"
URL="${DATABASE_URL%%\?*}"
cd "$(dirname "$0")/.."

TABLES="$(psql "$URL" -tAc "select count(*) from information_schema.tables where table_schema = 'public'")"
if [ "$TABLES" != "0" ]; then
  echo "Refus : la base cible contient déjà $TABLES table(s). Restaurer dans une base vide." >&2
  exit 1
fi

pg_restore --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$URL" "$FILE"
echo "Restauration terminée. État des migrations :"
# Lot AA : un code plus récent que la sauvegarde fait sortir `migrate status` en erreur ; la
# restauration est pourtant faite : le dire au lieu de finir en échec.
if ! npx prisma migrate status; then
  echo "Migrations à appliquer sur la base restaurée : npm run prisma:deploy (avec ce DATABASE_URL)." >&2
fi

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
# Lot AE (E8) : paramètres de Prisma retirés, sslmode/host= gardés, mot de passe dans PGPASSWORD.
# shellcheck source=pg-url.sh
. "$(dirname "$0")/pg-url.sh"
pg_url_for_libpq "$DATABASE_URL" >/dev/null # exporte PGPASSWORD (le sous-shell de $(…) ne le ferait pas)
URL="$(pg_url_for_libpq "$DATABASE_URL")"
cd "$(dirname "$0")/.."

# Lot AA : pg_restore plus récent que le serveur écrit des réglages inconnus de celui-ci (ex.
# pg_restore 18 → `SET transaction_timeout` refusé par PostgreSQL 16) : la restauration échouait
# à mi-chemin. Utiliser les outils de la version du serveur (PG_BIN=/usr/lib/postgresql/<n>/bin).
PG_BIN="${PG_BIN:-}"
PSQL="${PG_BIN:+$PG_BIN/}psql"
PG_RESTORE="${PG_BIN:+$PG_BIN/}pg_restore"
SERVER_MAJOR="$("$PSQL" "$URL" -tAc "select current_setting('server_version_num')::int / 10000")"
CLIENT_MAJOR="$("$PG_RESTORE" --version | sed -E 's/.* ([0-9]+)(\.[0-9]+)?.*/\1/')"
if [ "$CLIENT_MAJOR" -gt "$SERVER_MAJOR" ]; then
  echo "Refus : pg_restore $CLIENT_MAJOR est plus récent que le serveur PostgreSQL $SERVER_MAJOR." >&2
  echo "Utiliser les outils de la version $SERVER_MAJOR : PG_BIN=/usr/lib/postgresql/$SERVER_MAJOR/bin" >&2
  exit 1
fi

TABLES="$("$PSQL" "$URL" -tAc "select count(*) from information_schema.tables where table_schema = 'public'")"
if [ "$TABLES" != "0" ]; then
  echo "Refus : la base cible contient déjà $TABLES table(s). Restaurer dans une base vide." >&2
  exit 1
fi

"$PG_RESTORE" --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$URL" "$FILE"
echo "Restauration terminée. État des migrations :"
# Lot AA : un code plus récent que la sauvegarde fait sortir `migrate status` en erreur ; la
# restauration est pourtant faite : le dire au lieu de finir en échec.
if ! npx prisma migrate status; then
  echo "Migrations à appliquer sur la base restaurée : npm run prisma:deploy (avec ce DATABASE_URL)." >&2
fi

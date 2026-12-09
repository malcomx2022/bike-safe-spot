#!/usr/bin/env bash
# Lot R : sauvegarde de la base (format personnalisé de pg_dump, compressé, restaurable par
# restore-db.sh). Usage : [DATABASE_URL=…] bash scripts/backup-db.sh [dossier]   (défaut : ./backups)
#
# - Lot AA : sans DATABASE_URL, la valeur est lue (sans exécuter le fichier) dans ENV_FILE, par
#   défaut le `.env` du serveur (lien vers shared/server.env en production) : le cron n'a plus à
#   « sourcer » ce fichier, dont un mot de passe avec `$` ou `&` cassait la commande. Lancé de
#   n'importe quel dossier ; un dossier relatif se lit depuis le dossier courant. PG_BIN choisit
#   les outils PostgreSQL (ceux de la version du serveur, comme pour restore-db.sh).
#
# - Le fichier porte la date et l'heure UTC ; il est créé en 0600 (il contient des données
#   personnelles et comptables). Écrit d'abord sous un nom temporaire : jamais de sauvegarde
#   tronquée sous le nom final.
# - BACKUP_KEEP_DAYS (défaut 14) : les sauvegardes plus anciennes du dossier sont supprimées.
#   Une copie hors du serveur reste à faire (DEPLOIEMENT.md § 2.11).
# - Les preuves privées (EVIDENCE_DIR) et les photos (UPLOAD_DIR) ne sont pas dans la base :
#   elles se sauvegardent à part.
set -euo pipefail

SERVER_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${DATABASE_URL:-}" ]; then
  ENV_FILE="${ENV_FILE:-$SERVER_DIR/.env}"
  [ -f "$ENV_FILE" ] || { echo "DATABASE_URL est requis (ou un fichier $ENV_FILE qui le définit)" >&2; exit 1; }
  # shellcheck source=env-file.sh
  . "$SERVER_DIR/scripts/env-file.sh"
  DATABASE_URL="$(env_file_value "$ENV_FILE" DATABASE_URL)"
fi
: "${DATABASE_URL:?DATABASE_URL est requis}"
DIR="${1:-backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
# Lot AE (E8) : paramètres de Prisma retirés, sslmode/host= gardés, mot de passe dans PGPASSWORD.
# shellcheck source=pg-url.sh
. "$(dirname "$0")/pg-url.sh"
pg_url_for_libpq "$DATABASE_URL" >/dev/null # exporte PGPASSWORD (le sous-shell de $(…) ne le ferait pas)
URL="$(pg_url_for_libpq "$DATABASE_URL")"

umask 077
mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$DIR/bikeconciergerie-$STAMP.dump"
TMP="$FILE.partial"
trap 'rm -f "$TMP"' EXIT

"${PG_BIN:+$PG_BIN/}pg_dump" --format=custom --no-owner --no-privileges --file="$TMP" "$URL"
# Vérifie que l'archive se relit (table des matières) avant de la garder.
"${PG_BIN:+$PG_BIN/}pg_restore" --list "$TMP" >/dev/null
mv "$TMP" "$FILE"
trap - EXIT

find "$DIR" -maxdepth 1 -name 'bikeconciergerie-*.dump' -type f -mtime +"$KEEP" -delete
echo "Sauvegarde écrite : $FILE ($(du -h "$FILE" | cut -f1))"

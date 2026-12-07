#!/usr/bin/env bash
# Lot R : sauvegarde de la base (format personnalisé de pg_dump, compressé, restaurable par
# restore-db.sh). Usage : DATABASE_URL=… bash scripts/backup-db.sh [dossier]   (défaut : ./backups)
#
# - Le fichier porte la date et l'heure UTC ; il est créé en 0600 (il contient des données
#   personnelles et comptables). Écrit d'abord sous un nom temporaire : jamais de sauvegarde
#   tronquée sous le nom final.
# - BACKUP_KEEP_DAYS (défaut 14) : les sauvegardes plus anciennes du dossier sont supprimées.
#   Une copie hors du serveur reste à faire (DEPLOIEMENT.md § 2.11).
# - Les preuves privées (EVIDENCE_DIR) et les photos (UPLOAD_DIR) ne sont pas dans la base :
#   elles se sauvegardent à part.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL est requis}"
DIR="${1:-backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
# pg_dump ne connaît pas le paramètre ?schema= de Prisma.
URL="${DATABASE_URL%%\?*}"

umask 077
mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$DIR/bikeconciergerie-$STAMP.dump"
TMP="$FILE.partial"
trap 'rm -f "$TMP"' EXIT

pg_dump --format=custom --no-owner --no-privileges --file="$TMP" "$URL"
# Vérifie que l'archive se relit (table des matières) avant de la garder.
pg_restore --list "$TMP" >/dev/null
mv "$TMP" "$FILE"
trap - EXIT

find "$DIR" -maxdepth 1 -name 'bikeconciergerie-*.dump' -type f -mtime +"$KEEP" -delete
echo "Sauvegarde écrite : $FILE ($(du -h "$FILE" | cut -f1))"

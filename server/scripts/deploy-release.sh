#!/usr/bin/env bash
# Lot V : mise à jour figée et réversible (DEPLOIEMENT.md § 2.10).
#
#   bash deploy-release.sh <tag>          déploie la version <tag> (jamais une branche)
#   bash deploy-release.sh --rollback     revient à la version précédente
#   bash deploy-release.sh --rollback <tag>  revient à une version encore présente
#
# Disposition sous APP_ROOT (défaut /opt/bikeconciergerie) :
#   releases/<tag>/    une copie du dépôt par version, construite à part
#   current -> releases/<tag>   lien servi par Nginx (current/dist) et lancé par PM2/systemd
#   shared/server.env  configuration de l'API (lien server/.env de chaque version)
#   shared/web.env     configuration du build front (lien .env de chaque version)
#   backups/           sauvegardes prises avant chaque migration
# UPLOAD_DIR et EVIDENCE_DIR doivent être des chemins absolus hors de releases/ (sinon les
# photos resteraient dans l'ancienne version) : le script refuse de continuer sinon.
#
# Le build se fait dans le nouveau dossier, sans toucher à la version servie. Les fichiers
# `dist/assets` de la version précédente y sont recopiés : un onglet ouvert avant la bascule
# charge encore ses morceaux d'application au lieu d'une page blanche. La bascule est un
# renommage atomique du lien `current`, puis un redémarrage de l'API (arrêt propre, 10 s).
#
# Lot AE (E7) : un seul déploiement à la fois (verrou `flock` sur APP_ROOT/.deploy.lock) ; si
# l'API ne répond pas (/api/ready) après la bascule, retour automatique à la version précédente
# (le code, pas la base) ; un seed qui échoue après les migrations le dit (la base a changé).
#
# Variables : APP_ROOT, REPO_URL (défaut : origin de la version courante), RESTART_CMD (défaut
# `pm2 reload bikeconciergerie-api`), KEEP_RELEASES (défaut 5), SKIP_BACKUP=1 (déconseillé).
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/bikeconciergerie}"
RESTART_CMD="${RESTART_CMD:-pm2 reload bikeconciergerie-api}"
KEEP="${KEEP_RELEASES:-5}"
RELEASES="$APP_ROOT/releases"
SHARED="$APP_ROOT/shared"
CURRENT="$APP_ROOT/current"

die() { echo "ÉCHEC : $*" >&2; exit 1; }

# Lot AE (E7) : deux déploiements simultanés construisaient, migraient et basculaient en même
# temps (lien `current` et .previous-release de l'un écrasés par l'autre). Le second s'arrête.
mkdir -p "$APP_ROOT"
exec 9>"$APP_ROOT/.deploy.lock"
flock -n 9 || die "un autre déploiement est en cours ($APP_ROOT/.deploy.lock)"

# shellcheck source=env-file.sh
. "$(cd "$(dirname "$0")" && pwd)/env-file.sh"
env_value() { # lit une variable de shared/server.env sans exécuter le fichier (Lot AJ : export, guillemets)
  env_file_value "$SHARED/server.env" "$1"
}

check_shared() {
  [ -f "$SHARED/server.env" ] || die "$SHARED/server.env manquant"
  [ -f "$SHARED/web.env" ] || die "$SHARED/web.env manquant"
  if [ "$(env_value STORAGE_DRIVER)" != "s3" ]; then
    for var in UPLOAD_DIR EVIDENCE_DIR; do
      dir="$(env_value "$var")"
      case "$dir" in
        /*) case "$dir" in "$RELEASES"/*|"$CURRENT"/*) die "$var est dans une version : $dir" ;; esac ;;
        *) die "$var doit être un chemin absolu hors de $RELEASES (actuel : '${dir:-défaut}')" ;;
      esac
    done
  fi
}

activate() { # bascule atomique du lien current, puis redémarrage ; 0 si /api/ready répond
  ln -sfn "$1" "$APP_ROOT/current.next"
  mv -Tf "$APP_ROOT/current.next" "$CURRENT"
  echo "→ current -> $1"
  $RESTART_CMD || return 1
  port="$(env_value PORT)"
  for _ in $(seq 1 "${READY_TIMEOUT_S:-30}"); do
    if curl -sf "http://127.0.0.1:${port:-4000}/api/ready" >/dev/null; then
      echo "OK : l'API répond (/api/ready)."
      return 0
    fi
    sleep 1
  done
  return 1
}

switch_to() { # $1 = version à servir, $2 = version à rétablir si elle ne répond pas
  activate "$1" && return 0
  if [ -n "${2:-}" ] && [ -d "$2" ]; then
    echo "L'API ne répond pas : retour automatique à $(basename "$2") (la base reste migrée)." >&2
    activate "$2" && die "$(basename "$1") ne démarre pas ; $(basename "$2") est de nouveau en service."
    die "ni $(basename "$1") ni $(basename "$2") ne répondent : intervention manuelle requise"
  fi
  die "l'API ne répond pas après la bascule. Retour arrière : bash $0 --rollback <tag>"
}

if [ "${1:-}" = "--rollback" ]; then
  if [ -n "${2:-}" ]; then
    target="$RELEASES/$2"
  else
    [ -f "$CURRENT/.previous-release" ] || die "aucune version précédente connue"
    target="$(cat "$CURRENT/.previous-release")"
  fi
  [ -d "$target" ] || die "version introuvable : $target"
  echo "Retour à $(basename "$target"). Le code revient en arrière, PAS la base : une migration"
  echo "appliquée reste en place (elles sont additives, sauf mention contraire dans § 2.10)."
  switch_to "$target"
  exit 0
fi

TAG="${1:-}"
[ -n "$TAG" ] || die "usage : bash $0 <tag> | --rollback [<tag>]"
[[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]] || die "nom de version invalide : $TAG"
DIR="$RELEASES/$TAG"
[ ! -e "$DIR" ] || die "$DIR existe déjà (une version ne se reconstruit pas ; supprimez-la d'abord)"
check_shared

REPO_URL="${REPO_URL:-$(git -C "$CURRENT" remote get-url origin 2>/dev/null || true)}"
[ -n "$REPO_URL" ] || die "REPO_URL inconnu (aucune version courante) : exportez REPO_URL"
# Un tag, jamais une branche : la version déployée est figée et se retrouve à l'identique.
git ls-remote --exit-code --tags "$REPO_URL" "refs/tags/$TAG" >/dev/null || die "tag introuvable : $TAG"

mkdir -p "$RELEASES" "$APP_ROOT/backups"
trap 'echo "Échec avant la bascule : la version servie est inchangée ($DIR est à supprimer)." >&2' ERR
git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$TAG" "$REPO_URL" "$DIR"
ln -s "$SHARED/server.env" "$DIR/server/.env"
ln -s "$SHARED/web.env" "$DIR/.env"

echo "1) API : dépendances et build"
(cd "$DIR/server" && npm ci && npx prisma generate && npm run build)
echo "2) Front : dépendances et build"
(cd "$DIR" && npm ci && npm run build)
if [ -d "$CURRENT/dist/assets" ]; then
  # Onglets ouverts : les morceaux de la version précédente restent servis (sans écraser).
  cp -R --update=none "$CURRENT/dist/assets/." "$DIR/dist/assets/" 2>/dev/null ||
    cp -Rn "$CURRENT/dist/assets/." "$DIR/dist/assets/"
fi

echo "3) Sauvegarde puis migrations"
if [ "${SKIP_BACKUP:-}" != "1" ]; then
  DATABASE_URL="$(env_value DATABASE_URL)" bash "$DIR/server/scripts/backup-db.sh" "$APP_ROOT/backups"
fi
(cd "$DIR/server" && npx prisma migrate deploy)
# Lot AE (E7) : passé ce point, la base est migrée — « version servie inchangée » ne dit plus tout.
trap 'echo "Échec du seed APRÈS les migrations : la version servie est inchangée mais la base est migrée (migrations additives : l’ancienne version la lit). Corrigez puis relancez le seed : cd $DIR/server && npm run seed" >&2' ERR
(cd "$DIR/server" && npm run seed)

[ -L "$CURRENT" ] && readlink -f "$CURRENT" > "$DIR/.previous-release"
trap - ERR
echo "4) Bascule"
switch_to "$DIR" "$(cat "$DIR/.previous-release" 2>/dev/null || true)"

# Ménage : on garde les KEEP dernières versions, jamais la courante ni la précédente.
keep_prev="$(cat "$DIR/.previous-release" 2>/dev/null || true)"
ls -1dt "$RELEASES"/*/ 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  old="${old%/}"
  [ "$old" = "$DIR" ] || [ "$old" = "$keep_prev" ] || rm -rf "$old"
done
echo "Version $TAG en service. Retour arrière : bash $0 --rollback"

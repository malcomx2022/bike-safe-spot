# Lot AE (E8) : à « sourcer » par backup-db.sh et restore-db.sh (pas un script autonome).
#
# pg_url_for_libpq <DATABASE_URL> : écrit sur la sortie l'URL à donner à pg_dump / psql /
# pg_restore et exporte PGPASSWORD.
# - Seuls les paramètres propres à Prisma sont retirés (`schema`, `connection_limit`,
#   `pool_timeout`…), que libpq refuse. Les autres restent : `sslmode`, `sslrootcert`, `host=`
#   (socket Unix), `connect_timeout`… — les couper faisait parler pg_dump en clair, ou à un autre
#   serveur que celui de l'API.
# - Le mot de passe sort de l'URL pour aller dans PGPASSWORD : dans l'URL, il se lisait dans la
#   liste des processus (`ps`) par tout compte de la machine pendant la sauvegarde.
pg_url_for_libpq() {
  local url="$1" base query="" kept="" param name rest creds hostpart user pass
  base="${url%%\?*}"
  [ "$base" != "$url" ] && query="${url#*\?}"
  if [ -n "$query" ]; then
    local IFS='&'
    for param in $query; do
      name="${param%%=*}"
      case "$name" in
        schema|connection_limit|pool_timeout|socket_timeout|pgbouncer|statement_cache_size|sslaccept|sslidentity) ;;
        '') ;;
        *) kept="${kept:+$kept&}$param" ;;
      esac
    done
  fi
  # postgresql://user:motdepasse@hôte/base → postgresql://user@hôte/base + PGPASSWORD
  if [[ "$base" =~ ^(postgres(ql)?://)([^@/]*)@(.*)$ ]]; then
    creds="${BASH_REMATCH[3]}"
    rest="${BASH_REMATCH[4]}"
    if [[ "$creds" == *:* ]]; then
      user="${creds%%:*}"
      pass="${creds#*:}"
      # L'URL est encodée (%40 pour @…) ; PGPASSWORD attend le mot de passe tel quel.
      export PGPASSWORD="$(printf '%b' "${pass//%/\\x}")"
      base="${BASH_REMATCH[1]}${user}@${rest}"
    fi
  fi
  hostpart="$base"
  printf '%s\n' "${hostpart}${kept:+?$kept}"
}

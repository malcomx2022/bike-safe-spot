#!/usr/bin/env bash
# Lot P : démarrage du serveur COMPILÉ (dist/), tel qu'en production. Les tests tournent sur
# les sources (tsx) : un import manquant au build, un fichier non copié ou un garde-fou de
# démarrage cassé ne se voyait qu'au déploiement.
#
# Vérifie : 1) sans NODE_ENV, ou avec development sans opt-in (lot R), le serveur compilé
#              refuse de démarrer (resolveNodeEnv) ;
#           2) avec NODE_ENV=production et une configuration complète, il démarre et répond
#              sur /api/health puis /api/ready (base joignable — lot AE) ; 3) il s'arrête
#              proprement sur SIGTERM. 1c) TRUST_PROXY=true est refusé en production (lot AE).
# Prérequis : `npm run build` fait, DATABASE_URL pointant sur une base migrée.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${SMOKE_PORT:-4100}"
LOG="$(mktemp)"
secret() { node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"; }
# Configuration de production complète (secrets forts, URLs https, opt-in des paiements et emails
# simulés) : chaque refus vérifié ensuite ne doit venir que de la variable changée.
PROD_VARS=(NODE_ENV=production PORT="$PORT"
  JWT_ACCESS_SECRET="$(secret)" JWT_REFRESH_SECRET="$(secret)" ACCESS_SECRET="$(secret)"
  CORS_ORIGIN="https://app.example.com" APP_URL="https://app.example.com"
  ALLOW_MOCK_PAYMENTS=true ALLOW_MOCK_EMAILS=true ADMIN_SIGNUP_CODE="$(secret)")
prod_env() { env "${PROD_VARS[@]}" "$@"; }

echo "1) Sans NODE_ENV : refus attendu"
if env -u NODE_ENV PORT="$PORT" timeout 20 node dist/src/index.js >"$LOG" 2>&1; then
  echo "ÉCHEC : le serveur compilé a démarré sans NODE_ENV"; cat "$LOG"; exit 1
fi
grep -q "NODE_ENV is required" "$LOG" || { echo "ÉCHEC : refus sans le message attendu"; cat "$LOG"; exit 1; }

echo "1b) NODE_ENV=development (un .env recopié de .env.example) : refus attendu (lot R)"
if env -u ALLOW_NON_PRODUCTION NODE_ENV=development PORT="$PORT" timeout 20 node dist/src/index.js >"$LOG" 2>&1; then
  echo "ÉCHEC : le serveur compilé a démarré en development"; cat "$LOG"; exit 1
fi
grep -q "runs in production only" "$LOG" || { echo "ÉCHEC : refus sans le message attendu"; cat "$LOG"; exit 1; }

echo "1c) TRUST_PROXY=true en production : refus attendu (lot AE)"
if prod_env TRUST_PROXY=true timeout 20 node dist/src/index.js >"$LOG" 2>&1; then
  echo "ÉCHEC : le serveur compilé a démarré avec TRUST_PROXY=true"; cat "$LOG"; exit 1
fi
grep -q "TRUST_PROXY=true is refused" "$LOG" || { echo "ÉCHEC : refus sans le message attendu"; cat "$LOG"; exit 1; }

echo "2) NODE_ENV=production : démarrage et /api/health"
prod_env node dist/src/index.js >"$LOG" 2>&1 &
PID=$!
ok=""
for _ in $(seq 1 30); do
  if curl -sf "http://localhost:$PORT/api/health" >/dev/null; then ok=1; break; fi
  kill -0 "$PID" 2>/dev/null || break
  sleep 1
done
if [ -z "$ok" ]; then
  echo "ÉCHEC : /api/health ne répond pas"; cat "$LOG"; kill "$PID" 2>/dev/null || true; exit 1
fi

# Lot AE (E9) : /api/health ne touche pas la base ; /api/ready, oui (celle que lit le déploiement).
if ! curl -sf "http://localhost:$PORT/api/ready" >/dev/null; then
  echo "ÉCHEC : /api/ready ne répond pas (base injoignable ?)"; cat "$LOG"; kill "$PID" 2>/dev/null || true; exit 1
fi

echo "3) Arrêt sur SIGTERM"
kill -TERM "$PID"
for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then
  echo "ÉCHEC : le serveur ne s'arrête pas sur SIGTERM"; kill -9 "$PID"; cat "$LOG"; exit 1
fi
echo "OK : le serveur compilé démarre en production et s'arrête proprement."

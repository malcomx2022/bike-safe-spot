# Guide de déploiement — BikeConciergerie

Ce guide décrit deux scénarios :

1. **Développement local sous Windows** (poste de dev).
2. **Production sur un VPS Linux** (Ubuntu/Debian) derrière Nginx + HTTPS.

L'application se compose de **deux parties** dans ce dépôt :

- **Frontend** (racine `/`) : React + Vite + TypeScript. Build statique servi tel quel.
- **Backend** (`server/`) : API Express + Prisma + PostgreSQL, auth JWT maison.

> Références de variables d'environnement : `./.env.example` (frontend) et
> `./server/.env.example` (backend, abondamment commenté). Ce guide ne remplace pas ces
> fichiers — il explique **comment** les renseigner selon l'environnement.

---

## 0. Prérequis communs

| Outil | Version | Rôle |
|-------|---------|------|
| **Node.js** | **24** (`.nvmrc`, `engines`, aligné sur la CI) | Frontend + backend |
| **npm** | fourni avec Node | Gestion des paquets (ne pas utiliser bun/yarn) |
| **PostgreSQL** | **16** | Base de données |
| **Git** | récent | Récupération du code |
| Docker (optionnel) | récent | Lancer PostgreSQL en conteneur |

> **npm uniquement.** Le dépôt a historiquement contenu deux lockfiles ; utiliser `npm`
> (`package-lock.json`). `sharp` (traitement d'images) télécharge des binaires précompilés —
> aucune compilation native n'est nécessaire sous Windows comme sous Linux x64.

---

## 1. Développement local sous Windows

Objectif : lancer l'API sur `http://localhost:4000` et le frontend sur
`http://localhost:8080`.

Toutes les commandes ci-dessous sont données pour **PowerShell**.

### 1.1 Installer les outils

1. **Node 24** — le plus simple : [nvm-windows](https://github.com/coreybutler/nvm-windows).
   ```powershell
   nvm install 24
   nvm use 24
   node -v   # doit afficher v24.x
   ```
   (Ou l'installateur MSI depuis nodejs.org — choisir la ligne 24 LTS.)

   > La CI construit et teste sur Node 24 : une version locale plus ancienne peut
   > laisser passer du code qui échoue en intégration (et inversement).

2. **Git** — installateur depuis git-scm.com.

3. **PostgreSQL 16** — deux options :
   - **Option A (recommandée) : Docker Desktop.** Installer Docker Desktop for Windows
     (backend WSL2). La base tourne alors en conteneur, isolée et jetable.
   - **Option B : PostgreSQL natif.** Installateur EDB depuis postgresql.org (crée un service
     Windows). Retenir le mot de passe du superutilisateur `postgres`.

### 1.2 Récupérer le code

```powershell
git clone https://github.com/malcomx2022/bike-safe-spot.git
cd bike-safe-spot
```

### 1.3 Base de données

**Option A — Docker (depuis `server/`) :**
```powershell
cd server
docker compose up -d      # PostgreSQL 16 sur le port 5432 (user/pwd/db = postgres/postgres/bikeconciergerie)
docker compose ps         # vérifier que le conteneur est "healthy"/up
```
Le `docker-compose.yml` fourni crée un volume persistant `bike_pg_data`.

> **Port 5432 déjà pris ?** (installation PostgreSQL native, autre projet) — définir `DB_PORT`
> dans `server/.env` (lu automatiquement par `docker compose`) avant `docker compose up -d`,
> puis reporter le même port dans `DATABASE_URL` :
> ```dotenv
> DB_PORT=5435
> DATABASE_URL="postgresql://postgres:postgres@localhost:5435/bikeconciergerie?schema=public"
> ```

**Option B — PostgreSQL natif :** créer la base et l'utilisateur (via *pgAdmin* ou *psql*) :
```sql
CREATE DATABASE bikeconciergerie;
-- L'utilisateur "postgres" existe déjà ; adapter la chaîne DATABASE_URL à votre mot de passe.
```

### 1.4 Configurer et lancer le backend

```powershell
cd server            # si ce n'est pas déjà le cas
npm install
Copy-Item .env.example .env
```

Éditer `server\.env` (Bloc-notes/VS Code). Pour du dev local, l'essentiel :

```ini
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/bikeconciergerie?schema=public"
JWT_ACCESS_SECRET="<32+ caractères aléatoires>"
JWT_REFRESH_SECRET="<32+ caractères aléatoires, DIFFÉRENT du précédent>"
PORT=4000
CORS_ORIGIN="http://localhost:8080"
ADMIN_SIGNUP_CODE="un-code-secret-pour-creer-un-admin"
# Le reste (Stripe, Resend, Web Push, S3, Redis, OTEL…) peut rester vide :
# l'app tourne en "mode mock" (paiements simulés, emails journalisés, etc.).
```

Générer des secrets robustes sous Windows (sans OpenSSL) :
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
(Exécuter deux fois, coller dans `JWT_ACCESS_SECRET` puis `JWT_REFRESH_SECRET`.)

Préparer Prisma, semer et démarrer :
```powershell
npm run prisma:generate     # génère le client Prisma
npm run prisma:migrate      # applique les migrations versionnées (prisma migrate dev)
npm run seed                # crée le compte admin + le taux de commission
npm run dev                 # API sur http://localhost:4000
```

Vérifier : ouvrir `http://localhost:4000/api/health` → `{ "status": "ok", ... }`.

> Compte admin par défaut du seed, **hors production seulement** : `admin@bikeconciergerie.com` /
> `ChangeMe123!` (personnalisable via `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`). En production,
> aucun défaut : voir § 2.5.

### 1.5 Configurer et lancer le frontend

Dans un **second** terminal, à la **racine** du dépôt :

```powershell
npm install
Copy-Item .env.example .env
```

Éditer `.env` (racine) :
```ini
VITE_API_URL="http://localhost:4000/api"
VITE_MAPBOX_TOKEN=""   # optionnel : un token pk.… active la carte + l'autocomplétion d'adresse
```

Lancer :
```powershell
npm run dev            # http://localhost:8080
```

Ouvrir `http://localhost:8080`, se connecter avec le compte admin seedé.

### 1.6 Tâches de dev utiles

```powershell
# Frontend (racine)
npx tsc --noEmit       # typecheck
npm run lint           # eslint
npm test               # tests unitaires (Vitest)

# Backend (server/)
npx tsc --noEmit
npm test               # tests d'intégration (nécessite PostgreSQL up)
npm run prisma:studio  # explorateur de base (http://localhost:5555)
```

### 1.7 Pièges Windows fréquents

- **Ports déjà pris** (4000/8080/5432) : fermer l'appli qui les occupe, ou changer `PORT` /
  `server.port` / `DB_PORT` (voir § 1.3). Repérer un port : `netstat -ano | findstr :4000`.
- **PowerShell bloque les scripts** : si `npm`/`npx` refuse de s'exécuter, autoriser les
  scripts signés : `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **Après modification de `schema.prisma`** : relancer `npm run prisma:migrate` (crée une
  migration + régénère le client). Ne pas utiliser `db push` (le schéma est versionné).
- **Docker Desktop non démarré** : `docker compose up -d` échoue tant que Docker Desktop
  n'est pas lancé.
- **CRLF/LF** : Git peut convertir les fins de ligne ; cela n'affecte pas l'exécution.

---

## 2. Production sur un VPS Linux (Ubuntu/Debian)

Architecture cible :

```
                        ┌──────────────────────── VPS ────────────────────────┐
   Internet  ──HTTPS──▶ │  Nginx (443, TLS Let's Encrypt)                      │
                        │    ├─ /            → fichiers statiques (dist/)      │
                        │    ├─ /api         → proxy vers Node (127.0.0.1:4000)│
                        │    └─ /uploads     → proxy vers Node (driver local)  │
                        │                                                      │
                        │  Node API (PM2/systemd, 127.0.0.1:4000)              │
                        │  PostgreSQL 16 (127.0.0.1:5432)                      │
                        │  Redis (optionnel, 127.0.0.1:6379)                   │
                        └──────────────────────────────────────────────────────┘
```

On suppose un domaine `exemple.com` pointant (A/AAAA) vers l'IP du VPS.

### 2.1 Préparer le serveur

```bash
# En root ou via sudo
adduser deploy && usermod -aG sudo deploy      # utilisateur non-root pour l'app
apt update && apt upgrade -y

# Pare-feu : n'ouvrir que SSH + HTTP/HTTPS
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw enable
```

> **Ne jamais exposer PostgreSQL (5432) ni Redis (6379) sur Internet.** Ils écoutent en
> local (`127.0.0.1`) et ne sont pas ouverts dans le pare-feu.

### 2.2 Installer les dépendances

```bash
# Node 24 (dépôt NodeSource)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs

# PostgreSQL 16, Nginx, Certbot, Git
sudo apt install -y postgresql postgresql-contrib nginx certbot python3-certbot-nginx git

# Gestionnaire de process
sudo npm install -g pm2

# (Optionnel) Redis, requis seulement pour un déploiement MULTI-instances
sudo apt install -y redis-server
```

### 2.3 Base de données

```bash
sudo -u postgres psql <<'SQL'
CREATE DATABASE bikeconciergerie;
CREATE USER bikeapp WITH ENCRYPTED PASSWORD 'un-mot-de-passe-fort';
GRANT ALL PRIVILEGES ON DATABASE bikeconciergerie TO bikeapp;
SQL
```

> Sous PostgreSQL 16, accorder aussi les droits sur le schéma `public` si besoin :
> `sudo -u postgres psql -d bikeconciergerie -c "GRANT ALL ON SCHEMA public TO bikeapp;"`

### 2.4 Récupérer le code

Lot V : chaque version est un **tag** construit dans son propre dossier ; le lien `current`
désigne celle qui est servie (Nginx, PM2/systemd). Une mise à jour se construit à côté, sans
toucher à la version en service, et se défait en remettant le lien (§ 2.10).

```
/opt/bikeconciergerie/
  releases/v1.4.0/        une copie du dépôt par version (tag)
  current -> releases/v1.4.0
  shared/server.env       configuration de l'API  (lien releases/*/server/.env)
  shared/web.env          configuration du build front (lien releases/*/.env)
  shared/uploads/         photos (UPLOAD_DIR)        — hors des versions
  shared/evidence/        preuves privées (EVIDENCE_DIR, 0700) — hors des versions
  backups/                sauvegardes prises avant chaque migration (deploy-release.sh)
  backups/daily/          sauvegardes quotidiennes (cron, § 2.11)
  shared/logs/            journaux des scripts planifiés (sauvegarde)
```

```bash
sudo mkdir -p /opt/bikeconciergerie && sudo chown deploy: /opt/bikeconciergerie
su - deploy
cd /opt/bikeconciergerie
mkdir -p releases shared/uploads shared/evidence shared/logs backups/daily && chmod 700 shared/evidence backups
TAG=v1.4.0                       # une version publiée, jamais `main`
git clone --depth 1 --branch "$TAG" https://github.com/malcomx2022/bike-safe-spot.git "releases/$TAG"
ln -sfn "releases/$TAG" current
```

### 2.5 Backend : configuration de production

```bash
cd /opt/bikeconciergerie/current/server
npm ci
cp .env.example /opt/bikeconciergerie/shared/server.env && chmod 600 /opt/bikeconciergerie/shared/server.env
ln -s /opt/bikeconciergerie/shared/server.env .env
```

Éditer `shared/server.env` (lu comme `server/.env`) pour la **production** (points essentiels) :

```ini
DATABASE_URL="postgresql://bikeapp:un-mot-de-passe-fort@localhost:5432/bikeconciergerie?schema=public"
# Lot AE : pool de connexions de Prisma — `connection_limit` (défaut : 2 × cœurs + 1) et
# `pool_timeout` (s, défaut 10) s'ajoutent à l'URL, ex. `?schema=public&connection_limit=10&pool_timeout=10`.
# Somme des pools de toutes les instances < `max_connections` de PostgreSQL. Pool épuisé ou
# transaction expirée ⇒ 503 « réessayez » et ligne `db_error` (code P2024 / P2028) au journal.
# Toute variable numérique mal écrite (ex. "15m") refuse le démarrage ; TRUST_PROXY=true aussi
# en production (donner le nombre de proxys, ex. 1).
# OBLIGATOIRE (lot E) : le serveur compilé refuse de démarrer sans NODE_ENV. Absent, tous les
# garde-fous de production (secrets, paiement, emails, URLs, inscription admin) seraient coupés.
# Lot R : .env.example dit "development" — à REMPLACER ici. Ce fichier l'emporte sur l'unité
# systemd (EnvironmentFile=) ; le serveur compilé refuse d'ailleurs development/test.
NODE_ENV="production"

# Secrets forts et DISTINCTS — en production l'app REFUSE de démarrer si un secret fait
# moins de 32 caractères, ressemble à un placeholder, ou est identique à l'autre.
JWT_ACCESS_SECRET="<openssl rand -hex 32>"
JWT_REFRESH_SECRET="<openssl rand -hex 32 — différent>"

PORT=4000
# OBLIGATOIRES en https public (lot E) : liens des emails, retours Stripe, CORS.
CORS_ORIGIN="https://exemple.com"
APP_URL="https://exemple.com"

# Emails OBLIGATOIRES en production (lot E) : réinitialisation de mot de passe, invitations,
# mises en demeure. EMAIL_FROM sur un domaine vérifié chez Resend (pas onboarding@resend.dev).
# ALLOW_MOCK_EMAILS=true (emails seulement journalisés) : démo assumée uniquement.
RESEND_API_KEY="re_..."
EMAIL_FROM="BikeConciergerie <noreply@exemple.com>"

# Tâches périodiques (lot E) : rappels, relances de dépassement, facturation et mise en demeure
# des pénalités, prescription — 1 h par défaut. Ne pas mettre 0 sans cron externe équivalent.
REMINDER_INTERVAL_MS=3600000

# Cookie de refresh : 'lax' si front et API sont sur le MÊME site (cas Nginx ci-dessous).
# 'none' seulement si le front est servi depuis un autre domaine (le cookie devient Secure).
REFRESH_COOKIE_SAMESITE="lax"

# Derrière UN reverse proxy (Nginx) : 1 saut de confiance pour l'IP client (rate-limit).
TRUST_PROXY=1

# Inscription admin : rester DÉSACTIVÉE en prod (provisionner via le seed). Ne pas activer
# ADMIN_SIGNUP_ENABLED sauf besoin explicite ; activée, le serveur refuse de démarrer avec un
# code de moins de 32 caractères ou la valeur d'exemple (lot R).
ADMIN_SIGNUP_CODE="<openssl rand -hex 32, seulement si un jour ADMIN_SIGNUP_ENABLED=true>"

# Stockage des photos : 'local' (disque, monter un volume persistant) ou 's3' (S3/MinIO,
# recommandé si plusieurs instances). Voir .env.example pour les clés S3_*.
STORAGE_DRIVER="local"
# Lot V : chemins ABSOLUS hors des versions (releases/), sinon les photos resteraient dans
# l'ancienne version à chaque mise à jour — deploy-release.sh refuse de continuer sinon.
UPLOAD_DIR="/opt/bikeconciergerie/shared/uploads"
# Preuves privées (photo d'un constat de non-présentation) : HORS de UPLOAD_DIR (servi en
# public), volume persistant, droits restreints. Driver s3 : EVIDENCE_S3_BUCKET, bucket PRIVÉ
# distinct de S3_BUCKET — vérifié au démarrage (lot R) : le serveur refuse de démarrer sinon.
EVIDENCE_DIR="/opt/bikeconciergerie/shared/evidence"
EVIDENCE_S3_BUCKET=""

# Paiement : OBLIGATOIRE en production. Sans STRIPE_SECRET_KEY (et sans
# ALLOW_MOCK_PAYMENTS=true explicite), le serveur REFUSE de démarrer — le mode mock
# confirmerait des réservations sans encaissement.
STRIPE_SECRET_KEY="sk_live_..."
STRIPE_WEBHOOK_SECRET="whsec_..."
# Second endpoint « comptes connectés » (account.updated), § 2.5.1 — lot L.
STRIPE_CONNECT_WEBHOOK_SECRET="whsec_..."
STRIPE_PUBLISHABLE_KEY="pk_live_..."
STRIPE_CURRENCY="eur"
# ALLOW_MOCK_PAYMENTS=true uniquement pour une démo/staging assumée.

# Accès aux sites par pass (QR signés, PIN). OBLIGATOIRE en production (lot L, 32 caractères
# au moins) : les secrets JWT se changent alors sans invalider les QR déjà distribués ; le
# CHANGER invalide tous les QR et les paquets hors ligne. Sur un déploiement qui a déjà
# distribué des QR sans lui, y reporter la valeur actuelle de JWT_ACCESS_SECRET.
ACCESS_SECRET="<openssl rand -hex 32>"

# Réservations jamais payées : annulées après ce délai, place libérée (0 = jamais). La clôture
# des demandes de pass jamais payées (23 h) tourne dans tous les cas (lot V : 0 la coupait).
PENDING_RESERVATION_TTL_MINUTES=30

# Lot V : tâches lancées par un cron externe (POST /api/jobs/<tâche>, § 2.10). Vide = voie
# fermée (404). En production, un jeton de moins de 32 caractères bloque le démarrage.
CRON_TOKEN=""

# Lot V : Redis (si REDIS_URL) — une commande sans réponse échoue après ce délai au lieu de
# bloquer l'API ; le limiteur laisse alors passer (sondes de santé jamais limitées).
REDIS_COMMAND_TIMEOUT_MS=1000
# Flux public des disponibilités : connexions simultanées par IP (un réseau d'entreprise ou un
# opérateur mobile met des dizaines de cyclistes derrière une même IP).
SSE_MAX_CONNECTIONS_PER_IP=50

# Générer une clé une fois : `openssl rand -hex 32`
```

Renseigner ensuite selon les intégrations réelles (paiement Stripe et emails Resend
**obligatoires** en production ; les autres sont optionnelles — vides = désactivées) :
Web Push (`VAPID_*` via `npx web-push generate-vapid-keys`),
et, pour du **multi-instances**, `REDIS_URL="redis://127.0.0.1:6379"` (fan-out SSE + rate-limit
distribué + tickets SSE partagés + fermeture immédiate des flux d'un compte suspendu sur toutes les
instances, lot R) et `RUN_SCHEDULERS="false"` sur toutes les instances **sauf une** (tâches
périodiques sur une seule, lot R).

Construire, migrer, semer, démarrer :

```bash
npx prisma generate
npx prisma migrate deploy        # applique les migrations (JAMAIS migrate dev en prod)
# Premier déploiement seulement : identifiants du premier admin (lot E — en production, le
# seed n'a AUCUN mot de passe par défaut et échoue s'il n'existe encore aucun admin).
export SEED_ADMIN_EMAIL="admin@exemple.com"
export SEED_ADMIN_PASSWORD="<12 caractères au moins, minuscule, majuscule, chiffre>"
npm run seed                     # compte admin, taux de commission, formules de pass (rejouable)
unset SEED_ADMIN_PASSWORD
npm run build                    # compile TypeScript → dist/ (point d'entrée : dist/src/index.js)

# Lancer sous PM2 (NODE_ENV=production est lu dans .env). Chemins par `current` : un
# redémarrage reprend la version désignée par le lien. --kill-timeout : l'arrêt propre dure
# jusqu'à 10 s (flux SSE, requêtes, tâche en cours) ; le défaut de PM2 (1,6 s) le couperait.
pm2 start /opt/bikeconciergerie/current/server/dist/src/index.js --name bikeconciergerie-api \
  --cwd /opt/bikeconciergerie/current/server --kill-timeout 15000
pm2 save
pm2 startup                      # suivre l'instruction affichée pour le démarrage au boot
```

> Compte admin de prod : `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` **avant** le premier
> `npm run seed` (mot de passe de 12 caractères au moins, jamais celui de démo). Aux
> déploiements suivants, sans ces variables, le seed garde l'admin existant. Sans `tsx`
> (dépendances de dev omises), `npm run seed:prod` exécute le seed compilé après `npm run build`.

Vérifier : `curl http://127.0.0.1:4000/api/health` et `curl http://127.0.0.1:4000/api/ready`
(ce dernier teste la connexion à la base).

### 2.5.1 Stripe : endpoint de webhook

Sans webhook, l'argent est encaissé mais l'application ne le sait pas toujours : **un pass
payé n'est jamais activé**, et un remboursement fait depuis le tableau de bord Stripe
n'est pas répercuté.

Dans Stripe (*Développeurs → Webhooks → Ajouter un endpoint*) :

- **URL** : `https://exemple.com/api/payments/webhook`
- **Événements à activer** :

| Événement | Ce que l'application en fait |
|---|---|
| `payment_intent.succeeded` | Règle la réservation si le navigateur n'a pas confirmé le paiement (onglet fermé, coupure) |
| `invoice.paid` | Ouvre une période de pass : réservation réglée, commission, pass actif |
| `invoice.payment_failed` | Passe le pass en impayé : aucune nouvelle période |
| `customer.subscription.deleted` | Clôt le pass |
| `charge.refunded` | Répercute un remboursement fait dans Stripe (statut, commission, grand-livre) |
| `charge.dispute.created` | Contestation bancaire : gèle le reversement et alerte |
| `charge.dispute.closed` | Dégèle, ou rembourse si la contestation est perdue |
| `refund.failed` | Remboursement refusé par la banque après son écriture : alerte les admins, une fois (lot Y) |
| `account.updated` | Met à jour l'état du compte Connect d'un propriétaire (reversements possibles ou non) |

- Copier le **secret de signature** (`whsec_…`) dans `STRIPE_WEBHOOK_SECRET`, puis redémarrer l'API.

> ⚠️ En production, l'API **refuse de démarrer** si `STRIPE_SECRET_KEY` est renseignée sans
> `STRIPE_WEBHOOK_SECRET` valide (`whsec_…`) : sans ce secret, l'endpoint répondrait `200`
> **sans rien traiter**. Hors production, il reste facultatif (webhook simulé). Vérifier après
> configuration : envoyer un événement de test depuis Stripe et contrôler qu'aucune ligne
> `stripe.webhook_*_failed` n'apparaît dans les logs.
>
**Second endpoint, « comptes connectés » (lot L).** `account.updated` d'un compte Connect
d'hôte n'arrive **que** sur un endpoint qui écoute les *événements des comptes connectés* :
créer ce second endpoint vers **la même URL**, avec le seul événement `account.updated`, et
copier **son** secret dans `STRIPE_CONNECT_WEBHOOK_SECRET`. L'application accepte un
événement signé par l'un ou l'autre secret ; d'un compte connecté, elle ne traite que
`account.updated` (tout autre événement est ignoré, `200`).

> Sans ce second endpoint, les versements partent quand même : l'état du compte de l'hôte
> est relu chez Stripe (`stripe.accounts.retrieve`) quand l'application le croit « pas
> prêt » — au retour de l'inscription (`/owner/commissions?connect=done`) et avant chaque
> virement. Le compte Express est créé avec la capacité `transfers` ; il est prêt quand
> `payouts_enabled` est vrai et `capabilities.transfers` actif.

En local, `stripe listen --forward-to localhost:4000/api/payments/webhook` fournit un secret
temporaire à placer dans `server/.env`.

### 2.6 Frontend : build statique

Le frontend lit `VITE_API_URL` **au moment du build** — il doit pointer vers l'API publique.
Lot AE : un build sans `VITE_API_URL` est refusé (sa CSP bloquerait toute requête vers l'API).

```bash
cd /opt/bikeconciergerie/current
npm ci
cp .env.example /opt/bikeconciergerie/shared/web.env
ln -s /opt/bikeconciergerie/shared/web.env .env
```

Éditer `shared/web.env` (lu comme `.env` à la racine) :
```ini
VITE_API_URL="https://exemple.com/api"
VITE_MAPBOX_TOKEN="pk.votre_token_public_mapbox"   # optionnel mais recommandé (carte + adresses)
```

```bash
npm run build       # produit dist/ (statique, PWA incluse)
```

Les fichiers à servir sont dans `/opt/bikeconciergerie/current/dist`.

### 2.7 Nginx : reverse proxy + statique

Créer `/etc/nginx/sites-available/bikeconciergerie` :

```nginx
# Lot V : une seule origine. L'API n'accepte qu'une origine (CORS_ORIGIN) et le cookie de
# session est lié au domaine : `www.` renvoie donc vers le domaine nu au lieu de servir l'app.
server {
    listen 80;
    server_name www.exemple.com;
    return 301 https://exemple.com$request_uri;
}

server {
    listen 80;
    server_name exemple.com;

    root /opt/bikeconciergerie/current/dist;
    index index.html;

    # Anti-clickjacking. `frame-ancestors` n'a d'effet qu'en en-tête HTTP : la CSP
    # <meta> d'index.html ne peut pas la porter. `always` couvre aussi les réponses
    # d'erreur. Attention : un `add_header` dans un bloc `location` annulerait ceux-ci,
    # il faudrait alors les y répéter.
    add_header Content-Security-Policy "frame-ancestors 'none'" always;
    add_header X-Frame-Options "DENY" always;

    # Frontend SPA : router côté client → repli sur index.html
    location / {
        try_files $uri $uri/ /index.html;
    }

    # index.html et le service worker se relisent à chaque visite : une mise à jour est vue
    # tout de suite (les fichiers de /assets/ portent leur empreinte et restent en cache).
    location = /index.html { add_header Cache-Control "no-cache" always; add_header Content-Security-Policy "frame-ancestors 'none'" always; add_header X-Frame-Options "DENY" always; }
    location = /sw.js      { add_header Cache-Control "no-cache" always; }

    # API
    location /api/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Flux temps réel SSE (approbations, disponibilités) : NE PAS bufferiser, pas de timeout
    location /api/concierges/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection '';
        proxy_buffering off;          # indispensable pour Server-Sent Events
        proxy_cache off;
        proxy_read_timeout 3600s;     # connexions SSE longue durée
    }

    # Photos uploadées (driver de stockage "local"). Inutile si STORAGE_DRIVER=s3.
    location /uploads/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
    }

    # Lot V : un envoi de photos porte jusqu'à 8 images de UPLOAD_MAX_BYTES (5 Mo par défaut)
    # dans une seule requête : 8 × 5 Mo + marge. 10 Mo refusait (413) dès trois photos de
    # téléphone. À recalculer si UPLOAD_MAX_BYTES change (8 × UPLOAD_MAX_BYTES + 5 Mo).
    client_max_body_size 45m;
}
```

Activer et recharger :
```bash
sudo ln -s /etc/nginx/sites-available/bikeconciergerie /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 2.8 HTTPS (Let's Encrypt)

```bash
sudo certbot --nginx -d exemple.com -d www.exemple.com
```

Certbot configure le bloc `listen 443 ssl` des deux blocs (le certificat couvre aussi
`www.`, sinon sa redirection afficherait une alerte), la redirection 80→443, et le renouvellement
automatique. Vérifier : `sudo certbot renew --dry-run`.

> Après passage en HTTPS, s'assurer que `CORS_ORIGIN` et `APP_URL` (backend) et `VITE_API_URL`
> (frontend, au build) utilisent bien `https://`. Rebuild du frontend si `VITE_API_URL` change.

### 2.9 Alternative à PM2 : service systemd

Si vous préférez systemd à PM2, créer `/etc/systemd/system/bikeconciergerie.service` :

```ini
[Unit]
Description=BikeConciergerie API
After=network.target postgresql.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/opt/bikeconciergerie/current/server
# NODE_ENV se règle dans .env : EnvironmentFile= l'emporte sur toute ligne Environment= (lot R).
EnvironmentFile=/opt/bikeconciergerie/shared/server.env
ExecStart=/usr/bin/node dist/src/index.js
Restart=on-failure
RestartSec=5
# Arrêt propre (lot E) : flux SSE fermés, requêtes et tâches en cours terminées (10 s au plus).
KillSignal=SIGTERM
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now bikeconciergerie
sudo systemctl status bikeconciergerie
```

### 2.10 Mise à jour / redéploiement

Lot V : une mise à jour déploie un **tag** (jamais `git pull` de `main` : la version en service
doit se retrouver à l'identique), se construit dans un nouveau dossier sans toucher à la version
servie, puis bascule d'un coup. Le script `server/scripts/deploy-release.sh` fait tout :

```bash
cd /opt/bikeconciergerie
bash current/server/scripts/deploy-release.sh v1.5.0
# systemd au lieu de PM2 :
RESTART_CMD="sudo systemctl restart bikeconciergerie" bash current/server/scripts/deploy-release.sh v1.5.0
```

1. clone du tag dans `releases/v1.5.0` (refus d'une branche ou d'un dossier existant), liens vers
   `shared/server.env` et `shared/web.env` ; refus si `UPLOAD_DIR`/`EVIDENCE_DIR` ne sont pas des
   chemins absolus hors des versions (fichier lu sans être exécuté par `scripts/env-file.sh` :
   `export`, guillemets simples ou doubles et commentaires compris — lot AJ) ;
2. build de l'API et du front **dans ce dossier** ; les fichiers `dist/assets` de la version en
   service y sont recopiés : un onglet ouvert avant la mise à jour charge encore ses morceaux
   d'application (un build sur place les supprimait — page blanche à la navigation suivante) ;
3. sauvegarde (`backup-db.sh` dans `backups/`), `prisma migrate deploy`, `npm run seed` ;
4. bascule atomique du lien `current`, redémarrage de l'API (arrêt propre, § 2.9) et contrôle de
   `/api/ready` ; les 5 dernières versions sont gardées (`KEEP_RELEASES`).

Un échec avant la bascule laisse la version en service intacte. Lot AE : un seul déploiement
à la fois (verrou `APP_ROOT/.deploy.lock`, le second s'arrête) ; si `/api/ready` ne répond pas
après la bascule (`READY_TIMEOUT_S`, 30 s), la version précédente est rétablie automatiquement
(le code ; la base reste migrée) ; un seed en échec après les migrations le dit et donne la
commande pour le relancer.

**Retour arrière** (code seulement) :

```bash
bash current/server/scripts/deploy-release.sh --rollback          # version précédente
bash current/server/scripts/deploy-release.sh --rollback v1.4.0   # une version encore présente
```

La base, elle, ne revient pas en arrière : Prisma n'applique que des migrations « vers l'avant ».
Les migrations du tableau ci-dessous sont additives (l'ancienne version tourne sur la nouvelle
base), sauf mention « Contrainte sur l'existant ». Si une migration doit être défaite, restaurer
la sauvegarde prise à l'étape 3 (`restore-db.sh`, dans une base vide, § 2.11) avant de rebasculer.

`migrate deploy` applique tout ce qui manque, dans l'ordre. Sauvegarder la base avant
(§ 2.11). Les migrations jusqu'à `no_show_photo` sont additives ; à partir de `db_invariants`,
certaines **posent des contraintes sur les données existantes** et échouent si une ligne ne les
respecte pas (voir « Avant de migrer » sous le tableau). La CI vérifie que les migrations
produisent exactement `schema.prisma` (`prisma migrate diff`, lot P).

| Migration | Contenu | À faire en plus |
|---|---|---|
| `b2b_schema` | Organisations, pass, contrats, factures | `npm run seed` (formules de pass) |
| `reservation_stripe_invoice` | Facture Stripe d'une période de pass | Activer les événements `invoice.*` et `customer.subscription.deleted` (§ 2.5.1) |
| `reservation_site_date_index` | Index pour la console opérateur | — |
| `access_entries` | Passages sur les sites, révocation d'accès | Décider de `ACCESS_SECRET` avant de distribuer des QR |
| `user_last_totp_step` | Anti-rejeu de la double authentification | — |
| `owner_cancel_no_show_overstay` | Annulation par l'hôte, non-présentation, dépassement constaté (colonnes de `reservations`) | — |
| `overstay_billing` | Encaissement du dépassement (`reservations.overstay_status…`, `commissions.overstay_reservation_id`, `reservation_id` devient nul pour ces lignes) | Le webhook `payment_intent.succeeded` suffit (déjà activé). Tout outil externe lisant `commissions.reservation_id` doit accepter le nul |
| `overstay_recovery` | Relances et remboursement du dépassement (`reservations.overstay_due_at`, `overstay_reminders`, `overstay_reminded_at` ; les impayés existants prennent `updated_at` comme échéance) | Les relances partent avec les rappels : `REMINDER_INTERVAL_MS` > 0, ou un cron sur `POST /admin/reminders/run` |
| `host_cancel_penalty` | Pénalité de l'hôte qui annule (table `host_penalties`, `payouts.penalty_amount`) | Barème réglable dans Admin → Réglages (15 %, 10 € au moins, 50 € au plus par défaut) |
| `host_penalty_offsets` | Compensation d'une pénalité en plusieurs versements (`host_penalties.offset_amount`, table `host_penalty_offsets`) | Reprise incluse : pénalités rattachées à un lot non versé et pénalités déjà soldées |
| `recovery_and_sanctions` | Recouvrement et sanctions (DECISIONS_JURIDIQUES § 7) : `reservations.overstay_formal_notice_at`, facture et paiement direct des pénalités (`host_penalties.invoiced_at`, `due_at`, `formal_notice_at`, `payment_intent_id`, `paid_*`), suspension des sites (`concierge_services.sanction_notice_*`, `suspended_until`, `suspension_reason`) | **Nouvelles CGU (2026-12-04.1)** : chaque utilisateur les accepte à sa prochaine connexion ; aucune sanction ne vise qui ne l'a pas fait. Factures et mises en demeure partent avec les rappels (`REMINDER_INTERVAL_MS` > 0 ou cron `POST /admin/reminders/run`). Nouveau compte de grand-livre `host_payment` (pénalités payées directement) : tout outil comptable externe doit l'ajouter aux entrées |
| `no_show_contacts_relets` | Non-présentation (P1-11) : tentatives de contact (table `no_show_contacts`), places relouées (table `no_show_relets`, `reservations.relet_claimed_at`) | **Nouvelles CGU (2026-12-04.2)**, acceptées à la prochaine connexion. Les crédits « place relouée » partent après chaque paiement et avec les rappels (`REMINDER_INTERVAL_MS` > 0 ou cron `POST /admin/reminders/run`) |
| `host_erasure` | Effacement d'un hôte (`concierge_services.deleted_at`, table `erased_account_archives`) | Purge des archives légales avec la tâche de conservation quotidienne |
| `no_show_photo` | Photo facultative du constat de non-présentation (`reservations.no_show_photo_key`, `no_show_photo_at`) | Créer `EVIDENCE_DIR` (ou le bucket privé `EVIDENCE_S3_BUCKET`) ; **nouvelles CGU (2026-12-05.1)**, acceptées à la prochaine connexion. Purge à 30 jours avec la tâche de conservation (`RETENTION_INTERVAL_MS`) |
| `db_invariants` | La base impose l'ajout seul (`ledger_entries` : ni UPDATE, ni DELETE, ni TRUNCATE ; `audit_logs` : seule l'anonymisation RGPD) et borne les statuts par des `CHECK` | **Contrainte sur l'existant** : un statut hors liste fait échouer la migration (requête ci-dessous). Tout outil externe qui corrigeait le grand-livre en place doit contre-passer |
| `reservation_site_restrict` | `reservations.concierge_id` en `ON DELETE RESTRICT` : un site avec des réservations ne se supprime plus, il se ferme (410) | — |
| `org_invitations` | Invitations aux organisations (table `organization_invitations`, une ouverte par adresse et par organisation) | Emails d'invitation : `RESEND_API_KEY` et `APP_URL` (lien d'acceptation) |
| `reservation_booked_terms` | Conditions figées à la réservation (`reservations.booked_hourly_rate`, `booked_daily_rate`, `booked_cancellation_cutoff_hours`, `booked_cancellation_fee_rate`, NOT NULL) ; les réservations existantes reprennent les conditions **actuelles** de leur site | — |
| `disputes_one_open` | Un seul litige ouvert par réservation (index unique partiel) | **Contrainte sur l'existant** : deux litiges ouverts sur une même réservation font échouer la migration ; en trancher un d'abord (requête ci-dessous) |
| `site_pin_key_rotations` | Clé PIN d'un site versionnée, renouvelée à chaque départ du personnel (table `site_pin_key_rotations`, ajout seul) | Aucune reprise : la version 0 garde la clé d'origine. Après un départ, un cycliste resté hors ligne doit rouvrir « Mon accès » en ligne (décision A, PLAN_CORRECTION lot K) |
| `lot_n_uploads_emails` | Images envoyées inscrites (table `uploaded_images`, quota par compte, purge des orphelines) ; emails des comptes passés en minuscules (sauf doublon à la casse près) | Les images envoyées avant cette migration ne sont pas inscrites : jamais purgées comme orphelines. Un doublon d'email à la casse près reste tel quel ; la connexion retrouve le plus ancien compte |
| `lot_s_audit_actor_index` | Index `audit_logs(actor_id, created_at)` : l'export RGPD lit le journal d'une personne (lot S) | Aucune : création d'index seule (sur un gros journal, prévoir quelques secondes de verrou en écriture) |
| `lot_t_penalty_payment_started` | `host_penalties.payment_started_at` : date d'ouverture du paiement direct d'une pénalité, libéré après 24 h s'il est abandonné (lot T) | Aucune : colonne nullable. Une pénalité déjà marquée en paiement sans date est relue chez Stripe au premier passage du recouvrement |
| `lot_y_payout_transfer_key` | `payouts.transfer_key_attempt` : essai dont la clé d'idempotence du virement est en usage — nouvelle clé après un refus certain, même clé pour la reprise d'un essai au résultat inconnu (lot Y) | Aucune : colonne nullable. Un lot resté en cours sans valeur est repris avec l'ancienne clé `payout_<id>` |
| `lot_ab_argent_incertain` | `pending_clawbacks` (reprises de la part hôte gardées après un remboursement au résultat inconnu, tranchées par la tâche des rappels) et `acknowledged_transfers` (virements Stripe de lots inconnus de la base, reconnus par un admin après rapprochement) — lot AB | Aucune : tables neuves. Au premier passage des versements après la mise à jour, les 100 derniers virements Stripe sont comparés à la base : un virement de lot inconnu (base restaurée) suspend la création des lots jusqu'à sa reconnaissance (page Reversements) |
| `lot_ad_pin_key_suspension` | Élargit la contrainte des motifs de `site_pin_key_rotations` : `account_suspended`, `organization_suspended` (clé PIN renouvelée à la suspension d'un compte ou d'une organisation) — lot AD | Aucune : contrainte seulement. Le personnel des sites concernés recharge le paquet hors ligne à la prochaine connexion |
| `lot_ae_exploitation` | Index des recherches fréquentes (commissions, réservations, grand-livre), index d'expression `lower(email)` et identifiant Stripe des remboursements ; colonne `reservations.expiry_retry_at` — lot AE | Aucune ; création des index sur une grosse table : prévoir quelques secondes de verrou en écriture |
| `lot_ak_conformite` | Comptes inactifs (décision D5) : `users.last_active_at` (reprise depuis la création du compte et sa dernière session) et `users.inactivity_notice_at`, index `users_last_active_at_idx` | Aucune reprise. Les durées de conservation ont désormais des défauts (`ACCESS_ENTRY_RETENTION_DAYS=90`, `AUDIT_PERSONAL_DATA_RETENTION_DAYS=365`, `INACTIVE_ACCOUNT_RETENTION_DAYS=1095`) : la première purge part au passage quotidien suivant. Renseigner le médiateur dans Admin → Réglages avant la mise en ligne |
| `lot_al_intermediaire` | Obligations d'intermédiaire (D1, D3) : statut et données fiscales de l'hôte sur `profiles`, tables `insurance_certificates` et `content_reports`, `commission_settings.effective_from`/`cancelled_at`, `erased_account_archives.tax_data` ; contraintes `CHECK` des statuts | `effective_from` repris de `created_at`. En production, `HOST_COMPLIANCE_REQUIRED` vaut `true` : une fiche ne s'approuve plus sans statut d'hôte complet et attestation d'assurance acceptée — faire compléter les hôtes existants avant de modérer |
| `lot_am_retractation` | Rétractation des pass (D4) : `passes.immediate_start_requested_at`, `withdrawn_at`, `withdrawal_kind`, `renewal_notice_for`, `free_termination_since` ; contraintes `CHECK` (type connu, posé avec sa date) | Aucune reprise de données : un pass souscrit avant n'a pas de demande de démarrage immédiat horodatée — s'il est rétracté dans ses 14 jours, il est remboursé en entier (L221-25 al. 3). Le rappel L215-1 part dès le premier passage de la tâche des rappels pour les pass annuels à 31–75 jours de leur terme |
| `host_leads` | Funnel d'acquisition des hôtes : table `host_leads` (prospects de `/devenir-hote`) ; contraintes `CHECK` (étape, type d'établissement, places > 0) | Aucune reprise de données |

**Avant de migrer** une base antérieure à `db_invariants` ou `disputes_one_open`, vérifier que ces
requêtes ne renvoient rien (sinon corriger les lignes, puis relancer `migrate deploy`) :

```sql
-- db_invariants : statuts hors liste
SELECT 'reservations', id, status, payment_status FROM reservations
 WHERE status NOT IN ('pending','confirmed','in_progress','completed','cancelled')
    OR payment_status NOT IN ('pending','paid','refunded','partially_refunded');
SELECT 'commissions', id, status FROM commissions WHERE status NOT IN ('pending','paid','on_hold','refunded');
SELECT 'payouts', id, status FROM payouts WHERE status NOT IN ('pending','processing','paid','failed','cancelled');
SELECT 'disputes', id, status FROM disputes WHERE status NOT IN ('open','resolved','rejected');
-- disputes_one_open : plusieurs litiges ouverts sur une même réservation
SELECT reservation_id, count(*) FROM disputes WHERE status = 'open' GROUP BY reservation_id HAVING count(*) > 1;
```

La liste complète des contraintes est dans
`server/prisma/migrations/20261205030000_db_invariants/migration.sql`.

Tâches planifiées intégrées au processus de l'API :

| Variable | Défaut | Effet |
|---|---|---|
| `PENDING_EXPIRY_INTERVAL_MS` | `60000` (actif) | Annule les réservations jamais payées (30 min) et clôt les demandes de pass jamais payées (23 h) ; sans danger sur plusieurs instances |
| `REMINDER_INTERVAL_MS` | `3600000` (actif, 1 h) | Rappels avant une réservation, relances et mises en demeure des dépassements, facturation et mise en demeure des pénalités, prescription, places relouées ; sans danger sur plusieurs instances (prises atomiques) |
| `RETENTION_INTERVAL_MS` | `86400000` (actif, 1 j) | Purges RGPD (jetons, preuves, archives légales, durées D5) ; idempotent |
| `RUN_SCHEDULERS` | `true` | Lot R : `false` coupe toutes les tâches ci-dessous sur cette instance. En multi-instances, les garder sur **une seule** (chaque écriture est une prise atomique, mais les autres feraient le même travail en double) |
| `PAYOUT_INTERVAL_MS` | `0` (coupé) | Lots de reversement ; **une seule instance** doit l'activer, ou passer par un cron externe. Avec `PAYOUT_AUTO_PROCESS`, reprend aussi les lots restés « en cours » plus de 10 min (virement au résultat inconnu), en cherchant d'abord leur virement chez Stripe (Lot Q) |

Lot AA : chaque intervalle est un nombre entier de millisecondes, `0` (tâche coupée) ou entre
`1000` et `2147483647` (24,8 jours, limite de `setInterval`) ; toute autre valeur (`1h`, `-1`,
`500`, une valeur plus grande) **bloque le démarrage** — avant, elle donnait une tâche qui tournait
en boucle (versements compris).

`PENDING_RESERVATION_TTL_MINUTES=0` ne coupe que l'expiration des réservations : la clôture des
demandes de pass jamais payées continue (lot V ; avant, 0 coupait toute la tâche et ces demandes
gardaient leur place). Seul `PENDING_EXPIRY_INTERVAL_MS=0` arrête la tâche.

**Cron externe (lot V).** Chaque tâche se lance aussi par `POST /api/jobs/<tâche>` avec
`Authorization: Bearer <CRON_TOKEN>` — sans jeton d'admin humain. La voie est fermée (404) tant que
`CRON_TOKEN` est vide ; mauvais jeton ⇒ 401 ; passage déjà en cours sur l'instance ⇒ 409 ; une
étape en échec ⇒ 500 (le cron le voit). Le verrou « passage en cours » est commun au cron, au
planificateur et aux passages manuels des admins (lot AA) : jamais deux passages d'une même tâche
en même temps sur l'instance. Le passage est **exactement** celui du planificateur :

| Tâche | Fait |
|---|---|
| `payouts` | Crée les lots, reprend les lots restés en cours (lot Q), verse si `PAYOUT_AUTO_PROCESS` — tracé `payout.run` |
| `reminders` | Rappels, relances et mises en demeure, recouvrement des pénalités, prescription, places relouées |
| `expire-pending` | Réservations et demandes de pass jamais payées |
| `retention` | Purges de conservation — tracé `retention.run` |

```bash
# crontab de l'utilisateur deploy (versements chaque jour à 6 h 17, rappels chaque heure)
17 6 * * * curl -fsS -X POST -H "Authorization: Bearer $(cat /opt/bikeconciergerie/shared/cron.token)" https://exemple.com/api/jobs/payouts >/dev/null
7 * * * *  curl -fsS -X POST -H "Authorization: Bearer $(cat /opt/bikeconciergerie/shared/cron.token)" https://exemple.com/api/jobs/reminders >/dev/null
```

Le jeton se garde dans un fichier `0600` (jamais en clair dans la crontab, visible par `ps`
seulement le temps de l'appel). Laisser le planificateur intégré **ou** le cron sur une tâche,
pas les deux (sans danger : prises atomiques, mais travail en double).

Chaque tâche active passe une première fois 5 à 60 s après le démarrage (sauf les versements, qui
attendent leur intervalle) : un redéploiement quotidien ne repousse plus une tâche quotidienne. À
l'arrêt (`SIGTERM`), le serveur ferme les flux SSE, laisse finir les requêtes et la tâche en cours,
puis s'arrête (10 s au plus).

### 2.11 Sauvegardes & supervision

- **Sauvegarde base** (lot R) : `server/scripts/backup-db.sh` écrit une archive `pg_dump` au
  format personnalisé, datée, en `0600`, relue avant d'être gardée (jamais de fichier tronqué),
  et supprime celles du dossier plus vieilles que `BACKUP_KEEP_DAYS` (14 par défaut). Cron
  quotidien, sous l'utilisateur `deploy` (lot AA : chemins de la disposition par versions,
  § 2.10, tous inscriptibles par `deploy` ; `DATABASE_URL` est lu dans `current/server/.env`,
  c.-à-d. `shared/server.env`, sans l'exécuter — un mot de passe avec `$` ou `&` ne casse rien ;
  lot AE : `sslmode`, `host=` et les autres paramètres de libpq sont gardés, seuls ceux de Prisma
  sont retirés, et le mot de passe passe par `PGPASSWORD`, jamais dans la liste des processus) :
  ```bash
  15 3 * * * bash /opt/bikeconciergerie/current/server/scripts/backup-db.sh /opt/bikeconciergerie/backups/daily >> /opt/bikeconciergerie/shared/logs/backup.log 2>&1
  ```
  Vérifier le premier passage : `ls -l /opt/bikeconciergerie/backups/daily` et
  `tail /opt/bikeconciergerie/shared/logs/backup.log`. Les sauvegardes d'avant migration
  (`backups/`, `deploy-release.sh`) ont leur propre dossier : la rotation de l'une ne touche
  pas l'autre.
- **Copie hors du serveur** : envoyer chaque sauvegarde vers un autre hébergement (stockage
  objet chiffré). Une sauvegarde restée sur le serveur disparaît avec lui.
- **Restauration** (lot R) — à **tester régulièrement** sur une base vide, pas seulement le jour
  d'un incident :
  ```bash
  sudo -u postgres createdb -O bikeapp bikeconciergerie_restore
  cd /opt/bikeconciergerie/current/server
  DATABASE_URL="postgresql://bikeapp:…@localhost:5432/bikeconciergerie_restore?schema=public" \
    bash scripts/restore-db.sh /opt/bikeconciergerie/backups/daily/bikeconciergerie-<date>.dump
  ```
  `DATABASE_URL` est toujours donné à la main (jamais lu dans `.env`, qui vise la base en
  service) ; le chemin du fichier peut être relatif (lot AA). Les outils PostgreSQL doivent être ceux de la
  version du serveur : un `pg_restore` plus récent écrit des réglages que l'ancien serveur ne
  connaît pas, et le script le refuse ; préciser alors `PG_BIN=/usr/lib/postgresql/<version>/bin`
  (valable aussi pour `backup-db.sh`).
  Le script refuse une base qui contient déjà des tables (il n'écrase jamais une base en service),
  restaure en une seule transaction, puis affiche `prisma migrate status`. Si le code est plus
  récent que la sauvegarde, le script le signale et `npm run prisma:deploy` (avec le même
  `DATABASE_URL`) applique les migrations manquantes. Pour
  basculer : **d'abord couper les versements** — `PAYOUT_INTERVAL_MS=0` (ou `RUN_SCHEDULERS=false`)
  dans `shared/.env` **et** la ligne `/api/jobs/payouts` de la crontab (`crontab -e`, la commenter) —,
  puis arrêter l'API, pointer `DATABASE_URL` sur la base restaurée, redémarrer, vérifier
  `GET /api/ready`. Dans la base restaurée, les commissions versées depuis la sauvegarde sont de
  nouveau « à verser » : un passage des versements les virerait une seconde fois. Garde-fou
  (lot AB) : tant que Stripe connaît un virement de lot absent de la base, aucun lot n'est créé
  (409, admins alertés) et la page Reversements liste ces virements ; chaque lot repris cherche
  son virement chez Stripe avant d'en faire un. Les protections de la base (grand-livre et journal d'audit en ajout seul,
  contraintes `CHECK`) font partie de l'archive et sont restaurées avec elle.
- **Après une restauration** : les paiements, remboursements et virements faits chez Stripe
  depuis la sauvegarde n'y sont pas. Lancer le rapprochement (`GET /api/admin/reconciliation/stripe`)
  et traiter les écarts : pour chaque virement listé « inconnu » sur la page Reversements,
  retrouver les commissions qu'il a payées (montant, référence `PAY-…` du virement), les marquer
  à la main, puis le reconnaître avec une note (tracé `payout.transfer_acknowledge`). Ensuite
  seulement, rétablir `PAYOUT_INTERVAL_MS` et la ligne de crontab. Les événements
  Stripe déjà reçus ne sont pas renvoyés d'eux-mêmes : les renvoyer depuis le tableau de bord
  Stripe (Développeurs → Événements) ; leur traitement est idempotent.
- **Photos** (driver local) : sauvegarder `/opt/bikeconciergerie/shared/uploads/` (`UPLOAD_DIR`,
  hors des versions ; ou utiliser S3 versionné).
- **Preuves privées** (`EVIDENCE_DIR` = `/opt/bikeconciergerie/shared/evidence`, photos des constats) : à sauvegarder **à part**, avec la
  même durée que la purge (30 jours) — une sauvegarde plus longue garderait ce que l'application efface.
- **Logs** : `pm2 logs bikeconciergerie-api` (ou `journalctl -u bikeconciergerie -f`).
- **Santé** : `GET /api/health` (liveness) et `GET /api/ready` (teste la base) — à brancher sur
  un moniteur externe.
- **Métriques** : `GET /metrics` (Prometheus). Protéger via `METRICS_TOKEN`, envoyé **en en-tête**
  `Authorization: Bearer` (`authorization.credentials_file` de Prometheus ; lot AA : plus accepté
  en `?token=`, qui finissait dans les journaux d'accès) et/ou ne scraper
  que depuis un réseau de confiance (l'endpoint est hors `/api`, sans CORS ni rate-limit).
- **Traces** (optionnel) : renseigner `OTEL_EXPORTER_OTLP_ENDPOINT` vers un collecteur OTLP.

---

## 3. Checklist de sécurité production

Tirée du modèle de menace (`docs/THREAT_MODEL.md`). La page **Administration → Intégrations**
(`/admin/integrations`) la vérifie sur la configuration réelle d'une instance — préproduction
comprise : points requis (ceux qui bloqueraient le démarrage en production), points recommandés,
et un bouton « Tester » par service (Stripe, emails, push, stockage, Redis). Elle n'affiche ni ne
modifie aucune clé.

- [ ] `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` forts (≥ 32 car.) et **distincts** — l'app
      refuse de démarrer sinon.
- [ ] `NODE_ENV=production` **dans `.env`** (le serveur compilé refuse de démarrer sans, et refuse
      `development`/`test` — lot R).
- [ ] `ADMIN_SIGNUP_ENABLED` **non activé** (admins provisionnés via le seed, avec
      `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` — aucun mot de passe par défaut en production).
- [ ] `RESEND_API_KEY` et `EMAIL_FROM` (domaine vérifié) — l'app refuse de démarrer sinon.
- [ ] `REMINDER_INTERVAL_MS` > 0 (relances, mises en demeure, prescription) ; un avertissement
      `reminders.scheduler_disabled` est journalisé au démarrage s'il vaut 0.
- [ ] `TRUST_PROXY=1` (un seul reverse proxy) — pour un rate-limit par IP fiable.
- [ ] Stripe : clés `sk_live_` / `pk_live_` (lot AA : une `sk_test_` bloque le démarrage, sauf
      `ALLOW_MOCK_PAYMENTS=true` de démo), `STRIPE_WEBHOOK_SECRET` renseigné, endpoint de
      webhook créé avec les **huit événements** du § 2.5.1, événement de test reçu sans erreur ;
      second endpoint « comptes connectés » (`account.updated`) et `STRIPE_CONNECT_WEBHOOK_SECRET`.
- [ ] Versements : `PAYOUT_INTERVAL_MS` > 0 sur **une seule** instance, ou cron externe sur
      `POST /api/jobs/payouts` avec `CRON_TOKEN` (32 caractères au moins, lot V) ; un
      avertissement `payouts.scheduler_disabled` est journalisé au démarrage s'il vaut 0.
- [ ] Nginx : `www.` redirigé vers le domaine nu (une seule origine), `client_max_body_size`
      ≥ 8 × `UPLOAD_MAX_BYTES` + marge, PM2 `--kill-timeout 15000` (lot V).
- [ ] Mises à jour par tag avec `deploy-release.sh` ; `UPLOAD_DIR`/`EVIDENCE_DIR` sous `shared/`.
- [ ] `ACCESS_SECRET` défini (obligatoire : l'app refuse de démarrer sans) avant de distribuer
      des QR d'accès ; le changer ensuite les invalide.
- [ ] HTTPS actif (Certbot) ; `CORS_ORIGIN`, `APP_URL`, `VITE_API_URL` en `https://` (les deux
      premiers sont vérifiés au démarrage ; `CORS_ORIGIN` = origine seule, sans `/` final ni
      chemin — lot AA).
- [ ] `REFRESH_COOKIE_SAMESITE` cohérent (`lax` même site / `none` cross-site).
- [ ] PostgreSQL et Redis en écoute **locale uniquement**, hors pare-feu.
- [ ] Fichier `.env` **non committé** (déjà dans `.gitignore`) et lisible par le seul user `deploy`.
- [ ] Sauvegardes base + uploads planifiées, **copiées hors du serveur**, restauration testée ;
      `EVIDENCE_DIR` sauvegardé à part (30 jours au plus).
- [ ] `METRICS_TOKEN` défini (sans lui, `/metrics` répond 404 en production).
- [ ] Pour du **multi-instances** : `REDIS_URL` configuré (SSE + rate-limit + tickets partagés),
      `STORAGE_DRIVER=s3` (photos partagées entre répliques) et `RUN_SCHEDULERS=false` sur toutes
      les instances sauf une.

---

## 4. Résumé des commandes

| Étape | Frontend (racine) | Backend (`server/`) |
|-------|-------------------|---------------------|
| Install | `npm install` / `npm ci` | `npm install` / `npm ci` |
| Config | `cp .env.example .env` | `cp .env.example .env` |
| DB (dev) | — | `docker compose up -d` |
| Prisma | — | `npm run prisma:generate` puis `prisma:migrate` (dev) / `prisma:deploy` (prod) |
| Seed | — | `npm run seed` |
| Dev | `npm run dev` (8080) | `npm run dev` (4000) |
| Build prod | `npm run build` → `dist/` | `npm run build` → `dist/` |
| Start prod | servi par Nginx | `npm start` (`dist/src/index.js`, `NODE_ENV=production`) / PM2 / systemd |

Voir aussi `CLAUDE.md`, `docs/DOCUMENTATION_TECHNIQUE.md` (architecture, référence API) et
`docs/THREAT_MODEL.md` (sécurité).

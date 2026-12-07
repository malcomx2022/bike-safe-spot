# BikeConciergerie — API backend (Express + Prisma + PostgreSQL)

API REST de la plateforme : authentification JWT maison (bcrypt, refresh token en cookie
`httpOnly` à rotation, 2FA TOTP), autorisation par middlewares (`authenticate`, `requireRole`,
`requireOrgRole`), paiements Stripe (Connect pour les versements aux hôtes), temps réel SSE.
Elle remplace l'ancien backend Supabase : il n'y a plus ni Supabase ni RLS.

> Référence à jour des routes : [`docs/DOCUMENTATION_TECHNIQUE.md`](../docs/DOCUMENTATION_TECHNIQUE.md)
> (le test `test/docs-sync.test.ts` échoue si une route montée y manque). Mise en production :
> [`docs/DEPLOIEMENT.md`](../docs/DEPLOIEMENT.md). Règles métier et invariants : [`CLAUDE.md`](../CLAUDE.md).

## Prérequis

- **Node 24** (`.nvmrc`, `engines`) et **npm** (pas de bun/yarn).
- **PostgreSQL** (16 en CI) — `docker compose up -d` en fournit un en local.
- Facultatif : Redis (`REDIS_URL`, plusieurs instances), Stripe, Resend, S3/MinIO.

## Démarrage en local

```bash
cd server
cp .env.example .env          # puis renseigner les secrets
npm install
npm run prisma:generate
docker compose up -d          # PostgreSQL local
npm run prisma:migrate        # dev : prisma migrate dev (jamais db push)
npm run seed                  # taux de commission, formules de pass, admin, organisation démo
npm run dev                   # http://localhost:4000
```

Hors production, le seed crée l'admin `admin@bikeconciergerie.com` / `ChangeMe123!` (à ne
jamais réutiliser ailleurs). **En production, aucun défaut** : le premier seed exige
`SEED_ADMIN_EMAIL` et `SEED_ADMIN_PASSWORD` (12 caractères au moins, politique de mot de passe)
— voir `src/seedAdmin.ts`.

## Production

```bash
npm ci && npm run build
npm run prisma:deploy         # prisma migrate deploy
NODE_ENV=production npm start # dist/src/index.js
```

Le serveur **compilé** ne démarre qu'avec `NODE_ENV=production` (Lot R : `development`/`test`
exigent `ALLOW_NON_PRODUCTION=true`, pour un essai local du build). En production il refuse aussi
de démarrer sans secrets forts (`JWT_*`, `ACCESS_SECRET`), sans clé Stripe et secret de webhook,
sans fournisseur d'email, sans `CORS_ORIGIN`/`APP_URL` en https, avec un `ADMIN_SIGNUP_CODE`
faible quand l'inscription admin est ouverte, ou avec un stockage des preuves mal configuré.
`bash scripts/smoke-compiled.sh` vérifie ce démarrage (CI).

Sauvegarde et restauration de la base : `scripts/backup-db.sh` et `scripts/restore-db.sh`
(procédure dans `DEPLOIEMENT.md` § 2.11).

## Migrations

Le schéma (`prisma/schema.prisma`) est versionné sous `prisma/migrations/`. Toute modification
passe par `npm run prisma:migrate` ; la CI vérifie que les migrations correspondent au schéma.
La base impose l'ajout seul du grand-livre et du journal d'audit, et des contraintes `CHECK` sur
les statuts : un nouveau statut exige une migration.

## Tests

```bash
npx tsc --noEmit   # typecheck
npm test           # Vitest + supertest, sur une vraie base PostgreSQL (DATABASE_URL)
```

Stripe est simulé dans les tests (`vi.mock('../src/stripe.js')`) ; sans clé Stripe, le serveur
de dev tourne en mode paiement simulé (interdit en production sans `ALLOW_MOCK_PAYMENTS=true`).

## Variables d'environnement

Toutes sont décrites dans `.env.example`, et celles de la production dans `DEPLOIEMENT.md`.
Ne jamais committer `.env`.

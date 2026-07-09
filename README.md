# BikeConciergerie 🚲

Marketplace de conciergerie / stationnement sécurisé pour vélos, avec trois rôles :
**cycliste**, **propriétaire** (owner) et **administrateur**.

> Ce projet a été **rétro-ingénieré depuis une base Supabase vers une stack
> PostgreSQL auto-hébergée**. La couche BaaS (Supabase Auth + PostgREST + RLS) a
> été remplacée par un backend Express + Prisma avec authentification JWT maison
> et autorisations appliquées au niveau de l'API. Voir `server/`.

## Architecture

```
┌─────────────────────┐        HTTP/JSON (JWT)        ┌──────────────────────────┐
│  Frontend (Vite)    │  ───────────────────────────► │  API (Express + Prisma)  │
│  React + TS + shadcn │  ◄─────────────────────────── │  server/                 │
│  src/lib/api.ts     │                                └───────────┬──────────────┘
└─────────────────────┘                                            │ Prisma
                                                          ┌────────▼─────────┐
                                                          │   PostgreSQL     │
                                                          └──────────────────┘
```

- **Frontend** : Vite, React, TypeScript, shadcn/ui, Tailwind, react-query,
  react-router. Tout l'accès données passe par le client typé `src/lib/api.ts`.
- **Backend** : voir [`server/README.md`](./server/README.md).
- **`supabase/migrations/`** : conservé à titre historique ; le schéma fait
  désormais autorité dans `server/prisma/schema.prisma`.

## Démarrage

### 1. Backend + base de données
```bash
cd server
cp .env.example .env      # éditer les secrets
npm install
npm run prisma:generate
docker compose up -d      # PostgreSQL local (ou votre instance)
npx prisma db push
npm run seed              # taux de commission + compte admin
npm run dev               # http://localhost:4000
```

### 2. Frontend
```bash
cp .env.example .env      # VITE_API_URL=http://localhost:4000/api
npm install
npm run dev               # http://localhost:8080
```

## Workflows implémentés

| Workflow | Rôle | Points d'API |
|----------|------|--------------|
| Authentification & rôles (inscription, connexion, refresh, session) | tous | `/api/auth/*` |
| Découverte : carte, recherche, filtres (prix/capacité/équipements), tri (prix/distance), géolocalisation + avis | cycliste | `/api/concierges`, `/api/reviews` |
| CRUD conciergerie + gestion de capacité (+ audit log) | owner | `/api/concierges/*` |
| Workflow d'approbation (pending → approved/rejected) | admin | `/api/concierges/:id/approve\|reject` |
| Réservation (prix calculé serveur) + QR/PIN | cycliste | `/api/reservations`, `/api/validation` |
| Paiement (mock Stripe) + génération de commission | cycliste | `/api/payments/:id/pay` |
| Check-in (PIN/QR) & check-out (surcoûts de dépassement) | owner | `/api/validation/*` |
| Notation (avis + moyenne) | cycliste | `/api/reviews/*` |
| Commissions & reversements (unitaire / groupé, taux config.) | owner/admin | `/api/commissions`, `/api/commission-settings` |
| Administration (dashboard, utilisateurs, rôles) | admin | `/api/admin/*` |

## API / services externes requis

| Service | Usage | État |
|---------|-------|------|
| **PostgreSQL** | Base de données | ✅ requis (self-hosted) |
| **Mapbox GL JS** | Carte interactive (token via `VITE_MAPBOX_TOKEN`, repli saisie manuelle) | ✅ intégré |
| **Mapbox Geocoding API** | Autocomplétion d'adresse → point de référence pour le tri distance | ✅ intégré (token requis) |
| **Stripe** | Paiements (Payment Intents + Elements + webhook) | ✅ intégré (mode réel si clés, sinon mock) |
| **Resend** (email) | Reçus & confirmations automatiques | ✅ intégré (mode réel si clé, sinon log) |
| **Mobile Money** | Paiement alternatif hors Stripe | ⏳ prévu |
| Génération **PDF** (pdfkit) | Reçus (bordereaux de reversement à venir) | ✅ reçus |

Aucune clé secrète tierce n'est requise pour lancer l'application en local : la
carte utilise `VITE_MAPBOX_TOKEN` (ou une saisie manuelle), et le paiement est simulé.
Sans token Mapbox, la recherche texte, les filtres, le tri et la géolocalisation
fonctionnent quand même (seuls la carte interactive et l'autocomplétion d'adresse
nécessitent le token).

## Sécurité (corrigée lors de la migration)
- Pas d'escalade de privilèges : le rôle ne provient jamais du client ; `admin`
  exige un code serveur (`ADMIN_SIGNUP_CODE`).
- Prix de réservation calculé côté serveur.
- Profils non lisibles publiquement (soi-même ou admin uniquement).
- Mots de passe hashés bcrypt ; JWT courts + refresh.

## Technologies
Vite · TypeScript · React · shadcn/ui · Tailwind CSS · Express · Prisma · PostgreSQL · JWT

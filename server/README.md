# BikeConciergerie — API backend (Express + Prisma + PostgreSQL)

This service replaces the former Supabase backend (Auth + auto-generated PostgREST
API + Row Level Security). Authentication is now handled with our own JWT flow
(bcrypt password hashing), and the authorization rules that used to live in RLS
policies are enforced in Express middleware.

## Stack
- **Node.js + Express** — REST API
- **Prisma** — ORM / migrations against PostgreSQL
- **bcryptjs + jsonwebtoken** — auth (access + refresh tokens)
- **zod** — request validation

## Getting started

```bash
cd server
cp .env.example .env          # then edit secrets
npm install
npm run prisma:generate

# Start PostgreSQL (either docker compose, or your own instance)
docker compose up -d          # exposes postgres on localhost:5432

# Apply the versioned migrations and seed baseline data (commission rate + admin)
npm run prisma:migrate        # dev: prisma migrate dev (creates/apply migrations)
npm run seed

npm run dev                   # http://localhost:4000
```

Seed admin credentials come from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
(defaults: `admin@bikeconciergerie.com` / `ChangeMe123!`). Change them.

## Migrations

The schema is versioned under `prisma/migrations/`. Use `npm run prisma:migrate`
(`prisma migrate dev`) in development to create/apply migrations, and
`npm run prisma:deploy` (`prisma migrate deploy`) in CI/production to apply them.
For an existing database first provisioned with `db push`, baseline it once with
`prisma migrate resolve --applied <migration>` before deploying.

## Tests

```bash
npm test   # Vitest + supertest integration tests (needs a reachable PostgreSQL)
```

Tests exercise the API against a real database (auth & RBAC, server-side pricing,
commission/idempotency, anti-overbooking, PDF receipt). They run in CI against a
Postgres service container — see `.github/workflows/ci.yml`.

## Environment variables
See `.env.example`. Notably:
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` — token signing secrets
- `ADMIN_SIGNUP_CODE` — server-side secret required to self-register an admin
  (replaces the old hard-coded, client-side `ADMIN2025BIKE` check)
- `DEFAULT_COMMISSION_RATE` — platform commission rate (default `0.15`)
- `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` / `STRIPE_WEBHOOK_SECRET` /
  `STRIPE_CURRENCY` — Stripe. En dev/test, laisser `STRIPE_SECRET_KEY` vide active le
  mode mock (aucun débit). **En production, la clé est obligatoire** : le serveur refuse
  de démarrer sans elle, sauf `ALLOW_MOCK_PAYMENTS=true` explicite (démo/staging).
- `RESEND_API_KEY` / `EMAIL_FROM` — email. **Leave `RESEND_API_KEY` empty to log
  emails instead of sending** (mock mode).

### Payments (Stripe)

Flow: `POST /payments/:id/intent` (creates/reuses a PaymentIntent) → the frontend
confirms the card via Stripe Elements → `POST /payments/:id/confirm` verifies the
PaymentIntent succeeded and settles the reservation + commission. The
`POST /payments/webhook` endpoint does the same server-side on
`payment_intent.succeeded` for reliability. Settlement is idempotent (single
commission, no double-charge). In mock mode, `/intent` returns `{ mock: true }` and
the client calls `/confirm` directly. For local webhook testing use
`stripe listen --forward-to localhost:4000/api/payments/webhook`.

A cancelled or refunded reservation can no longer be paid (`409`) : the settlement
never resurrects it. The webhook answers 5xx when settlement fails transiently so
Stripe retries, and skips (200 + log) a business refusal that needs a manual refund.

On settlement, a confirmation email with a PDF receipt (generated with pdfkit) is
sent to the cyclist (best-effort; logged in mock mode). The receipt is also
downloadable at `GET /payments/:reservationId/receipt`.

## API overview

| Area | Routes |
|------|--------|
| Auth | `POST /api/auth/signup`, `/login`, `/refresh`, `GET /api/auth/me` |
| Profiles | `GET /api/profiles/:id`, `PATCH /api/profiles/me` |
| Concierges | `GET /api/concierges` (public), `/mine`, `/admin`, `GET/:id`, `POST /`, `PATCH/:id`, `DELETE/:id`, `POST /:id/approve`, `/:id/reject`, `PATCH /:id/capacity`, `GET /:id/availability`, `GET /:id/availability/stream` (SSE), `GET/POST/DELETE /:id/blocks` |
| Reservations | `GET /api/reservations?scope=`, `GET/:id`, `POST /`, `POST /:id/cancel` |
| Payments | `POST /api/payments/:reservationId/intent`, `/confirm`, `/pay` (mock), `/refund` (admin), `GET /:id/receipt`, `POST /api/payments/webhook` |
| Validation | `GET /api/validation/reservation/:id`, `POST /check-in/pin`, `/check-in/qr`, `/check-out` |
| Reviews | `GET /api/reviews`, `/stats`, `/can-review/:id`, `POST /`, `PATCH/:id`, `DELETE/:id` |
| Commissions | `GET /api/commissions?scope=`, `POST /:id/pay`, `POST /pay`, `GET /api/commission-settings`, `GET /commission-settings/history`, `POST /commission-settings` (new version) |
| Admin | `GET /api/admin/stats`, `/users`, `PATCH /users/:id/role` |

## Security notes (fixes carried over from the review)
- **No privilege escalation:** the role is never taken from client-controlled
  metadata. Public signup only grants `cyclist`/`owner`; `admin` requires
  `ADMIN_SIGNUP_CODE` checked server-side.
- **Server-side pricing:** reservation `total_amount` is computed from the
  concierge's rates and booked duration, not sent by the client.
- **Commission ledger** is written server-side on payment using the active rate.
- **Profiles are not world-readable** — only self or admin.
- Passwords are bcrypt-hashed; JWTs are short-lived with refresh rotation.

# Planning & feuille de route — BikeConciergerie

Dernière mise à jour : 2026-07-09

Ce document décrit l'état d'avancement et la feuille de route priorisée. Il fait
suite à la migration Supabase → PostgreSQL (voir `DOCUMENTATION_TECHNIQUE.md`).

## Légende
✅ Fait · 🟡 Partiel · ⏳ À faire · 🔴 Bloquant MVP

---

## Vue d'ensemble des jalons

| Phase | Thème | État | Priorité |
|-------|-------|------|----------|
| P0 | Migration PostgreSQL + sécurité | ✅ Fait | — |
| P1 | Paiement Stripe + reçus + emails | ⏳ | 🔴 P0 |
| P2 | Capacité temps réel + anti-surbooking | ⏳ | Haute |
| P3 | Découverte : géoloc, recherche, filtres | ⏳ | Haute |
| P4 | Uploads photos, plans tarifaires, annulation | ⏳ | Moyenne |
| P5 | Reversements avancés, litiges, reporting | 🟡 | Moyenne |
| PT | Transverse : tests, CI/CD, observabilité | ⏳ | Haute |

---

## P0 — Migration PostgreSQL & sécurité ✅ (terminé)

- ✅ Backend Express + Prisma, schéma SQL porté vers Prisma.
- ✅ Auth JWT maison (bcrypt, access + refresh), middlewares d'autorisation.
- ✅ Routes pour tous les workflows existants.
- ✅ Client API front + réécriture des hooks et pages (fin de `supabase-js`).
- ✅ Correctifs sécurité : escalade de privilèges, prix serveur, commission serveur,
  profils non publics.
- ✅ Vérifié bout-en-bout (backend + navigateur).

---

## P1 — Paiement, reçus & emails 🔴 (prochaine étape)

Bloquant pour la mise en production (aujourd'hui le paiement est simulé).

| Tâche | Détail | Dépend de |
|-------|--------|-----------|
| Intégration Stripe | Payment Intents, confirmation carte, `payment_intent_id` | — |
| Webhooks Stripe | `payment_intent.succeeded` → confirme la réservation & la commission | Stripe |
| Idempotence paiement | Empêcher double paiement / double commission | Stripe |
| Reçus PDF | Génération à la confirmation (lib PDF côté serveur) | Paiement |
| Emails transactionnels | Confirmation, reçu (Resend/SMTP) | Reçus |
| Frais fixes + versioning commission | En plus du taux %, historiser les taux | — |

Point de branchement prêt : `server/src/routes/payments.ts` (`/api/payments/:id/pay`).

---

## P2 — Capacité temps réel & anti-surbooking

| Tâche | Détail |
|-------|--------|
| Décrément capacité | À la confirmation d'une réservation, décrémenter `available_capacity` |
| Vérification à la réservation | Refuser si capacité indisponible sur le créneau |
| Calcul dispo par créneau | Disponibilité en fonction des réservations chevauchantes |
| Temps réel (SSE/WebSocket) | Re-brancher ce que le Realtime Supabase faisait (capacité, approbations) |
| Blocage de créneaux | Fermetures / maintenance côté owner |

---

## P3 — Découverte, recherche & filtres

| Tâche | Détail | API externe |
|-------|--------|-------------|
| Géolocalisation navigateur | Centrage carte sur position, fallback ville | — |
| Recherche d'adresse | Autocomplétion | Mapbox Geocoding |
| Tri par distance / prix | Classement des résultats | Mapbox Geocoding |
| Filtres avancés | Dispo, horaires, équipements, couvert/extérieur | — |
| Token Mapbox via env | Sortir le token de l'UI vers `VITE_MAPBOX_TOKEN` | Mapbox |

---

## P4 — Contenu, tarification & annulation

| Tâche | Détail | API externe |
|-------|--------|-------------|
| Upload photos conciergerie | Stockage objet | S3 / MinIO |
| Plans tarifaires | Horaire (fait), hebdomadaire, mensuel | — |
| Règles d'annulation | 24h gratuit puis frais, modal CGV, horodatage consentement | — |
| Auth téléphone / OTP | Optionnel, post-MVP | Fournisseur SMS |

---

## P5 — Finance avancée, litiges & reporting

| Tâche | Détail |
|-------|--------|
| Reversements automatiques | Déclenchement périodique (hebdo/mensuel), statut échec + retry |
| Exports | CSV/Excel des reversements, bordereaux PDF |
| Litiges | Interface de gestion, arbitrage, remboursements |
| Reporting admin | KPIs, graphiques, export de données |
| Grand-livre | Écritures comptables détaillées, réconciliation |

---

## PT — Transverse (à mener en parallèle)

| Tâche | Détail |
|-------|--------|
| Tests backend | Vitest + supertest sur les routes (auth, RBAC, pricing, commission) |
| Tests e2e | Playwright sur les parcours clés |
| CI GitHub Actions | typecheck + lint + build + tests sur PR (aucune CI aujourd'hui) |
| Migrations Prisma versionnées | Passer de `db push` à `prisma migrate` en prod |
| Observabilité | Logs structurés, gestion d'erreurs, rate limiting sur routes sensibles |
| Durcissement auth | Politique mot de passe, verrouillage, rotation refresh |

---

## Prochaine action recommandée

**Démarrer P1 (Stripe)** : brancher les Payment Intents et le webhook dans
`server/src/routes/payments.ts`, en conservant l'écriture de commission côté serveur
et en ajoutant l'idempotence. Ensuite reçus PDF + emails.

# Plan de mise en œuvre — « Pass & Operations »

**Date** : 2026-11-28 · **Statut** : validé le 2026-11-28, recommandations D1–D8 retenues ·
A1 livré sur `feat/a1-reglages-flags` · **Sources** :
[`CONFIGURATION_APPLICATION.md`](./CONFIGURATION_APPLICATION.md),
[`PROMPTS_CLAUDE_CODE.md`](./PROMPTS_CLAUDE_CODE.md), [`../PLAN_CORRECTION.md`](../PLAN_CORRECTION.md).

## Principes retenus

1. **Lot A sans nouveau flux d'argent** : un pass mensuel = une réservation de 30 jours au
   `monthly_rate` du site (`computeTotal`, `server/src/routes/reservations.ts:87`). Paiement,
   commission, grand-livre, QR et versements existants servent tels quels. Pas de
   renouvellement automatique avant le lot B.
2. **Pas de nouvelle valeur dans l'enum `Role`** : `owner` reste en base (libellé « Host » à
   l'écran) ; operator/employer = `Organization.type` + `OrganizationMember.role`, lus en base
   à chaque requête, jamais dans le token.
3. **Pas de table `Site`** : `concierge_services.org_id` (nullable) rattache un site à une
   organisation. Une seule source pour l'adresse, la capacité et la disponibilité.
4. **Un flag n'existe que s'il masque quelque chose** : le lot A crée `passes` et `hourly`
   (défaut `true` jusqu'au lot B) ; `employer_portal`, `multi_site`, `services` arrivent avec
   leur lot.
5. **Le lot B attend la fin des P1 argent** (P1-9, P1-10, P1-13, P1-14, P1-7b).

## Lot A — Configuration

### A1 · Réglages et flags (prompt 1)

| Élément | Détail |
|---|---|
| Schéma | `PlatformSetting { key @id, value Json, updatedById?, updatedAt }`, migration `platform_settings`. L'historique passe par `audit_logs` (`settings.update`, from/to) : pas de table de versions. |
| Commission | Aucun code : 18 % + 0,50 € = une nouvelle version via `POST /api/commission-settings` (D2). |
| Back (livré) | `server/src/platformSettings.ts` (défauts, schéma zod, `getSettings()`) ; `routes/config.ts` : `GET /api/config` (public, aucun secret) et `PATCH /api/config` (admin ; 400/401/403 ; audit), monté dans `app.ts`. `POST /api/reservations` : palier horaire avec `hourly_enabled` off ⇒ 403. `requireFlag()` reporté au premier endpoint entièrement soumis à un flag. |
| Front (livré) | `src/lib/api.ts` (`getConfig`, `updateConfig`) ; `src/pages/AdminSettings.tsx` (`/admin/settings`, garde admin) ; lien « Réglages » dans `Navigation.tsx` ; `OwnerConciergeForm.tsx` pré-remplit 24,90 €/mois et 6 €/jour à la création (D1). Pas de hook `useConfig` : A2 le créera s'il en a l'usage. |
| Tests (livrés) | `server/test/platform-settings.test.ts` : défauts, 401/403, 400, audit `from`/`to`, flag off ⇒ 403 mais pass 30 j accepté, prix inchangé. Front : `AdminSettings.test.tsx`, `OwnerConciergeForm.test.tsx`. |

### A2 · Accueil et tunnel pass-first (prompt 2, aucun backend)

- `src/components/home/HeroHome.tsx` : CTA « Prendre un pass » → `/pass` ; « Accès ponctuel » en secondaire.
- `src/pages/Pass.tsx` (`/pass`, public) : comparatif mensuel / journée, FAQ (`Accordion`), CTA vers la carte.
- `src/components/ConciergeDetail.tsx` : choix de formule (`RadioGroup`) — pass mensuel (par défaut
  si le site a un `monthly_rate`, fin = début + 30 j), pass journée (24 h), sur mesure. Un pass
  enchaîne sur `/payments` ; le QR suit le paiement. Flag `hourly_enabled` off : le sur-mesure
  reste mais exige 24 h (même seuil que le serveur) plutôt que d'être masqué, sinon les
  réservations à la journée disparaîtraient aussi. Modal : `role="dialog"`, Échap.
- `src/hooks/useConfig.tsx` (react-query, flag absent = actif) ; `Index.tsx` défile vers `#map-section`.
- Tests : `Pass.test.tsx`, `ConciergeDetail.test.tsx`, `HeroHome.test.tsx` ; e2e `e2e/pass.spec.ts`.
- **Livré** sur `feat/a2-pass-first`. Q-7 réglé au passage (`testTimeout: 15000`).

### A3 · Landing employeur et leads (prompt 3)

- Schéma : `EmployerLead { company, siret?, contactName, email, phone?, employees, sites?, message?,
  status (new|contacted|qualified|lost), source, createdAt }`, migration `employer_leads`.
- Back `routes/employerLeads.ts`, un seul montage `/api/employer-leads` : `POST /` (public,
  limiteur dédié ; honeypot ou doublon email + entreprise < 24 h ⇒ 201 sans nouvelle ligne, donc
  pas d'énumération) ; `GET /`, `GET /export.csv`, `PATCH /:id` (admin, audit `lead.status_change`).
  Emails via `email.ts` + `escapeHtml` ; alerte d'équipe vers `LEADS_NOTIFY_EMAIL` (pas un email
  par admin). `csv.ts` neutralise désormais l'injection de formule pour **tous** les exports.
- Offre employeur dans les réglages : `employer_per_employee_price` (3 €), `employer_min_employees` (50).
- Front : `src/pages/Employers.tsx` (`/employeurs`, estimation alimentée par `/api/config`, lien
  depuis `/pass`) ; `src/pages/AdminLeads.tsx` (`/admin/leads`, entrée « Prospects »).
- RGPD : mention d'information sur le formulaire ; purge à 3 ans sans contact (D4), exécutée à
  chaque dépôt et à chaque consultation admin (pas de scheduler).
- **Livré** sur `feat/a3-employeurs`. Reste hors code : compléter la politique de confidentialité
  (`Privacy.tsx`) pour ce traitement, avec relecture juridique et hausse de `TERMS_VERSION`.

## Lot B — B2B MVP (après les P1 argent)

| Étape | Schéma / back | Front | Tests clés |
|---|---|---|---|
| B1 schéma (prompt 4) — **livré** | `Organization`, `OrganizationMember`, `PassPlan`, `Pass`, `Contract`, `Invoice` (migration `b2b_schema`) ; colonnes `concierge_services.org_id?`, `reservations.pass_id?`, `profiles.stripe_customer_id?`. Seed idempotent (`ensurePassPlans` ; organisation démo hors prod). `gdpr.ts` : export, anonymisation, effacement refusé avec un pass en cours. Écarts : `AccessCredential` reporté à C2 (format d'accès décidé là) ; `price` nul = tarif du site (D1) ; pass annuel = 10 × le mensuel du site (décidé le 2026-11-29, calcul en B3) ; organisation `pending` et contrat `draft` par défaut. | — | `b2b-schema.test.ts` : seed rejoué, SetNull/Restrict, unicité des membres, export/effacement |
| B2 RBAC (prompt 5) — **livré** | `middleware/orgRole.ts` (`requireOrgRole`, lecture en base, non-membre ⇒ 404, suspendue ⇒ 403) ; `routes/organizations.ts` : création (`pending`, créateur owner), `GET /me`, file admin + `PATCH /:id/status`, membres (ajout d'un compte existant, rôle, retrait), sites (rattacher une conciergerie qu'on possède, détacher). Écarts : ajout par email d'un compte existant (invitations par jeton en B4) ; `useAuth` / sélecteur d'espace reportés à B4–C1, quand un espace organisation existera. | `/admin/organizations` (validation, suspension) | `organizations.test.ts` : IDOR 404, rôles, auto-promotion refusée, dernier owner, membre retiré en cours de session, suspension, rattachement de sites |
| B3 pass + Billing (prompt 6) — **livré** (B3a back, B3b front) | `passes.ts` + `routes/passes.ts` : `POST /api/passes` (abonnement Stripe `default_incomplete`, `client_secret` ; mock : 1re période payée), `GET /mine`, `POST /:id/cancel` (fin de période, immédiate si impayé). Webhooks `invoice.paid` ⇒ réservation-période réglée par `recordSale` (`settlement.ts`, partagé avec `settleReservation`), idempotente par `reservations.stripe_invoice_id` (migration) ; `invoice.payment_failed` ⇒ `past_due` ; `customer.subscription.deleted` ⇒ `cancelled`. Accès = code de validation de la période (`AccessCredential` en C2). Souscription refusée (409) sur un site complet, place retenue 30 min tant que le pass est `pending` ; paiement abandonné ou impayé repris depuis « Mes pass » (`POST /passes/:id/payment`), demande jamais payée close après 23 h ; limite : capacité non revérifiée au renouvellement. | **B3b livré** : « Mes pass » (`/passes` : statut, période, renouvellement, résiliation confirmée) ; fiche : mensuel et annuel (10 ×) souscrits en abonnement, 1re facture payée par `StripePaymentDialog` ; journée reste une réservation de 24 h ; FAQ `/pass` à jour ; e2e `pass.spec.ts` | `passes.test.ts` (mock), `passes-stripe.test.ts` (SDK simulé : montant, clé d'idempotence, facture rejouée ⇒ 1 commission, renouvellement, impayé, résiliation) |
| B4 portail employeur (prompt 7) | `routes/employer.ts` : import CSV des salariés, invitations (jeton haché, modèle `emailVerification.ts`), budget, factures ; job mensuel (`scheduler.ts`) ⇒ `Invoice` + Stripe Invoice (SEPA) + PDF (`pdf.ts`), TVA 20 %. | `src/pages/employer/*` (`/employer`) | quota, subvention, dépassement, total TVA, accès entre employeurs ⇒ 404 |

## Lot C — Opérations

| Étape | Back | Front | Tests |
|---|---|---|---|
| C1 console opérateur (prompt 8) — **livré** | `routes/operator.ts` : `GET /:id/overview`, `/:id/sites` (paginé), `/:id/sites/:siteId` ; organisation `operator` + `requireOrgRole` ; agrégats sans N+1 ; index `reservations(concierge_id, start_date)` (migration). Écarts : « incidents » = litiges ouverts (pas de table `Incident`) ; « prochains versements » = commissions `pending` ; horaires et type d'accès non modélisés (pas de colonnes) ; occupation rafraîchie toutes les 30 s (interrogation, pas de SSE par site). | `/operator` (indicateurs, sites paginés, choix d'organisation), `/operator/:orgId/sites/:siteId` ; entrée « Console opérateur » (menu hôte) | `operator.test.ts` : agrégats, pagination, périmètre (non-membre, employeur, site étranger ⇒ 404), vide, équipe selon le rôle, **< 300 ms sur 1 000 réservations** ; `OperatorHome.test.tsx` |
| C2 accès hors-ligne (prompt 9) — **livré** (C2a back, C2b front) | `access.ts` + `routes/access.ts` : QR signé **Ed25519** (`{pass, site, exp, kid}`, clés HKDF de `ACCESS_SECRET` ou `JWT_ACCESS_SECRET`) + code TOTP 30 s ; PIN = même code (secret du pass dérivé de la clé du site) ; `POST /api/access/verify` (personnel du site, `occurred_at` pour resynchroniser) ; `GET /api/access/sites/:id/offline` (clé publique, clé PIN du site, pass valides, révoqués) ; révocation sur incident. Table `access_entries`, `passes.access_revoked_at`. **C2b livré** (front) : `/acces` (QR + PIN tournants, présentables sans réseau), `/controle` (paquet du site en cache, Ed25519 + TOTP en WebCrypto, file d'entrées resynchronisée, refus a posteriori listés, coupure sur incident) ; secrets effacés à la déconnexion. | vérificateur PWA : clé publique + liste de révocation en cache | rejeu, expiration, mauvais site, révocation, QR falsifié, habilitation, resynchronisation ; front : `access.test.ts` (vecteurs RFC, refus), `PassAccess.test.tsx`, `AccessCheck.test.tsx` ; e2e `access.spec.ts` (code du navigateur reconnu par le serveur, QR hors ligne resynchronisé) |

## Ordre d'exécution

1. Q-7 (décision) → A1 → A2 → A3 (A3 ne dépend pas de A2) → reversement mensuel si D8.
2. P1-13 → P1-9 → P1-10 → P1-14 → P1-7b (lot 2 du plan de correction).
3. B1 → B2 → B3 → B4.
4. C1 → C2 (C2 suppose B3).

Chaque étape met à jour `docs/DOCUMENTATION_TECHNIQUE.md`, et `CLAUDE.md` quand un invariant
change (flags, organisations, accès).

## Risques

- **Prix calculé deux fois** : le front recopie `computeTotal` (`src/components/ConciergeDetail.tsx:77-89`).
  Si D3 change le prix, renvoyer le devis serveur dans `/availability` et supprimer la copie
  (la moitié de Q-4).
- **QR à usage unique** (`server/src/routes/validation.ts:42`) : un pass de 30 jours n'a qu'un
  check-in ; les entrées répétées ne sont tracées qu'en C2.
- **Dépassement** : un pass rendu un jour en retard ajoute 24 × `hourly_rate` à `total_amount`
  sans l'encaisser (P1-8, `validation.ts:138`).
- **Pass annuel** : 249 € n'est pas exprimable (`ceil(365/30)` × mensuel = 13 mois) ⇒ lot B (`PassPlan`).
- **Scheduler mono-instance** pour la facturation mensuelle, comme pour les versements.

## Décisions produit à valider

| # | Question | Recommandation |
|---|---|---|
| D1 | Prix du pass : tarif du site (`monthly_rate`) ou prix plateforme unique de 24,90 € ? | Tarif du site ; 24,90 € proposé par défaut dans le formulaire owner |
| D2 | Commission 18 % + 0,90 € dès maintenant ? | Oui, par une nouvelle version de `commission_settings` — **révisé le 2026-12-09 : 18 % + 0,50 €** (0,90 € pesait 36 % d'une réservation de 5 €) |
| D3 | Minimum 5 € / 2 h sur l'accès ponctuel ? | Plus tard : change le prix et oblige à supprimer la copie front |
| D4 | Durée de conservation des leads ? | 3 ans sans contact (repère CNIL pour la prospection), à confirmer |
| D5 | Revenu des pass : une réservation-période par facture payée, ou commission sans réservation ? | Réservation-période : `Commission` reste 1-1 et les versements ne changent pas |
| D6 | Flux d'argent employeur → plateforme → host pour un pass à 0 € pour le salarié ? | À trancher avant B4, avec les contrats |
| D7 | Factures B2B : Stripe Invoice suffit-il face à la facturation électronique ? | Faire valider par l'expert-comptable avant B4 |
| D8 | Reversement mensuel avec seuil de 50 € ? | Étape séparée après A1, relue par un humain (touche `runPayouts`) |

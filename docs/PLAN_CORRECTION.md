# Plan de correction — BikeConciergerie

**Ouvert le** : 2026-11-19 · **Source** : [`POINT_FONCTIONNEL.md`](./POINT_FONCTIONNEL.md)
**Règle de travail** : un lot = un correctif testé ; la CI doit rester verte ; toute
modification d'un invariant met à jour `CLAUDE.md` dans le même lot.

Légende : ✅ fait · 🟡 partiel · ⏳ à faire · 🧭 décision produit requise.

## Lot 1 — P0, avant pilote (fait le 2026-11-19)

| # | Correctif | État | Preuve / test |
|---|---|---|---|
| P0-1 | **Mock Stripe interdit en production.** Le serveur refuse de démarrer sans `STRIPE_SECRET_KEY`, sauf `ALLOW_MOCK_PAYMENTS=true` explicite (démo/staging), ni avec une clé Stripe sans `STRIPE_WEBHOOK_SECRET` (`whsec_…`). | ✅ | `server/src/env.ts` (`assertProductionPayments`), `server/test/env-secrets.test.ts` |
| P0-2 | **Refresh token retiré du corps JSON.** Il ne circule plus que par le cookie `httpOnly` `bsc_refresh`. | ✅ | `server/src/routes/auth.ts` (`buildAuthSession`), `auth.test.ts`, `auth-cookie.test.ts`, `auth-hardening.test.ts`, `password-reset.test.ts` |
| P0-3 | **Email du cycliste retiré des avis publics.** | ✅ | `server/src/serializers.ts`, `server/test/reviews-privacy.test.ts` |
| P0-4 | **Versement idempotent.** Claim atomique `pending/failed → processing`, clé d'idempotence Stripe `payout_<id>`, `stripe_transfer_id` persisté avant finalisation, reprise d'un `processing` bloqué (10 min). | ✅ | `server/src/payouts.ts`, migration `payout_stripe_transfer`, `server/test/payouts.test.ts` |
| P0-5 | **Génération des lots sans course.** Rapprochement par `updateMany` gardé (`payoutId IS NULL`), suppression du lot vide, montant recalculé depuis les commissions réellement rattachées. | ✅ | `server/src/payouts.ts`, test de concurrence dans `payouts.test.ts` |

## Lot 2 — P1, avant ouverture (en cours)

| # | Correctif | État | Notes |
|---|---|---|---|
| P1-6 | **Refus de payer une réservation annulée/remboursée** (`/intent`, `/confirm`, `/pay`) et settlement idempotent conservé. | ✅ | `server/src/routes/payments.ts`, `server/test/payment-guards.test.ts` |
| P1-7 | **Webhook : ne plus avaler les échecs.** Erreur transitoire ⇒ 500 (Stripe rejoue) ; refus métier (résa annulée) ⇒ 200 + log, remboursement manuel. | ✅ | `server/src/routes/payments.ts` |
| P1-7b | **Synchroniser les remboursements faits hors API** (`charge.refunded`, `charge.dispute.created`). | ✅ | Décisions : remboursement Stripe au **prorata** ; contestation = **gel + alerte** (perdue ⇒ remboursement écrit). `server/src/stripeSync.ts`, `server/test/stripe-sync.test.ts` (SDK simulé : rejeu, marque, ancien remboursement, gel, perte). |
| P1-8 | **Surcoût de dépassement** : soit l'encaisser (intent + commission + grand-livre), soit le sortir du montant facturé. | ✅ | **Encaissé à part** : le check-out ne touche jamais `total_amount` ; après 15 min de tolérance, l'heure entamée est due au tarif horaire, plafonnée (1 jour, 7 au-delà de 24 h réservées), jamais sur un pass. Paiement séparé (`/payments/:id/overstay/*`), vente écrite une fois par `settleOverstay` → `recordSale` (commission `overstay_reservation_id`, grand-livre `OVS-…`), reçu distinct, abandon tracé par l'hôte ; `server/src/overstay.ts`, `server/test/overstay.test.ts`. **Suite livrée** : relances automatiques d'un impayé à 3 et 10 jours (`sendOverstayReminders`, sans blocage de compte), remboursement total ou partiel par un admin (`refundOverstay` → `recordRefund({ sale: 'overstay' })`, part hôte reprise avant), remboursements et contestations faits dans Stripe sur le paiement du dépassement routés vers cette vente (`stripeSync.ts`), suivi admin (`GET /admin/overstays`) ; `server/test/overstay-recovery.test.ts`. **Recouvrement livré** ([DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) §7.1) : la relance de J+10 vaut mise en demeure ; 8 jours après, plus de nouvelle réservation ni de nouveau pass (`assertNoOverstayRestriction`) jusqu'au paiement ; suivi manuel dès 50 € ; abandon à la prescription de 2 ans (`writeOffPrescribedOverstays`) ; `server/test/recovery-sanctions.test.ts`. |
| P1-9 | **Annulation à 100 % de frais** : écrire `cancellation_fee` et solder la commission (aujourd'hui aucune écriture, owner payé en entier). | ✅ | Décision : frais partagés **au prorata** (l'hôte garde sa part nette, la part plateforme passe en `cancellation_fee`), une seule règle de 0 à 100 %. `server/src/refunds.ts` (`recordRefund`), `server/test/cancellation-refunds.test.ts`. |
| P1-10 | **Statut de remboursement partiel** : écrire `partially_refunded` sur annulation partielle, garder le reçu lisible, autoriser l'arbitrage d'un litige partiel (ou l'interdire franchement). | ✅ | Arbitrage **autorisé** sur le reste payé ; reçu PDF avec « Remboursé / Net payé » ; annulation et remboursement admin d'une réservation `partially_refunded`. `cancellation-refunds.test.ts`, `pricing-cancellation.test.ts`, `Receipt.test.tsx`. |
| P1-11 | **Expiration des réservations `pending`** (TTL 15–30 min) + annulation/no-show côté owner. | ✅ | Expiration **livrée** : 30 min (`PENDING_RESERVATION_TTL_MINUTES`), `server/src/reservationExpiry.ts`, `server/test/reservation-expiry.test.ts`. Annulation par l'hôte **livrée** (`POST /reservations/:id/owner-cancel`, remboursement intégral commission comprise) et non-présentation **livrée** (`POST /reservations/:id/no-show`, grâce 2 h / 24 h, frais plafonnés, solde remboursé) : `server/src/routes/reservations.ts`, `server/test/host-decisions.test.ts`, `host-decisions-stripe.test.ts` ; CGU §7. Boutons **livrés** dans l'agenda de l'hôte (`src/pages/OwnerAgenda.tsx`, `src/components/HostDecisionDialog.tsx`, règles d'affichage `src/lib/hostDecisions.ts`). Pénalité de l'hôte **livrée** (`server/src/penalties.ts`, `routes/penalties.ts`, `server/test/host-penalty.test.ts`) : barème dans les réglages plateforme, compensée sur les versements, remise admin tracée. Recouvrement **livré** (§7.2) : facture après 60 jours sans versement ou à la fermeture du compte, paiement en ligne (`server/src/penaltyRecovery.ts`), mise en demeure à l'échéance et blocage des nouveaux sites ; annulations répétées **livrées** (§7.3, `server/src/sanctions.ts`) : avertissement automatique, procédure et suspension décidées par un admin. Deux tentatives de contact tracées **livrées** (`POST /reservations/:id/contact-attempts`, exigées par `/no-show` ; bouton « Tenter de joindre » dans l'agenda, `ContactAttemptDialog.tsx`) et réduction des frais si la place est relouée **livrée** (`server/src/noShow.ts`, `creditNoShowRelets` : relocation payée après le constat, site complet sur le créneau, crédit au prorata plafonné aux frais, remboursement par `recordRefund`) : `server/test/no-show.test.ts` ([DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) §2.2-2.3). |
| P1-12 | **Re-validation après modification matérielle** d'une fiche approuvée (adresse, tarifs, photos). | ✅ | Nom, description, adresse, coordonnées, photos ou tarifs modifiés par l'hôte ⇒ fiche `pending`, hors ligne jusqu'à réapprobation ; capacité, équipements, annulation et mise hors ligne sans relecture ; un admin modifie sans relecture. `server/src/routes/concierges.ts` (`REVALIDATED_FIELDS`), `server/test/concierge-revalidation.test.ts`. |
| P1-13 | **Retirer les routes « marquer une commission payée »** (sans virement ni écriture) et le hook mort. | ✅ | `commissions.ts`, `useCommissions.tsx`, `api.ts` ; `server/test/commissions-settlement.test.ts` (routes 404, lot annulé repris par le suivant). |
| P1-14 | **Clawback réel** : reversal Stripe ou créance explicite quand une commission déjà versée est remboursée. | ✅ | Décision : **reversal Stripe** du transfert du lot, avant le remboursement, idempotent ; refus ⇒ 409 sans rien émettre. Le litige n'est plus bloqué après versement. `refunds.ts` (`clawbackOwnerShare`), `server/test/clawback.test.ts` (SDK simulé), `disputes.test.ts`. |
| P1-15 | **RGPD** : retirer `calendarSecret` de l'export, effacer `special_requests`, `disputes.reason/resolution`, les PII d'`audit_logs`; documenter les durées. | ✅ | `server/src/gdpr.ts` (export sans secret iCal ; effacement des textes libres, IP et email du journal d'audit ; refus sous litige ouvert), `server/test/gdpr.test.ts` ; durées réelles dans `docs/RELECTURE_JURIDIQUE.md` §3. Purges par ancienneté : `server/src/retention.ts` (jetons expirés supprimés ; passages et IP/email d'audit selon `ACCESS_ENTRY_RETENTION_DAYS` / `AUDIT_PERSONAL_DATA_RETENTION_DAYS`, `retention.test.ts`). Reste hors code : fixer ces durées (D5). |
| P1-16 | **2FA** : échecs comptés dans le verrouillage, anti-rejeu du pas TOTP, mot de passe exigé pour activer/désactiver, révocation des autres sessions. | ✅ | `routes/auth.ts`, `auth/mfa.ts` (`consumeTotp`), migration `user_last_totp_step` ; `refreshTokens.ts` : seul un jeton déjà tourné révoque la famille ; `server/test/mfa.test.ts`. |

## Lot 3 — Qualité et documentation

| # | Sujet | État |
|---|---|---|
| Q-1 | Tests de concurrence (`/confirm` simultané, `runPayouts` concurrent, double `processPayout`) | ✅ `server/test/concurrency.test.ts` : dernière place disputée (201 + 409), réservations simultanées avec de la place (toutes acceptées), double `/confirm` (une commission, un jeu d'écritures), double `processPayout` (un versement). Deux défauts corrigés au passage : un conflit de sérialisation (P2034) sur `POST /reservations` est rejoué (3 essais) au lieu de répondre 400 ; le perdant d'un double règlement (P2002 sur la commission) rend la réservation réglée au lieu de 409. |
| Q-2 | Tests de la branche Stripe réelle (SDK mocké : intent, refund, transfer, webhook) | ✅ `server/test/payments-stripe.test.ts` : intent au montant serveur et clé d'idempotence, réutilisation / recréation, `/confirm` refusé (402) tant que Stripe ne dit pas `succeeded`, webhook à signature vérifiée par le vrai SDK (signature forgée ⇒ 400, rejeu sans double écriture, réservation annulée jamais ressuscitée), virement d'un lot (clé `payout_<id>`, refus Stripe ⇒ `failed` puis reprise avec la même clé, virement déjà fait jamais refait). Remboursements, reprises et contestations : `stripe-sync`, `clawback`, `host-decisions-stripe`. |
| Q-3 | Rafraîchir `DOCUMENTATION_FONCTIONNELLE.md` (§7 et §8 périmés), README, compteurs du `PLANNING.md` | ✅ lot 1 (voir ces fichiers) |
| Q-4 | Factoriser les gardes de rôle front (`ProtectedRoute`) et le calcul de prix partagé | ✅ Prix : `server/src/pricing.ts` ↔ `src/lib/pricing.ts` (test de parité). Gardes : `components/ProtectedRoute.tsx`, montée sur chaque route réservée d'`App.tsx` ; `ProtectedRoute.test.tsx` vérifie que toute route `/admin*` et `/owner*` exige son rôle, et que `/acces` et `/controle` (hors ligne) restent ouverts. Les contrôles des pages restent en seconde ligne. |
| Q-5 | Accessibilité : `lang="fr"`, modale de réservation (`role="dialog"`, focus, Échap), étoiles et badges clavier | ✅ `lang="fr"` ; la fiche prend le focus à l'ouverture, le garde (Tab / Maj+Tab) et le rend à la fermeture ; note d'avis en groupe radio nommé, utilisable aux flèches ; filtres d'équipements en vrais boutons (`aria-pressed`) ; notes affichées avec un équivalent texte. Reste hors périmètre : audit complet (contrastes, lecteur d'écran réel). |
| Q-6 | Épingler `TZ=UTC` pour les tests front : `OwnerCommissions` attend un format `fr-FR` calculé en UTC et échoue sur un poste en Africa/Lagos. | ✅ `vitest.config.ts` (`process.env.TZ = "UTC"`) |
| Q-7 | Tests front instables en local : 7 à 30 dépassements du délai de 5 s selon les passages (même avec `--maxWorkers=4`) ; chaque fichier fautif passe isolé. Cause : le premier test de chaque fichier paie le démarrage (jsdom, Radix, user-event), jusqu'à ~6 s. | ✅ `vitest.config.ts` (`testTimeout: 15000`, le backend fixe déjà 30 s) |
| Q-8 | Effacement d'un hôte : la fiche gardait nom, adresse et photos | ✅ Fiche fermée et anonymisée, photos supprimées du stockage (local ou S3), 410 sur les routes publiques et en écriture, site d'organisation transféré à un autre owner, identité légale gardée à part (6 mois / 10 ans, accès admin tracé). `server/src/gdpr.ts`, `storage.ts` (`deleteImage`), migration `host_erasure`, `server/test/host-erasure.test.ts`. |
| Q-9 | Non-présentation : constat sans preuve, barème complet par défaut | ✅ Photo **facultative** de l'emplacement vide (multipart, JPEG/PNG, 5 Mo, ré-encodée sans EXIF) avec attestation « ni personne, ni plaque, ni vélo d'un tiers » ; sans photo, frais plafonnés à la première heure / au premier jour. Stockage **privé** (`EVIDENCE_DIR` hors de `/uploads`, ou bucket `EVIDENCE_S3_BUCKET`), lecture `GET /reservations/:id/no-show-photo` (hôte du site ou admin, `no-store`), purge 30 jours après le constat ou la clôture d'un litige (`purgeNoShowPhotos`, tâche quotidienne). Aucune décision automatique. `server/src/evidence.ts`, `routes/reservations.ts`, `retention.ts`, migration `no_show_photo`, `server/test/no-show-photo.test.ts` ; CGU 2026-12-05.1. |
| Q-10 | QR d'accès illisible sur iPhone : Safari n'a pas `BarcodeDetector`, seul chemin de scan | ✅ Le QR de « Mon accès » encode un **lien** `<origine>/controle#qr=<jeton>` (`buildQrUrl`) : l'appareil photo de n'importe quel téléphone l'ouvre. `/controle` lit le fragment, le retire de l'adresse (pas de renvoi au rechargement), sélectionne le site du pass et vérifie aussitôt, en ligne ou hors ligne ; un lien collé est accepté (`parseQrInput` : jeton brut, `#qr=`, `?qr=`). Non connecté sans paquet : `/auth` puis retour au lien (`returnPath`, chemins internes seulement). Aucune bibliothèque de scan, PIN inchangé. `src/lib/access.ts`, `PassAccess.tsx`, `AccessCheck.tsx`, `Auth.tsx`, `src/lib/returnPath.ts` ; tests `access.test.ts`, `AccessCheck.test.tsx`, `PassAccess.test.tsx`, `Auth.test.tsx`, e2e `access.spec.ts`. |
| Q-11 | Connexion par SMS inscrite au planning (R5) sans décision de sécurité | ✅ Décision 4 : *« Login SMS différé ; le SMS ne servira qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique ; email + TOTP restent la référence. »* Aucun code, dépendance, route ni champ ajoutés ; aucun parcours ne promet de code SMS (le canal « SMS » du constat de non-présentation est une déclaration de l'hôte). Garde-fou `src/lib/noSmsLogin.test.ts`. `docs/business/DECISIONS_JURIDIQUES.md` §9. |

## Lot A — Argent, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| A-1 | `DELETE /concierges/:id` supprimait physiquement la fiche : réservations payées, commissions, pénalités de l'hôte, litiges et avis partaient en cascade (une pénalité due s'effaçait avec le site) | ✅ Refus (409) sous réservation à venir/en cours, pass en cours ou litige ouvert ; avec historique, fiche **fermée** (`closeSite`, 410) ; sans, supprimée. Base : `reservations.concierge_id` en `ON DELETE RESTRICT` (migration `reservation_site_restrict`). `server/test/lot-a-money.test.ts` |
| A-2 | Une période de pass (payée par la facture de l'abonnement, sans PaymentIntent) se « remboursait » au grand-livre sans que Stripe ne rende rien (annulation, annulation hôte avec pénalité, remboursement admin, litige) | ✅ 409 partout (`assertNotPassPeriod`) ; front : plus de bouton « Annuler » (cycliste, hôte), « Gérer mon pass » à la place |
| A-3 | Double clic ou requêtes simultanées : deux remboursements Stripe (sans clé d'idempotence), commission et grand-livre désaccordés | ✅ `refundReservation` : verrou par réservation, relecture, clé d'idempotence dérivée de l'état, écriture dans la même transaction ; le second reçoit 409. Annulation, décision de l'hôte, remboursement admin, litige, place relouée |
| A-4 | Annuler une réservation `pending` laissait son paiement Stripe ouvert ; le règlement pouvait ressusciter une réservation annulée entre-temps | ✅ PaymentIntent annulé d'abord (en cours ⇒ 409) ; règlement par passage conditionnel ; paiement abouti sur une réservation annulée jamais réglée ⇒ rendu en entier par le webhook (`refundOrphanPayment`, alerte admins) |
| A-5 | Remboursements et contestations des factures de pass ignorés par la synchronisation Stripe | ✅ Période retrouvée par `invoicePayments` → `stripe_invoice_id` |
| A-6 | Remboursement ou contestation Stripe pendant un versement `processing` : la commission changeait sous un virement en cours | ✅ Erreur transitoire ⇒ webhook 5xx ⇒ Stripe rejoue après le versement |
| A-7 | Remboursement Stripe abouti puis écriture locale échouée : écart invisible | ✅ Clé d'idempotence stable : un nouvel essai retombe sur le même remboursement et l'écrit |

## Lot B — Sécurité, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| B-1 | Organisations : n'importe quel owner/manager ajoutait un compte par son email, sans son accord, et apprenait si le compte existait et son nom | ✅ Invitations (`organization_invitations`) : réponse identique qu'un compte existe ou non, acceptation par la personne (email vérifié), refus, retrait, expiration 14 j ; organisation validée seulement (pas de relais d'emails) ; carte « Invitations reçues » sur le profil. `POST /:id/members` supprimé |
| B-2 | Les vérifications de mot de passe d'un utilisateur connecté (changement de mot de passe, 2FA, suppression du compte) et le code 2FA à la désactivation ne comptaient pas dans le verrouillage | ✅ `auth/lockout.ts` (`assertCurrentPassword`, `assertFactor`) : même compteur, 423 |
| B-3 | Un code de secours 2FA pouvait servir deux fois sous des requêtes simultanées | ✅ Prise atomique (`updateMany … usedAt: null`) |
| B-4 | `/metrics` ouvert si `METRICS_TOKEN` vide, y compris en production | ✅ 404 en production sans jeton ; comparaison à temps constant |
| B-5 | CSP de production autorisant `http://localhost:4000` | ✅ `connect-src` = origine de `VITE_API_URL` (plugin `vite.config.ts`) ; localhost en dev seulement |
| B-6 | Photos d'une fiche : URL externe acceptée (pistage des visiteurs, contenu changé après modération) | ✅ Seules les références du stockage de l'application, 8 au plus |
| B-7 | RGPD : IP de création des refresh tokens conservée après l'effacement | ✅ Sessions supprimées à l'anonymisation |

Tests : `server/test/lot-b-security.test.ts`, `src/components/OrganizationInvitationsCard.test.tsx`, `src/lib/cspMeta.test.ts`.

## Lot C — Front, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| C-1 | Agenda de l'hôte : en changeant vite de site, la réponse du site quitté pouvait arriver après et afficher son planning et son lien iCal | ✅ Compteur de requête dans `OwnerAgenda.tsx` : une réponse périmée est ignorée ; le lien iCal régénéré n'est appliqué que si le site est encore sélectionné |
| C-2 | Lien d'évitement « Aller au contenu » cassé sur 19 pages (`<main>` sans `id="contenu"`) | ✅ Toutes les pages ; garde `src/pages/mainLandmark.test.ts` |
| C-3 | Listes admin non bornées (commissions, utilisateurs, lots de reversement) et totaux sommés côté client | ✅ `GET /commissions/admin`, `GET /admin/users` (`q`, `role`), `GET /payouts` paginés (100 max) ; totaux, effectifs et reste à verser calculés en base ; recherche admin avec délai de frappe |
| C-4 | `AdminSettings` : erreur de chargement sans « Réessayer » | ✅ |
| C-5 | Code de dépôt (et reçu) masqués après un remboursement partiel, check-in refusé (« pas payée ») | ✅ `partially_refunded` ouvre le dépôt, front (`allowsDeposit`) et serveur (`validation.ts`) ; `refunded` reste refusé (409) |
| C-6 | Montants « 12.5€ » (toast d'annulation, dépassement, tarifs des fiches) | ✅ `formatMoney` (« 12,50 € ») |
| C-7 | Minuteurs non nettoyés (copie d'un code, relectures après paiement d'un pass, délai du contrôle d'accès) | ✅ Annulés au démontage / dès la réponse |

Tests : `server/test/lot-c-pagination.test.ts`, `server/test/validation-checkin.test.ts`, `src/pages/OwnerAgenda.test.tsx`, `src/pages/mainLandmark.test.ts`, `src/components/PayoutBatches.test.tsx`, `src/hooks/useReservations.test.tsx`, `src/components/shared/CodeBlock.test.tsx` et les tests des pages admin.

`GET /commissions?scope=admin` (non paginé), resté servi après ce lot, est retiré au lot D.

## Lot D — Dette, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| D-1 | 28 composants shadcn générés jamais importés (sidebar, carousel, chart, command, drawer, form, menubar…) | ✅ Supprimés ; garde `src/components/ui/unusedUi.test.ts` |
| D-2 | 24 dépendances npm front sans usage (14 `@radix-ui/*`, `react-hook-form`, `@hookform/resolvers`, `cmdk`, `embla-carousel-react`, `input-otp`, `next-themes`, `react-resizable-panels`, `sonner`, `vaul`, `@tailwindcss/typography` hors config) | ✅ Désinstallées (30 paquets en moins dans le lockfile) ; second `Toaster` (sonner) jamais appelé, retiré d'`App.tsx` |
| D-3 | `GET /commissions?scope=owner\|admin` : liste non bornée, plus appelée par le front | ✅ Retirée ; `/commissions/mine` et `/commissions/admin` (filtre `reservation_id` ajouté) la remplacent, tests migrés |

Serveur : aucune dépendance inutilisée (types et outils seulement). Aucune nouvelle dépendance.

## Lot E — Prêt pour la production, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| E-1 | Sans `NODE_ENV`, le serveur tournait en `development` : secrets faibles, paiement simulé, inscription admin et `/metrics` ouverts en silence | ✅ Le serveur compilé refuse de démarrer sans `NODE_ENV` (`resolveNodeEnv`, `env.ts`) ; valeur inconnue refusée ; `NODE_ENV` dans `.env.example` et l'unité systemd |
| E-2 | Seed : admin `admin@bikeconciergerie.com` / `ChangeMe123!` créé en production si `SEED_ADMIN_*` absents, seed rejoué à chaque déploiement | ✅ `seedAdmin.ts` : en production, identifiants fournis et mot de passe solide (≥ 12, politique, ≠ démo), sinon l'admin existant est gardé, échec s'il n'y en a aucun |
| E-3 | Failles connues en production : `proxy-addr` (critique, IP usurpée ⇒ limitation par IP), `body-parser`, `sharp`, `zod`, `@grpc/grpc-js`, `instrumentation-http` ; front `react-router`, `vite`… | ✅ Mises à jour (zod 4 des deux côtés, OpenTelemetry 0.222) ; `npm audit --omit=dev --audit-level=high` en CI (0 faille) ; Dependabot hebdomadaire |
| E-4 | Tâches en `setInterval` sans passage au démarrage : un déploiement par jour empêchait toute purge RGPD quotidienne | ✅ `scheduleJob` (`scheduler.ts`) : premier passage 5–60 s après le démarrage (pas pour les versements), jamais deux passages simultanés, `stopSchedulers` attend le passage en cours |
| E-5 | Sans `RESEND_API_KEY`, emails seulement journalisés en production ; une mise en demeure était datée même si l'email échouait | ✅ `assertProductionEmail` (clé et expéditeur vérifié, `ALLOW_MOCK_EMAILS` pour une démo) ; `sendEmail` renvoie `true` seulement si l'email est parti ; mise en demeure (dépassement, pénalité) rendue et refaite au passage suivant sinon |
| E-6 | `REMINDER_INTERVAL_MS=0` par défaut coupait relances de dépassement, recouvrement des pénalités, prescription | ✅ 1 h par défaut ; avertissement au démarrage en production s'il vaut 0 |
| E-7 | Arrêt : les flux SSE empêchaient `server.close`, sortie forcée `exit(1)` à chaque redéploiement ; pas de gestion des erreurs non rattrapées | ✅ Flux suivis et fermés (`trackStream`/`closeStreams`, `events.ts`), tâches attendues, `unhandledRejection`/`uncaughtException` journalisées puis arrêt propre (code 1) |
| E-8 | `CORS_ORIGIN` / `APP_URL` retombaient sur `http://localhost:8080` en production (liens des emails, retours Stripe) | ✅ `assertProductionUrls` : https public obligatoire |
| E-9 | `npm start` lançait `dist/index.js`, absent (le build produit `dist/src/index.js`) ; Node non épinglé ; second lockfile `bun.lock` | ✅ `start` corrigé, `seed:prod` (seed compilé) ; `engines` + `.nvmrc` (Node 24) ; `bun.lock` supprimé |

Restent hors lot : `glob`/`minimatch` (outillage de build seulement, correctif non rétrocompatible), `multer` 2.x
(aucune faille signalée), Dockerfile. Aucune nouvelle dépendance.

## Lot F — Intégrité de l'argent et des réservations, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| F-1 | Annulation, non-présentation et dépassement lisaient les tarifs et la politique **actuels** de la fiche : un hôte qui durcissait sa politique après paiement changeait le remboursement d'une réservation déjà conclue | ✅ Conditions figées sur la réservation (`booked_hourly_rate`, `booked_daily_rate`, `booked_cancellation_cutoff_hours`, `booked_cancellation_fee_rate`, migration avec reprise des lignes existantes) ; `bookingTerms.ts` (serveur) les applique, `src/lib/bookingTerms.ts` les affiche |
| F-2 | L'effacement d'un hôte vidait `stripe_account_id` alors que des commissions ou un lot restaient à verser (argent bloqué) ; un cycliste s'effaçait avec un dépassement impayé | ✅ `anonymizeUser` refuse (409) : commission `pending`/`on_hold` à verser ou lot `pending`/`processing`/`failed`, dépassement `pending` |
| F-3 | Facture de pass payée après résiliation ou expiration : vente et période écrites, mais aucun accès (pass terminé) | ✅ `onInvoicePaid` → `refundOrphanPassInvoice` (`stripeSync.ts`) : remboursement intégral (clé `pass_orphan_<facture>`, `APP_REFUND_METADATA`), ni période ni vente, audit `pass.orphan_refund` (une fois par facture), admins alertés ; une facture en retard d'une période couverte s'écrit normalement |
| F-4 | Check-in non conditionnel : une annulation ou un remboursement concurrent laissait un vélo « en cours » sur une réservation remboursée ; deux check-out écrivaient deux fois | ✅ Check-in sous le verrou de la réservation (`lockReservation`), code pris par passage conditionnel (`is_validated = false`), réservation `confirmed` et payée exigée, sinon 409 ; check-out conditionnel (`in_progress`) |
| F-5 | Deux litiges ouverts possibles sur une réservation (envois simultanés) ; un rejet pouvait écraser un arbitrage concurrent | ✅ Index unique partiel `disputes(reservation_id) WHERE status = 'open'` (P2002 ⇒ 409) ; rejet par passage conditionnel, arbitrage sous verrou de la ligne du litige ; litige déjà tranché ⇒ 409 |

## Lot G — Sécurité et RGPD, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| G-1 | Inscription push : toute URL acceptée (`http://`, IP internes, métadonnées du cloud), sans limite d'appareils — le serveur envoyait des requêtes signées où l'on voulait (SSRF, amplification) | ✅ `isAllowedPushEndpoint` (`push.ts`) : https, sans port ni identifiants, hôte d'un service de notification (FCM, Mozilla, Apple, Windows) ; vérifié à l'inscription (400) **et** à l'envoi ; 10 appareils au plus par compte (les plus anciens retirés) |
| G-2 | Effacement : le motif libre d'un remboursement admin (`payment.refund`) restait au journal d'audit | ✅ Ajouté à la purge des motifs (`gdpr.ts`), la ligne reste |
| G-3 | Fiche publique : `owner_id`, `approved_by` (id d'un admin) et `rejection_reason` exposés à tous, y compris dans les réservations | ✅ Réservés à `serializeConciergeForHost` (hôte, admin) ; réponses des routes hôte/admin passées au sérialiseur hôte |
| G-5 | Listes publiques et exports sans borne ; export des prospects (données personnelles) non tracé | ✅ `GET /reviews` paginé (`limit` ≤ 100, 50 par défaut ; la fiche dit « les N plus récents sur M ») ; `GET /concierges` plafonné à 2 000 ; exports CSV commissions, versements et grand-livre refusés (413) au-delà de 20 000 lignes, jamais tronqués ; `lead.export` au journal |

Non retenu ici : avis d'un site fermé encore servis (choix de la Décision 1, testé dans `host-erasure`) ; clé PIN de site remise au personnel (`site_pin_key`, traitée au Lot K) ; pénalité d'annulation hôte calculée sur `total_amount` après un remboursement partiel (argent, à traiter avec le lot suivant si validé).

## Lot H — Front robuste, revue du 2026-12-06

| # | Défaut | État |
|---|---|---|
| H-1 | Formulaire de fiche en modification : un échec de chargement affichait un formulaire **vide** ; l'enregistrer effaçait photos, description, équipements et tarifs | ✅ `OwnerConciergeForm` : erreur + « Réessayer », formulaire non rendu tant que la fiche n'est pas relue |
| H-2 | Échec de chargement lu comme une liste vide : sanctions (« Aucun site à suivre »), blocages (« Aucun blocage », l'hôte redéclarait), compte de versement (« Configurez… » sur un compte prêt) | ✅ `AdminSanctionsCard`, `CapacityBlocks`, `PayoutAccountCard` : `ErrorState` + « Réessayer » |
| H-3 | Listes filtrées/paginées sans garde de réponse périmée : un onglet, une page ou une organisation quittés écrasaient la vue affichée | ✅ `useStaleGuard` (`hooks/useStaleGuard.ts`) dans OperatorHome (vide aussi les chiffres au changement d'organisation), AdminConcierges, AdminDisputes, AdminLedger, AdminAudit, AdminReports, AdminLeads, AdminOrganizations, Disputes, HostPenaltiesCard |
| H-4 | « Reste dû » des pénalités sommé sur une liste plafonnée à 200 (admin : toutes les pénalités) | ✅ `GET /penalties` paginé `{ penalties, total, limit, offset, due_total }` (50 par défaut, 200 au plus) ; `due_total` calculé en base (montants `pending` − parts compensées), indépendant de la page et du filtre ; carte paginée (`ListPager`) |
| H-5 | `GET /reservations` plafonné à 500 sans signal : « Total réservations » de la fiche hôte bloqué à 500, onglets tronqués, agenda sous-estimé sur un site chargé | ✅ `GET /reservations/counts` (mêmes filtres que la liste, `{ total, by_status, limit }` en base) ; fiche hôte : réservations actives chargées à part, totaux et onglets lus sur les comptes, « les N plus récentes sur M » ; agenda : annulées non chargées, « Agenda incomplet » quand la liste est tronquée |
| H-6 | Montants hors `formatMoney` (« 12.5 € », « 12.50 € », « 2€/h ») | ✅ Fiche (prix estimé, pass journée), arbitrage d'un litige, bulle de la carte |
| H-7 | Échap fermait toute la fiche pendant le paiement (et démontait l'étape de paiement) | ✅ Écoute d'Échap retirée tant qu'un paiement est ouvert |
| H-8 | Accessibilité : pas de `h1` sur le code de validation ni sur la fiche hôte ; bouton « Supprimer la photo » invisible au clavier et au toucher | ✅ `CardTitle as="h1"` ; bouton visible sans survol possible, au focus et au toucher |
| H-9 | Disponibilités : les places du créneau précédent restaient affichées (carte, filtre « disponibles ») jusqu'à la réponse du nouveau | ✅ `useAvailabilities` efface les décomptes quand le créneau change (pas quand seuls des sites s'ajoutent) |

Listes cyclistes (`Reservations`, `Payments`, `Disputes`) au-delà de 500 réservations : traitées au Lot J.

## Lot I — Base de la pénalité de l'hôte après un remboursement partiel

| # | Défaut | État |
|---|---|---|
| I-1 | L'hôte qui annulait une réservation déjà remboursée en partie (geste, litige) payait une pénalité calculée sur le montant **initial**, alors que le cycliste n'était remboursé que du reste | ✅ `owner-cancel` : pénalité = `hostPenaltyAmount(acquiredAmount(r))`, calculée sur l'état relu **sous le verrou** du remboursement (`refundAndClose`, même transaction que `recordRefund` et `recordHostPenalty`) |
| I-2 | L'agenda de l'hôte estimait la pénalité sur `total_amount` | ✅ Réservation sérialisée avec `acquired_amount` (ce qui reste payé ; 0 si impayée ou remboursée) ; `hostPenaltyEstimate` lit `acquired_amount ?? total_amount` |

Règle retenue (la plus prudente pour l'hôte) : la pénalité porte sur ce qui reste payé au moment de l'annulation. Les CGU (« calculée sur le montant de la réservation ») ne sont pas modifiées : la nouvelle base n'est jamais plus défavorable à l'hôte, aucune nouvelle acceptation n'est demandée. Tests : `server/test/lot-i-penalite-base.test.ts`, `src/lib/hostDecisions.test.ts`.

## Lot J — Listes du cycliste au-delà du plafond

| # | Défaut | État |
|---|---|---|
| J-1 | « Mes réservations » chargeait les 500 dernières réservations et comptait ses onglets sur cette page : au-delà, des réservations disparaissaient sans signal | ✅ `useReservations` : pages de 100 (`offset`), onglets comptés sur `GET /reservations/counts`, « N réservations affichées sur M » et « Afficher les réservations plus anciennes » ; un onglet dont les lignes ne sont pas encore chargées ne se dit pas vide |
| J-2 | Paiements : « À payer » et l'historique triés côté client dans la même liste plafonnée — une somme due ancienne pouvait ne pas apparaître | ✅ `GET /reservations?payment=due\|history` (filtre en base, partagé avec `/counts`) : « À payer » toujours complet, historique par pages de 50 avec son total serveur ; le titre ne porte un nombre que si tout est chargé |
| J-3 | Litiges : les réservations contestables étaient cherchées parmi les 500 dernières de toutes sortes | ✅ `payment=disputable` (payées, remboursement partiel inclus) |
| J-4 | Pagination instable : deux réservations créées dans la même milliseconde pouvaient changer de page | ✅ Tri `created_at` puis `id` ; `offset` invalide ou volet inconnu ⇒ 400 |

Tests : `server/test/lot-j-listes-cycliste.test.ts`, `useReservations.test.tsx`, `Reservations.test.tsx`, `Payments.test.tsx`, `Disputes.test.tsx`.

## Lot K — Clé PIN d'un site renouvelée au départ du personnel (option A)

| # | Défaut | État |
|---|---|---|
| K-1 | La clé PIN d'un site (`site_pin_key`, paquet hors ligne du personnel) ne changeait jamais : un membre retiré gardait de quoi recalculer le code de tout pass du site, sans limite de durée | ✅ Clé versionnée (`site_pin_key_rotations`, ajout seul, `CHECK` version > 0 et motif connu) : `rotateSitePinKeys` (`access.ts`, verrou de la ligne du site, tracé `access.pin_key_rotate`) à chaque départ — retrait ou départ volontaire d'un `owner`/`manager`/`staff`, rôle passé à `billing`, effacement du compte (sites de ses organisations et sites repris), site détaché de son organisation |
| K-2 | Une rotation ne doit pas invalider les entrées acceptées hors ligne avant elle | ✅ `verifyAccess` vérifie avec la version en vigueur à l'heure du passage (`pinKeyVersionAt(site, occurred_at)`) ; la version 0 garde la dérivation d'origine (aucun pass existant n'est touché sans départ) |
| K-3 | Le cycliste doit recevoir son nouveau secret | ✅ « Mon accès » recharge les identifiants à chaque ouverture en ligne ; hors ligne, la page invite à la rouvrir avec du réseau si le code est refusé. Le paquet hors ligne expose `pin_key_version` |

Effet assumé (décision A) : après un départ, le QR et le PIN d'un cycliste resté hors ligne depuis sont refusés jusqu'à sa prochaine ouverture de « Mon accès » en ligne. Tests : `server/test/lot-k-cle-pin.test.ts`, `PassAccess.test.tsx`.

## Lot L — Versements réels aux hôtes, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| L-1 | `account.updated` d'un compte Connect n'arrive que sur un endpoint « comptes connectés », signé par son propre secret, que le webhook ne vérifiait pas ; le cache `payouts_enabled` restait à `false` et `processPayout` refusait chaque lot (« compte pas encore activé ») : **aucun versement réel possible** | ✅ Second secret `STRIPE_CONNECT_WEBHOOK_SECRET` (signature acceptée par l'un ou l'autre ; d'un compte connecté, seul `account.updated` est traité). `refreshConnectAccount` (`connect.ts`) relit le compte chez Stripe tant que le cache dit « pas prêt » : statut (retour d'inscription) et `disburse` avant de refuser ; une erreur Stripe garde le cache |
| L-2 | Compte Express créé sans demander la capacité `transfers` ; « prêt » ne regardait que `payouts_enabled` | ✅ `capabilities: { transfers: { requested: true } }` ; prêt = `payouts_enabled` et `transfers` actif (`connectAccountReady`) |
| L-3 | `ACCESS_SECRET` facultatif en production : les clés des QR et PIN dérivaient de `JWT_ACCESS_SECRET`, dont un changement après incident invalidait tous les QR | ✅ Exigé par `assertProductionSecrets` (même valeur que `JWT_ACCESS_SECRET` admise pour reprendre un déploiement existant) |
| L-4 | Versements automatiques coupés par défaut, sans le dire | ✅ Avertissement `payouts.scheduler_disabled` au démarrage en production ; `DEPLOIEMENT.md` § 2.5.1 et checklist à jour |

Tests : `server/test/lot-l-connect.test.ts`, `env-secrets.test.ts`.

## Lot M — Concurrence sur l'argent, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| M-1 | Un remboursement ne tenait que le verrou de la réservation : pendant l'appel Stripe, `runPayouts` pouvait rattacher la commission à un lot et `processPayout` virer un montant figé avant le remboursement | ✅ `lockSaleRows` (lot puis commission, `FOR UPDATE`) dans `refundReservation`, `refundOverstay` et les écritures du webhook ; `processPayout` verrouille le lot en phase 1 et 3 et recalcule un lot dont le montant ne correspond plus à ses commissions (`payoutMatchesCommissions`). Ordre unique : réservation → lot → commission → pénalité |
| M-2 | Pénalité payée en ligne : le PaymentIntent était ouvert hors verrou (un lot créé entre-temps la compensait aussi) et la pénalité se soldait sans regarder le montant encaissé | ✅ `preparePenaltyPayment` ouvre et marque le paiement dans la transaction qui la sort de son lot (`lockPenaltyRows`) ; `settlePenaltyPayment({ amountReceived })` : moins que le dû ⇒ rien n'est soldé (`penalty.payment_short`), plus ⇒ excédent dans l'audit `penalty.pay` |
| M-3 | Un remboursement émis par l'application mais dont l'écriture avait échoué n'était jamais rattrapé (le webhook ignorait tout remboursement marqué par l'application) | ✅ Référence `RES-/OVS-xxxxxxxx/<id Stripe>` ; `syncExternalRefunds` écrit les remboursements de l'application absents du grand-livre (`unwrittenAppRefunds`), jamais ceux d'un paiement orphelin (`kind: 'orphan'`) ; reprise de la part hôte faite sous verrou |
| M-4 | Deux remboursements simultanés d'un dépassement partaient chez Stripe, le second était refusé à l'écriture | ✅ `refundOverstay` : verrous, relecture, reprise, appel Stripe (clé dérivée de l'état) et écriture dans une seule transaction |

Tests : `server/test/lot-m-concurrence-argent.test.ts` (+ `stripe-sync`, `lot-a-money`, `lot-f-integrite` ajustés).

## Lot N — Sécurité et RGPD, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| N-1 | Un membre qui quittait (ou était retiré d')une organisation y laissait ses sites : son ancienne équipe gardait le contrôle d'accès, les statistiques et le détachement | ✅ Ses sites sont détachés dans la même transaction que le départ (`organization.site_detach`, motif `member_left`), clé PIN renouvelée |
| N-2 | L'effacement laissait au journal d'audit les motifs libres écrits à propos de la personne (suspension, coupure d'accès d'un pass, sanctions et remises de pénalité d'un hôte) | ✅ Clé `reason` retirée de ces lignes (`gdpr.ts`) ; l'action et sa date restent |
| N-3 | L'effacement du dernier owner laissait une organisation sans owner, ses autres membres gardant l'accès aux sites | ✅ Refusé (409) tant que d'autres membres restent ; nommer un owner d'abord |
| N-4 | `GET /reviews` (public) servait `cyclist_id` et `reservation_id` : tous les avis d'une personne se reliaient entre eux | ✅ `serializePublicReview` : plus d'identifiant, `is_mine` pour le lecteur connecté (`optionalAuth`) ; front aligné (`ReviewsList`, noms accessibles des boutons) |
| N-5 | Suppression d'un avis par un admin non tracée | ✅ `review.delete` (sans le texte) |
| N-6 | Nom affiché sans longueur maximale | ✅ 100 caractères (`FULL_NAME_MAX`) à l'inscription et au profil, des deux côtés |
| N-7 | L'accusé de réception d'un prospect employeur reprenait le nom et l'entreprise saisis et partait à chaque envoi : relais de spam/hameçonnage vers n'importe quelle adresse | ✅ Accusé sans aucun texte saisi, un seul par adresse et par 24 h |
| N-8 | Images envoyées sans quota ni purge (stockage illimité, images orphelines conservées) | ✅ Table `uploaded_images` ; quota de 60 images par compte et par 24 h (429) ; `purgeOrphanUploads` supprime ce qu'aucune fiche ne référence 24 h après l'envoi ; export et effacement RGPD |
| N-9 | Export CSV du journal d'audit non tracé et tronqué en silence à 20 000 lignes | ✅ 413 au-delà du plafond (`exportTooLarge`), tracé `audit.export` (filtres, nombre) ; période invalide 400 |
| N-10 | Jeton d'accès encore valable après un changement de mot de passe ; flux SSE des approbations ouvert après une suspension ; email comparé avec la casse | ✅ `iat` antérieur à `password_changed_at` ⇒ 401 ; `revokeAllForUser` et un changement de rôle ferment les flux du compte, relu à chaque battement ; emails en minuscules (migration + connexion tolérante aux anciens comptes) |

Tests : `server/test/lot-n-securite-rgpd.test.ts`, `src/components/ReviewsList.test.tsx`.

## Lot O — Front, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| O-1 | Litiges admin : une réservation déjà remboursée en partie bloquait le bouton « Rembourser » alors que le serveur l'accepte (P1-10) ; le montant proposé et le plafond étaient le montant initial | ✅ `GET /disputes` sert `reservations.acquired_amount` (vente jointe) ; l'écran pré-remplit et plafonne au reste payé, ne bloque que sans reste (`src/lib/disputes.ts`) |
| O-2 | Revenus et statistiques de l'hôte : la réponse lente d'un filtre, d'une page ou d'une période quittée remplaçait la vue affichée | ✅ `useStaleGuard` sur les commissions, les lots de reversement et les statistiques ; statistiques rechargées sur l'identifiant du compte, plus sur l'objet `user` |
| O-3 | Dépassements (admin) : onglets comptés sur la liste plafonnée (100), erreur sans « Réessayer » | ✅ Compteurs `count` calculés en base, troncature annoncée, « Réessayer » |
| O-4 | Taux de commission : un refus du serveur vidait taux, frais et justification ; le remboursement admin fermait sa boîte et perdait le motif | ✅ `updateSettings` / `refund` renvoient le succès : la saisie n'est vidée qu'après enregistrement |
| O-5 | Reçu : une panne passagère n'offrait que « Retour » | ✅ « Réessayer » sur une erreur réseau, 5xx ou 429 (pas sur 403/404) |
| O-6 | Page 404 en anglais, sans menu ni `<main>`, ancre qui rechargeait l'application et `console.error` ; inscription admin sans `<main>` ni `h1` ; page d'avis sans `h1` ; le test des repères ne voyait pas une page sans `<main>` | ✅ 404 en français avec menu, `<main id="contenu">`, `h1` et `Link` ; `h1` sur AuthAdmin et ReviewPage ; `mainLandmark.test.ts` exige un `<main id="contenu">` et un titre de niveau 1 sur chaque page |

Tests : `server/test/lot-o-litiges-reste.test.ts`, `src/pages/AdminDisputes.test.tsx`, `OwnerCommissions.test.tsx`, `OwnerStats.test.tsx`, `AdminCommissions.test.tsx`, `Receipt.test.tsx`, `NotFound.test.tsx`, `mainLandmark.test.ts`, `src/components/AdminOverstaysCard.test.tsx`.

## Lot P — Exploitation et documentation, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| P-1 | Rien ne vérifiait que les migrations versionnées produisent `schema.prisma` : un champ ajouté au schéma sans migration passait la CI (le client Prisma lit le schéma, la base de production les migrations) | ✅ Étape CI `prisma migrate diff --from-migrations … --to-schema-datamodel … --exit-code` sur une base fantôme |
| P-2 | Le serveur compilé (`dist/`) n'était jamais démarré : un import cassé au build ou un garde-fou de démarrage ne se voyait qu'au déploiement | ✅ `server/scripts/smoke-compiled.sh` (CI) : refus sans `NODE_ENV`, démarrage en production et `/api/health`, arrêt propre sur `SIGTERM` |
| P-3 | Code serveur jamais linté (imports morts, directives `eslint-disable` sans objet, espace insécable dans `csv.ts`) | ✅ `npm run lint:server` (`eslint.server.config.js`, outillage de la racine, aucune dépendance) dans la CI ; `no-console` hors `warn`/`error` ; findings corrigés |
| P-4 | `DEPLOIEMENT.md` : 7 migrations absentes de la table (dont des contraintes qui échouent sur des données existantes) | ✅ Lignes ajoutées, requêtes de vérification « Avant de migrer » pour `db_invariants` et `disputes_one_open` |
| P-5 | `RELECTURE_JURIDIQUE.md` citait une ancienne `TERMS_VERSION` ; `PLANNING.md` affichait les compteurs de novembre et un défaut de fuseau déjà réglé ; référence API sans 7 routes (`/auth/config`, `/commissions/mine`, `/reservations/counts`, `/concierges/:id/resubmit`, `/concierges/:id/calendar-url/regenerate`, `/admin/reports/export.csv`, `/admin/audit-logs/export.csv`) | ✅ Corrigés ; `server/test/docs-sync.test.ts` fait échouer la CI si les versions des CGU, la table des migrations ou la référence API décrochent du code |
| P-6 | Réservations simultanées : après un conflit de sérialisation, les demandes perdantes étaient rejouées aussitôt et, sous charge, épuisaient leurs 3 essais — 409 « réessayez » alors qu'il restait de la place (vu sur la suite complète, `concurrency.test.ts`) | ✅ Attente aléatoire croissante entre les essais (`bookingBackoff`), 5 essais au plus |

Tests : `server/test/docs-sync.test.ts` ; CI : `.github/workflows/ci.yml`.

## Lot Q — Intégrité de l'argent, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| Q-1 | Annuler un lot pendant son virement : `cancelPayout` lisait « pending » sans verrou, détachait les commissions puis écrasait « processing » par « cancelled » ; le virement partait quand même et les commissions, libres, étaient versées une seconde fois par le lot suivant | ✅ Verrou du lot (`lockPayoutRow`) et passage conditionnel ; un lot en cours ou dont un virement Stripe est connu ne s'annule pas (409) ; la finalisation exige un lot encore « processing » |
| Q-2 | Toute erreur de `transfers.create` passait le lot en « failed », même une coupure ou une erreur 5xx où le virement a pu avoir lieu ; un remboursement détachait alors la commission d'un lot en fait viré | ✅ Résultat inconnu (`transferOutcomeUnknown`) ⇒ le lot reste « processing » avec sa raison (remboursements et annulation refusés) ; la reprise d'un lot resté en cours cherche d'abord le virement chez Stripe (`transfer_group = payout_<id>`), le réutilise s'il a le bon montant, demande un rapprochement manuel sinon ; la tâche des versements reprend ces lots (`resumeStalePayouts`) ; bouton « Vérifier le virement » |
| Q-3 | Remboursement refusé par Stripe **après** la reprise de la part hôte : la reprise restait, sans trace ; un nouvel essai après un changement du taux de frais en faisait une seconde | ✅ La reprise est rendue aussitôt (`returnClawback`, virement idempotent `clawback_return_<reprise>`, reprise marquée `returned`), tracé `payment.clawback_returned` (ou `payment.clawback_unreturned` si Stripe refuse) ; une reprise orpheline du même état (métadonnée `acquired`) est réutilisée ou rendue avant toute nouvelle ; le PaymentIntent manquant se vérifie avant la reprise |
| Q-4 | Contestation perdue en partie, relivrée par Stripe : la reprise de la part hôte partait hors verrou, avant la garde « déjà écrite », et se refaisait avec une nouvelle clé | ✅ Reprise sous le verrou, après la garde (comme `syncExternalRefunds`, Lot M) |
| Q-5 | `acquiredAmount` ignorait une commission `refunded` (montants conservés) : une contestation perdue après un remboursement total écrivait un second remboursement complet | ✅ Reste acquis nul ; la contestation n'écrit rien, trace `unbacked_amount` et alerte les admins une fois |
| Q-6 | Frais de non-présentation calculés sur le montant initial après un remboursement partiel | ✅ Base = ce qui reste payé (comme la pénalité de l'hôte, Lot I) ; jamais plus défavorable au cycliste, CGU inchangées |

Tests : `server/test/lot-q-argent.test.ts`, `host-decisions.test.ts`, `src/components/PayoutBatches.test.tsx`.

## Lot R — Exploitation, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| R-1 | `.env.example` porte `NODE_ENV="development"` ; recopié en production, et sous systemd où `EnvironmentFile=` l'emporte sur `Environment=NODE_ENV=production`, le serveur démarrait sans aucun garde-fou (secrets, paiement, emails, URLs, inscription admin) | ✅ Le serveur compilé refuse `development`/`test` sans `ALLOW_NON_PRODUCTION=true` ; unité systemd et `.env` de production corrigés dans `DEPLOIEMENT.md` ; `smoke-compiled.sh` vérifie le refus |
| R-2 | Inscription admin ouverte en production avec le code d'exemple (`change-me-admin-code`) ou un code court : le rôle admin à qui le devine | ✅ `assertProductionAdminSignup` : 32 caractères au moins, pas de valeur d'exemple, sinon refus de démarrer (fermée, rien n'est exigé) |
| R-3 | Stockage des preuves mal configuré (bucket absent ou identique au bucket public, dossier sous `UPLOAD_DIR`) découvert au premier constat de non-présentation, par une erreur 500 | ✅ `assertEvidenceStorage` au démarrage, dans tous les environnements |
| R-4 | Sauvegarde réduite à une ligne `pg_dump`, aucune procédure de restauration | ✅ `scripts/backup-db.sh` (archive datée en 0600, relue avant d'être gardée, rotation) et `scripts/restore-db.sh` (base vide seulement, une transaction, `migrate status`) ; procédure, bascule et rapprochement Stripe après restauration dans `DEPLOIEMENT.md` § 2.11 ; essayé sur une copie de la base de test (comptes identiques, grand-livre toujours en ajout seul) |
| R-5 | `closeUserStreams` ne fermait que les flux de l'instance qui traitait la suspension ; les autres attendaient jusqu'à 25 s | ✅ Ordre `close_user` publié sur le canal Redis, appliqué par chaque instance (`deliverRemoteMessage`) |
| R-6 | Tâches périodiques lancées par chaque instance, documentées « mono-instance » à tort ou sans moyen de les limiter à une seule | ✅ `RUN_SCHEDULERS=false` ; commentaires du planificateur et doc alignés sur le code (prises atomiques) |
| R-7 | Documentation périmée : « Node 20 » dans `DEPLOIEMENT.md`, `server/README.md` (routes retirées, identifiants du seed présentés comme valables partout), index `docs/README.md` incomplet, `.docx` présentés comme à jour, lots « en cours » absents de la doc fonctionnelle | ✅ Réécrits ou complétés |

Tests : `server/test/lot-r-exploitation.test.ts`, `lot-e-production.test.ts`, `scripts/smoke-compiled.sh`.

## Lot S — Sécurité et RGPD, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| S-1 | Une fiche acceptait toute image du stockage (`imageKey` valide) : un hôte pouvait publier la photo envoyée par un autre compte | ✅ `assertOwnImages` exige que chaque photo ajoutée ait été envoyée par le compte (`uploaded_images.uploader_id`) ou figure déjà sur une de ses fiches ; l'admin modère sans cette limite (400 sinon) |
| S-2 | Deux rafraîchissements simultanés du même cookie créaient deux sessions (lecture puis écriture séparées) | ✅ Rotation conditionnelle (`revoked_at IS NULL`) dans une transaction : le perdant présente un jeton tourné ⇒ révocation de la famille ; côté front, un seul rafraîchissement à la fois (`refreshTokens` : déduplication dans l'onglet + verrou Web Locks entre onglets, jeton déjà renouvelé réutilisé) |
| S-3 | Énumération de comptes : verrouillage (423) réservé aux vrais comptes, connexion plus rapide pour une adresse inconnue (pas de bcrypt) | ✅ Adresse inconnue verrouillée au même seuil (`unknownEmailLocked`, journal d'audit) ; bcrypt factice (`verifyPasswordOrDummy`) ; `forgot-password` n'attend plus l'envoi. **Assumé** : `signup` répond 409 sur une adresse prise (choix du 2026-12-07, `THREAT_MODEL.md`) |
| S-4 | 2FA activable sur une adresse non vérifiée : qui s'inscrit avec l'email d'autrui pouvait verrouiller le compte derrière son propre TOTP | ✅ `mfa/setup` et `mfa/enable` exigent un email vérifié (403) ; la réinitialisation par email vérifie l'adresse et retire une 2FA posée avant cette preuve (codes de secours compris) ; front : bouton désactivé et message (`Profile.tsx`) |
| S-5 | Invitations reçues : nom de l'organisation servi avant la vérification de l'adresse | ✅ `org_name` nul tant que l'email n'est pas vérifié (route et export) ; « Organisation masquée » côté front, accepter et refuser désactivés |
| S-6 | Export RGPD incomplet : sessions, journal d'audit de la personne, coordonnées de facturation de ses organisations absents | ✅ `sessions` (dates, IP de création, jamais le jeton), `audit_log` (action, cible, IP, date ; sans métadonnées de tiers), SIRET/TVA/email de facturation pour les rôles `owner` et `billing` ; index `audit_logs(actor_id, created_at)` |
| S-7 | Effacement incomplet : motif de remise d'une pénalité gardé sur la pénalité, motifs de rejet et de capacité, nom et ville des fiches fermées ou supprimées au journal, motifs de sanction d'un site repris, tentatives de connexion sur l'adresse (IP, email), organisation sans autre membre gardant SIRET et email de facturation | ✅ `eraseSiteAuditText` (fermeture, suppression, effacement de l'hôte) ; motifs vidés ; organisation seule suspendue, email de facturation effacé, SIRET/TVA effacés sauf facture émise |

Tests : `server/test/lot-s-securite-rgpd.test.ts`, `src/pages/Profile.test.tsx`, `src/components/OrganizationInvitationsCard.test.tsx`.

## Lot T — Argent, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| T-1 | Pénalité perçue deux fois : `preparePenaltyPayment` la sortait de son lot puis recalculait ce lot, qui la rattachait aussitôt (le paiement par carte **et** la compensation la soldaient) ; en mode simulé, la confirmation d'une pénalité rattachée répondait 409 | ✅ Le lot n'est recalculé qu'**après** le marquage `payment_intent_id` (`attachPenalties` l'ignore alors) ; `settlePenaltyPayment` la sort de son lot non versé (recalculé) et refuse (409) un lot en cours de virement |
| T-2 | Une réservation `in_progress` remboursée en entier (remboursement admin, litige) passait `cancelled` : check-out impossible, vélo déposé | ✅ `recordRefund` ne pose `cancelled` qu'à une annulation, ou quand plus rien n'est acquis **hors** dépôt en cours ; la réservation reste `in_progress`, paiement `refunded` |
| T-3 | Remboursement d'un dépassement refusé par Stripe après la reprise de la part hôte : la reprise restait acquise ; sans PaymentIntent connu, reprise faite quand même | ✅ `giveBackClawback` (exportée de `refunds.ts`) rend la reprise avant la 502 (`payment.clawback_returned`) ; avec Stripe et sans `overstay_payment_intent_id` ⇒ 409 avant toute reprise |
| T-4 | Un paiement de pénalité ouvert puis abandonné l'excluait **pour toujours** de la compensation (marquée `payment_intent_id`) | ✅ `payment_started_at` (migration `lot_t_penalty_payment_started`) ; après 24 h (`PENALTY_PAYMENT_ABANDON_HOURS`), `releaseAbandonedPenaltyPayments` (tâche de recouvrement, `/admin/reminders/run` → `penalty_payments_released`) relit le PaymentIntent : abouti ⇒ soldée ; en cours ⇒ laissé ; sinon annulé puis marquage retiré sous verrou (`penalty.payment_released`) ; nouvelle clé d'idempotence à la réouverture |
| T-5 | Rapprochement Stripe : périodes de pass jamais comparées ; une contestation perdue (`DISPUTE-…` au compte `refund`) apparaissait comme un remboursement que Stripe n'a pas émis | ✅ Section « périodes de pass » : facture (`amount_paid`, `status`) contre `total_amount` (`pass_payment`), remboursements du PaymentIntent de la facture (`invoicePayments`) contre le grand-livre (`pass_refund`) ; les écritures `DISPUTE-` sont exclues de la comparaison des remboursements ; `checked.passes`, carte admin mise à jour |
| T-6 | Cas limites : lot à 0 € (part hôte ramenée à zéro) jamais versable (Stripe refuse un transfert nul) ; après une annulation, un remboursement ultérieur débitait `platform_commission` au lieu des frais d'annulation | ✅ `disburse` finalise un lot à 0 € sans virement ; `recordRefund` rembourse depuis `cancellation_fee` dès que la réservation est déjà annulée. **Limite connue (documentée)** : une reprise plus grande que le transfert d'un lot réduit par des pénalités est refusée par Stripe ⇒ 409 « traitement manuel » (inchangé) |

Tests : `server/test/lot-t-argent.test.ts`, `src/components/StripeReconciliationCard.test.tsx`.

## Lot U — Interface, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| U-1 | Envoi de photos, exports CSV et reçus PDF hors du renouvellement du jeton : « Session invalide » après 15 min ; une page d'erreur du proxy (413) cassait la lecture JSON | ✅ `send` (`src/lib/api.ts`) porte l'en-tête, le cookie et le renouvellement de **toute** requête authentifiée ; `readJson` tolère une réponse non JSON, 413 ⇒ « Fichier trop volumineux » |
| U-2 | Mauvais mot de passe à la suppression du compte compté deux fois (401 pris pour un jeton expiré, requête rejouée) : verrouillé dès la 3ᵉ faute | ✅ `DELETE /profiles/me` répond **400** (comme le changement de mot de passe et la 2FA) ; 401 reste réservé au jeton |
| U-3 | Le Profil ne mettait pas la session à jour : « Activer » la 2FA réapparaissait, un ancien nom pouvait être réenregistré | ✅ `updateSession` (`useAuth`) : 2FA dès l'activation (codes de secours gardés à l'écran), désactivation, profil enregistré |
| U-4 | Réservation « Sur mesure » : la fiche se fermait sur « enregistrée avec succès », sans invitation à payer (annulée au bout de 30 min) | ✅ Toute réservation enchaîne sur `/payments` ; le message annonce le délai de 30 min |
| U-5 | Petits écarts : reçu caché pour une réservation partiellement remboursée ; historique des taux en échec silencieux ; chaque fiche chargeait les réservations du cycliste | ✅ Reçu sauf remboursement total ; `ErrorState` + « Réessayer » ; `useReservations({ load: false })` dans la fiche |
| U-6 | Remboursement admin : la boîte annonçait le montant initial et « réservation annulée » ; « Rembourser » proposé sur une période de pass (409) | ✅ Reste acquis (montants de la commission) ; dépôt en cours non annulé (lot T) ; bouton absent sur une période de pass |
| U-7 | Validation de l'hôte : le code PIN ou QR saisi était effacé même refusé | ✅ Effacé seulement après une validation acceptée |
| U-8 | Textes en anglais : messages zod par défaut (front **et** API), bouton « Close » des dialogues | ✅ Locale française de zod au démarrage (`src/lib/zodLocale.ts`, `server/src/zodLocale.ts`) ; « Fermer » |
| U-9 | Bouton « Signaler un litige » masqué après un remboursement partiel ou une annulation avec frais, cas acceptés par le serveur | ✅ `canOpenDispute` (`src/lib/disputes.ts`) : même règle que `POST /disputes` |
| U-10 | Carte push « activées » d'après le seul navigateur, même sans enregistrement serveur | ✅ Abonnement existant réinscrit à l'ouverture (`upsert`), sinon « off » ; à l'activation, refus serveur ⇒ abonnement du navigateur retiré |
| U-11 | Estimation Employeurs en attente infinie si les tarifs ne se chargent pas | ✅ `useConfigQuery` : erreur et « Réessayer » |
| U-12 | Fiche d'un site : disponibilité non relue après une reconnexion du flux SSE | ✅ Relue à la réouverture après coupure (comme `useAvailabilities`) |

Tests : `server/test/lot-u-interface.test.ts`, `src/lib/apiRefresh.test.ts`, `src/lib/zodLocale.test.ts`, `src/lib/disputes.test.ts`, `src/hooks/usePushNotifications.test.tsx`, et les tests des pages Profil, Paiements, Commissions admin, Validation, Employeurs et de la fiche.

## Lot V — Exploitation, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| V-1 | Redis en panne bloquait toute l'API, sondes de santé comprises : clients sans délai (`maxRetriesPerRequest: null`), limiteur placé avant toutes les routes ; le chargement des scripts du magasin, rejeté sans suivi, arrêtait le serveur (`unhandledRejection`) | ✅ Clients en échec rapide (`failFastRedisOptions` : une nouvelle tentative, `REDIS_COMMAND_TIMEOUT_MS`), limiteurs en `passOnStoreError`, rejets des scripts pris en charge ; `/api/health` et `/api/ready` montées avant le limiteur. Essayé avec un Redis injoignable : sondes en quelques ms, listes en moins d'une seconde, serveur debout. L'abonné SSE garde ses tentatives sans fin (il doit se reconnecter) |
| V-2 | Limites par IP inadaptées aux IP partagées (entreprise, opérateur mobile) : `AUTH_RATE_LIMIT_MAX` comptait aussi le rafraîchissement (429 au-delà d'environ 30 sessions) ; le flux public des disponibilités coupé dès le 6ᵉ utilisateur | ✅ Le limiteur d'authentification ne compte que les essais de secret (`AUTH_LIMITED_PATHS`) ; flux publics plafonnés par `SSE_MAX_CONNECTIONS_PER_IP` (50), le flux des approbations garde sa limite par compte |
| V-3 | `www.` inutilisable : l'exemple Nginx servait `www.exemple.com` alors que l'API n'accepte qu'une origine | ✅ Redirection 301 de `www.` vers le domaine nu (`DEPLOIEMENT.md` § 2.7), certificat pour les deux |
| V-4 | Mise à jour ni figée ni réversible : `git pull` de `main`, build sur place (onglets ouverts cassés), aucun retour arrière ; PM2 tuait l'arrêt propre au bout de 1,6 s | ✅ `server/scripts/deploy-release.sh` : un **tag** par version dans `releases/`, build à part, morceaux de la version précédente gardés, sauvegarde avant migration, bascule atomique du lien `current`, contrôle `/api/ready`, `--rollback` ; `UPLOAD_DIR`/`EVIDENCE_DIR` exigés hors des versions ; PM2 `--kill-timeout 15000`. Essayé sur un dépôt factice (déploiement, recopie des morceaux, retour arrière, refus d'une branche et d'un nom invalide) |
| V-5 | La voie « cron externe » des versements exigeait un jeton d'admin humain et ne reprenait jamais les lots restés « en cours » (`resumeStalePayouts` réservé au planificateur) | ✅ `POST /api/jobs/:job` (`payouts`, `reminders`, `expire-pending`, `retention`) avec `CRON_TOKEN` (404 sans jeton configuré, 401, 409 si un passage est en cours, 500 si une étape échoue) ; chaque tâche fait le passage du planificateur (`runPayoutCycle`…) ; `POST /payouts/run` avec `auto_process` reprend aussi les lots en cours ; jeton faible refusé au démarrage en production |
| V-6 | Limite Nginx de 10 Mo : trois photos de téléphone ⇒ 413 | ✅ `client_max_body_size 45m` (8 × `UPLOAD_MAX_BYTES` + marge), règle de calcul documentée |
| V-7 | Docs en retard : ajout direct d'un membre décrit dans la doc fonctionnelle, lots R et S absents, index arrêté au lot R, réponse de `/admin/retention/run` incomplète (`organization_invitations`) ; `PENDING_RESERVATION_TTL_MINUTES=0` coupait aussi, sans le dire, la clôture des pass impayés | ✅ Doc fonctionnelle (invitations, lots R, S, V ; limites périmées corrigées), index, référence API ; **comportement corrigé** : un délai à 0 n'arrête plus que l'expiration des réservations (`pendingExpirySchedulerEnabled`) |

Tests : `server/test/lot-v-exploitation.test.ts`, `server/test/docs-sync.test.ts`.

## Lot W — Sécurité et RGPD, revue du 2026-12-07

| # | Défaut | État |
|---|---|---|
| W-1 | Abonnements push gardés après la perte de contrôle du compte : déconnexion, changement et réinitialisation du mot de passe les laissaient ; un voleur de session recevait encore le lieu et l'heure de dépôt des vélos | ✅ `revokeAllForUser` supprime les abonnements push (changement/réinitialisation du mot de passe, suspension, réutilisation d'un jeton) ; seul un changement de 2FA les garde (`keepPushSubscriptions`) ; `/auth/logout` accepte `push_endpoint` et le front désinscrit l'appareil (`signOut`) ; l'appareil qui change son mot de passe réinscrit le sien (`resyncPushSubscription`) |
| W-2 | Prise de compte préalable : un inconnu inscrit avec l'email d'un tiers y branchait son compte de versement Stripe ; la reprise par « mot de passe oublié » ne retirait que la 2FA | ✅ `reset-password` sur un compte jamais vérifié vide aussi `stripe_account_id` et `payouts_enabled` (audit `payout_account_reset`) ; un virement déjà parti n'est pas rattrapé |
| W-3 | Motifs de capacité et de blocage jamais effacés ni exportés ; le flux iCal d'un site repris publiait encore le motif d'un blocage saisi par l'ancien hôte | ✅ Export : `capacity_changes`, `capacity_blocks` ; effacement : motifs vidés (`changed_by` / `created_by` = la personne), le blocage reste |
| W-4 | SIRET, TVA et email de facturation de l'organisation servis à tous les membres, `staff` compris | ✅ `serializeOrganizationForMember` : `null` hors owner/billing (`/organizations/me`, `/:id`, acceptation d'invitation, console opérateur) |
| W-5 | Restes du lot S : une déconnexion concurrente à un rafraîchissement révoquait tous les appareils ; l'export restituait l'IP des tentatives de connexion de tiers ; une adresse inconnue ne se verrouillait pas sur une attaque lente | ✅ Prise du jeton perdue : famille révoquée seulement si le jeton a tourné (`replacedById`), et la déconnexion révoque aussi les successeurs ; IP masquée sur `auth.login_failed` / `auth.account_locked` à l'export ; adresse inconnue comptée sans fenêtre depuis sa dernière marque `auth.account_locked` (`countUnknownEmailFailure`), effacée avec l'adresse |

Tests : `server/test/lot-w-securite-rgpd.test.ts`, `src/hooks/useAuth.test.tsx`, `src/hooks/usePushNotifications.test.tsx`.

## Lot X — Sécurité et RGPD, point global du 2026-12-08

| # | Défaut | État |
|---|---|---|
| X-1 | Prise de compte préalable par le lien de vérification : `/auth/verify-email` était public ; la vraie titulaire d'une adresse, en cliquant sur le lien reçu, vérifiait le compte qu'un autre avait ouvert à son nom — 2FA, invitations d'organisation et compte de versement lui étaient ouverts, et la reprise par « mot de passe oublié » ne nettoyait plus rien | ✅ `verify-email` exige la session du compte visé (`authenticate`) ; jeton d'un autre compte ⇒ 400 comme un jeton inconnu, rien n'est consommé ; la page `/verify-email` passe par la connexion (`state.from`) ; l'email l'annonce et renvoie vers « Mot de passe oublié » |
| X-2 | « Dernier owner » compté hors transaction : deux owners qui se retiraient l'un l'autre passaient tous les deux ; un owner suspendu comptait | ✅ `lockMemberKeepingOwner` : verrou de la ligne `organizations` (`FOR UPDATE`), cible relue, owners **actifs** comptés, dans la transaction du retrait ou de la rétrogradation |
| X-3 | Équipements d'une fiche : texte libre sans limite, public, hors modération | ✅ Liste fermée `SITE_AMENITIES` (`server/src/amenityOptions.ts`, copie `AMENITY_OPTIONS` de `src/lib/amenities.ts`, comparées par `amenities.test.ts`) ; une valeur déjà présente reste ; 20 au plus, 60 caractères, doublons retirés ; l'admin modère sans la liste |
| X-4 | Invitations : retirer puis ré-inviter (ou inviter depuis plusieurs organisations) relayait des emails sans limite vers une même adresse | ✅ 3 invitations par adresse (toutes organisations) et 50 par organisation sur 24 h glissantes ⇒ 429, sans email |
| X-5 | Jetons d'URL (`calendar.ics?token=`, `?ticket=`) envoyés en clair dans les traces OpenTelemetry | ✅ `REDACTED_QUERY_PARAMS` (`tracing.ts`) masque `token`, `ticket`, `code` (et les signatures par défaut) dans `url.query` |
| X-6 | L'export omettait les verrouillages posés sur l'adresse (`auth.account_locked` sans acteur), que l'effacement traitait | ✅ Exportés, sans IP |
| X-7 | L'email de facturation d'une organisation qui garde d'autres membres restait l'adresse personnelle d'un owner effacé | ✅ Effacement : tout `billing_email` égal à l'adresse (casse ignorée) est vidé |

Hors périmètre : un compte déjà vérifié par l'ancien lien public avant ce lot n'est pas réexaminé (aucune trace ne distingue un clic de la titulaire de celui du squatteur).

Tests : `server/test/lot-x-securite-rgpd.test.ts`, `server/test/email-verification.test.ts`, `src/pages/PasswordFlow.test.tsx`, `src/lib/amenities.test.ts`.

## Lot Y — Argent, point global du 2026-12-08

| # | Défaut | État |
|---|---|---|
| Y-1 | Double remboursement : un remboursement émis puis non écrit (transaction expirée — le SDK Stripe attendait jusqu'à 80 s × 3 essais dans une transaction de 60 s) était rattrapé par le webhook comme un remboursement simple ; l'état changeait, donc la clé d'idempotence, et le nouvel essai de l'annulation en émettait un second | ✅ Client Stripe à 20 s et un nouvel essai (`STRIPE_TIMEOUT_MS`, `stripe.ts`) ; `syncExternalRefunds` laisse un remboursement de l'application non écrit `APP_REFUND_GRACE_MS` (30 min) au nouvel essai, qui le retrouve par sa clé et l'écrit avec son sens ; passé ce délai, `recoverUnwrittenAppRefunds` (tâche des rappels, 7 jours, `app_refunds_recovered`) l'écrit, trace `payment.app_refund_recovered` et alerte |
| Y-2 | Une pénalité rattachée à un lot qui ne part pas (hôte sans compte prêt, lot `failed`, versements manuels) n'était jamais facturée ni mise en demeure | ✅ `invoicePenalty` la détache sous verrou d'un lot `pending`/`failed` (lot recalculé, audit `detached_from_payout`) puis la facture ; un lot `processing` ou versé la garde |
| Y-3 | Un remboursement refusé ensuite par la banque (`refund.failed`) restait écrit sans que personne le sache | ✅ Webhook `refund.failed` / `refund.updated` / `charge.refund.updated` au statut `failed` ⇒ `onRefundFailed` : trace `payment.refund_failed` une fois par remboursement, alerte ; aucune contre-passation automatique |
| Y-4 | Un paiement de dépassement abouti après l'abandon ou la prescription était gardé sans vente | ✅ `refundOrphanOverstayPayment` le rend en entier (`kind: 'orphan'`, clé `orphan_<pi>`), trace `payment.orphan_refund` (`sale: 'overstay'`) une fois, alerte |
| Y-5 | `/intent` (réservation et dépassement) créait un nouveau PaymentIntent quand l'ancien avait abouti sans webhook encore reçu : double paiement | ✅ PaymentIntent abouti ⇒ réglé sur place (`settleReservation` / `settleOverstay`) et 409 ; la page Paiements relit la liste |
| Y-6 | Clé de virement `payout_<id>` fixe : Stripe rejoue 24 h la réponse d'une clé — un refus certain se répétait à chaque nouvel essai, un lot recalculé était refusé (paramètres différents) | ✅ `payouts.transfer_key_attempt` (migration `lot_y_payout_transfer_key`) : nouvel essai après un échec certain ⇒ `payout_<id>_<n>` ; reprise d'un essai au résultat inconnu ⇒ même clé, après recherche par `transfer_group` |
| Y-7 | Une facture de pass livrée en retard (période antérieure) ramenait `ends_at` en arrière | ✅ `recordPassPeriod` relit le pass sous verrou et ne recule jamais `ends_at` |
| Y-8 | Un remboursement total (admin, litige, webhook) posait `cancelled` sur une réservation `completed` | ✅ `recordRefund` n'annule qu'une réservation `pending`/`confirmed` (ou une annulation explicite) ; `in_progress`/`completed` gardent leur statut, paiement `refunded` |

Tests : `server/test/lot-y-argent.test.ts`, `server/test/payments-stripe.test.ts`, `server/test/lot-v-exploitation.test.ts`, `src/lib/auditActions.test.ts`.

## Lot Z — Interface, point global du 2026-12-08

| # | Défaut | État |
|---|---|---|
| Z-1 (F1) | Toute erreur de l'API au démarrage (500, 502, 429) effaçait la session : un redémarrage du serveur déconnectait tous ceux qui ouvraient l'app | ✅ `useAuth` : seul un refus de la session (401/403, `sessionRefused`) efface le jeton ; une erreur passagère le garde et la reprise est retentée (`SESSION_RETRY_DELAYS_MS`, et au retour du réseau) |
| Z-2 (F2) | `/controle` affichait une erreur 502/503/429 comme un refus d'accès, sans décision hors ligne | ✅ Seuls 400/403/404/409 (`FINAL`) sont un refus ; toute autre erreur passe au contrôle hors ligne, provisoire |
| Z-3 (F3) | `/acces` retirait la carte d'un pass à la moindre erreur | ✅ Retirée sur 404/409 seulement (`CARD_GONE`) ; une panne garde la carte enregistrée |
| Z-4 (F4) | Résilier un pass impayé annonçait une annulation immédiate sans prélèvement (il s'arrête en fin de période) | ✅ `cancelNotice` / `cancelledNotice` (`src/lib/passCancel.ts`) reprennent `cancelPass` : seule une demande jamais payée s'annule tout de suite ; un impayé peut encore être prélevé jusqu'à la fin de la période |
| Z-5 (F5) | Une réservation remboursée en partie affichait le montant initial comme « total payé » (reçu, historique) | ✅ `paidBreakdown` (`src/lib/paidAmount.ts`) : net = `acquired_amount`, remboursé détaillé |
| Z-6 (F6) | « Afficher mon accès » restait proposé pour un pass dont l'accès était coupé | ✅ Le pass sert `access_revoked` (booléen, sans motif) ; `opensNow` l'exclut et « Mes pass » le signale |
| Z-7 (R1) | Le réglage `passes_enabled` n'était vérifié par aucune route | ✅ `startPass` refuse la souscription (403) ; les pass en cours continuent (renouvellement, paiement repris) |

Tests : `server/test/lot-z-interface.test.ts`, `src/hooks/useAuth.test.tsx`, `src/pages/AccessCheck.test.tsx`, `src/pages/PassAccess.test.tsx`, `src/pages/MyPasses.test.tsx`, `src/pages/Receipt.test.tsx`, `src/pages/Payments.test.tsx`, `src/lib/passCancel.test.ts`, `src/lib/paidAmount.test.ts`.

## Lot AA — Exploitation, point global du 2026-12-08

| # | Défaut | État |
|---|---|---|
| AA-1 (E1) | Sauvegardes et restauration inutilisables telles que documentées : cron dans `server/` au lieu de `current/server/`, écriture dans `/var/backups` et `/var/log` (interdits à `deploy`), photos sauvegardées depuis `server/uploads/` | ✅ `DEPLOIEMENT.md` § 2.11 : cron sur `current/server/scripts/backup-db.sh`, sauvegardes dans `backups/daily/`, journal dans `shared/logs/` (créés au § 2.10), photos et preuves sous `shared/` ; `backup-db.sh` lit `DATABASE_URL` dans `.env` sans l'exécuter (`ENV_FILE`) ; `restore-db.sh` ne finit plus en échec quand des migrations restent à appliquer, et refuse un `pg_restore` plus récent que le serveur (`PG_BIN` choisit les outils de sa version) |
| AA-2 (E2) | Intervalles des tâches non validés : une valeur illisible donnait NaN, une valeur au-delà de 2 147 483 647 ms était ramenée à 1 ms (versements en boucle) | ✅ `intervalMs` (`env.ts`) : 0 ou un entier entre 1 s et 24,8 jours, sinon démarrage refusé (tous environnements) |
| AA-3 (E3) | Une clé Stripe de test acceptée en production | ✅ `assertProductionPayments` exige `sk_live_`/`rk_live_`, sauf `ALLOW_MOCK_PAYMENTS=true` (démo) |
| AA-4 (E4) | Un `CORS_ORIGIN` avec « / » final ou chemin accepté : tout le front était refusé | ✅ `assertProductionUrls` exige une origine seule (`url.origin`) |
| AA-5 (E5) | Une preuve qui ne se supprime pas arrêtait la purge avant les images orphelines, à chaque passage ; le total journalisé oubliait les images | ✅ `purgeNoShowPhotos` saute le fichier en échec (journalisé, réessayé au passage suivant) ; `retentionTotal` compte toutes les suppressions ; `POST /admin/retention/run` passe par `runRetentionCycle` |
| AA-6 (E6) | `restore-db.sh` cassait un chemin de fichier relatif | ✅ Chemin rendu absolu avant le `cd` |
| AA-7 (E7) | Jeton de `/metrics` accepté en `?token=` (journaux d'accès) | ✅ En-tête `Authorization: Bearer` seulement |
| AA-8 (E8) | Le cron externe et le planificateur avaient chacun leur verrou : deux passages d'une même tâche en même temps | ✅ Verrou commun (`tryAcquireJob` / `runExclusive`, `scheduler.ts`) : planificateur, `POST /api/jobs/:job` et passages manuels des admins (`/admin/reminders|retention|reservations/expire-pending/run`, `/payouts/run` ⇒ 409) |

Tests : `server/test/lot-aa-exploitation.test.ts` (sauvegarde et restauration réelles avec `pg_dump`/`psql`, chemins relatifs).

## Lot AB — Argent au résultat incertain, point global du 2026-12-09

| # | Défaut | État |
|---|---|---|
| AB-1 (M1) | Part de l'hôte déjà versée : reprise, puis `stripe.refunds.create` en échec **sans résultat sûr** (délai, 409 d'idempotence, 429, 5xx). Le `catch` rendait la reprise à l'hôte alors que le remboursement avait pu passer ; au nouvel essai, la même clé de reprise renvoyait pendant 24 h la reprise déjà rendue : cycliste remboursé, hôte payé, grand-livre faux | ✅ `stripeOutcomeUnknown` (`stripeErrors.ts`) sépare refus certain et résultat inconnu ; sur un résultat inconnu, `keepOrGiveBackClawback` (`refunds.ts`) **garde** la reprise et l'inscrit (`pending_clawbacks`, transaction validée, 502 « réessayez », tracé `payment.clawback_kept`) — réservation et dépassement. Le nouvel essai retrouve la même reprise et la même clé de remboursement. Sinon `resolvePendingClawbacks` (`stripeSync.ts`, tâche des rappels, après `recoverUnwrittenAppRefunds`, passé `APP_REFUND_GRACE_MS`) la tranche : prise par un remboursement écrit ⇒ `used` ; remboursement de l'application chez Stripe non écrit ⇒ gardée ; sinon rendue à l'hôte (`payment.clawback_returned`), un retour refusé alerte une fois. Une reprise rendue ne rejoue plus sa clé (`clawback_…_r<n>`) |
| AB-2 (M2) | Une 409 « clé en usage » (nouvel essai du SDK qui croise la requête d'origine) classait le virement en refus certain : lot « échoué » alors que l'argent était parti, et « Relancer » virait une seconde fois avec une nouvelle clé. Le virement n'était cherché par `transfer_group` qu'à la reprise d'un lot resté en cours | ✅ `transferOutcomeUnknown` = `stripeOutcomeUnknown` (409 et 429 compris) ; `disburse` cherche le virement du lot **avant tout essai** (en attente, échoué ou repris) — trouvé au bon montant ⇒ finalisé, autre montant ⇒ échec « rapprochement manuel » à chaque essai, jamais reviré ; `cancelPayout` refuse (409) un lot dont Stripe connaît un virement, 502 si Stripe ne répond pas |
| AB-3 (E1) | Restauration : les commissions versées après la sauvegarde redevenaient « à verser » sans lot ; le premier passage des versements (planificateur ou cron) créait un nouveau lot et les virait une seconde fois. La procédure ne disait pas de couper les versements avant de redémarrer | ✅ `assertNoUnknownTransfers` (`payouts.ts`) : avant de créer des lots, les 100 derniers virements Stripe sont comparés à la base ; un virement dont le lot (`metadata.payout_id`) est inconnu bloque toute création (409, `payout.unknown_transfers`, admins alertés une fois par jour). L'admin rapproche puis reconnaît chaque virement (`GET /payouts/unknown-transfers`, `POST /payouts/unknown-transfers/:id/acknowledge` avec note, table `acknowledged_transfers`, tracé `payout.transfer_acknowledge` ; carte `UnknownTransfersCard` de la page Reversements). `DEPLOIEMENT.md` : couper planificateur **et** cron avant la bascule |

Tests : `server/test/lot-ab-argent.test.ts`, `src/components/UnknownTransfersCard.test.tsx`. Migration `20261209100000_lot_ab_argent_incertain`.

## Lot AD — Sécurité et RGPD, point global du 2026-12-09

| # | Défaut | État |
|---|---|---|
| AD-1 (S1) | L'auteur d'une invitation (`invited_by`) n'était jamais relu : un manager sur le départ invitait sa seconde adresse, était retiré, puis acceptait — il retrouvait son rôle et la **nouvelle** clé PIN (rotations des lots K et N annulées) | ✅ `inviterStillEntitled` (`routes/organizations.ts`) : à l'acceptation, sous le verrou de la ligne `organizations` (le même que le retrait), l'auteur doit être membre avec un rôle qui invite ce rôle (owner pour un owner, owner ou manager sinon), compte actif et non effacé ; sinon l'invitation est retirée et la réponse est 410. `/invitations/mine` ne la propose plus. Le retrait d'un membre, ou la baisse de son rôle, retire ses invitations ouvertes qu'il ne pourrait plus envoyer (`revokeInvitationsSentBy`, même transaction) |
| AD-2 (S2) | La suspension d'un compte ou d'une organisation ne changeait pas la clé PIN des sites, et `/controle` gardait le paquet hors ligne après un refus : l'agent suspendu fabriquait encore des PIN valides. Le risque de la clé confiée au personnel n'était pas décrit | ✅ suspension d'un compte (`PATCH /admin/users/:id/status`, compte actif ⇒ suspendu) : `rotateSitePinKeys(pinKeySiteIdsOfUser)` — ses sites d'hôte et ceux des organisations où son rôle reçoit la clé, motif `account_suspended` ; suspension d'une organisation : ses sites, motif `organization_suspended` (migration qui élargit la contrainte des motifs). Front : un 403/404 sur le paquet le retire de l'appareil (`dropBundle`), une panne le garde. `THREAT_MODEL.md` décrit la clé PIN du personnel comme risque accepté et ses limites |
| AD-3 (S3) | L'export RGPD ne rendait pas les décisions prises **sur** la personne (suspension, rôle, coupure de pass, sanctions et modération de ses sites, remise de ses pénalités, rôle ou retrait dans une organisation), que l'effacement traite pourtant | ✅ `decisions_about_me` dans `GET /profiles/me/export` : action, cible, date et `details` (seulement `reason`, `from`, `to`, `role`) ; jamais l'auteur ni son IP ; les décisions automatiques (sans auteur) comprises |
| AD-4 (S4) | Changer son mot de passe ne périmait pas les liens de réinitialisation en attente ; un même lien envoyé deux fois en même temps passait deux fois (lecture puis consommation séparées) | ✅ `change-password` consomme les liens ouverts ; `claimPasswordResetToken` (`auth/passwordReset.ts`) prend le lien par un passage conditionnel (`used_at IS NULL`, non expiré) **dans** la transaction qui change le mot de passe : le second reçoit 400 et rien n'est écrit |
| AD-5 (S5) | Les avis d'une fiche fermée restaient publics (`GET /reviews`, `/reviews/stats`) | ✅ 410 pour une fiche fermée (`assertSiteNotClosed`), 404 pour un site inconnu ou un identifiant invalide ; un nouvel avis sur une fiche fermée répond 410 |

Tests : `server/test/lot-ad-securite-rgpd.test.ts`, `src/pages/AccessCheck.test.tsx`. Migration `20261210100000_lot_ad_pin_key_suspension`.

## Lot AE — Exploitation, point global du 2026-12-09

| # | Défaut | État |
|---|---|---|
| AE-1 (E2) | Index manquants : commissions par hôte, lot ou statut ; réservations par cycliste, par statut pour l'expiration, par PaymentIntent (webhook) ; grand-livre par réservation ; recherche `endsWith('/re_…')` et email en minuscules (balayage complet) | ✅ migration `lot_ae_exploitation` : index Prisma (`@@index`) + deux index d'expression (`split_part(reference,'/',2)` sur les remboursements, `lower(email)`) ; les deux recherches passent en SQL qui les utilise (`ledgerRefundWritten`, `stripeSync.ts` ; ancienne casse d'un email, `routes/auth.ts`) |
| AE-2 (E3) | Variables numériques lues par `Number()` sans contrôle : `AUTH_LOCK_DURATION_MS="15m"` faisait échouer chaque verrouillage (500), une durée de conservation mal écrite coupait la purge en silence ; `TRUST_PROXY=true` accepté en production (IP choisie par le client, limiteurs contournés) | ✅ `numberEnv` (`env.ts`) : entier (ou nombre pour le taux), bornes, refus au démarrage dans tous les environnements ; `assertProductionTrustProxy` refuse `true` en production (nombre de proxys ou adresses) |
| AE-3 (E4) | Aucun délai sur les appels Resend et Web Push : un service muet bloquait la tâche des rappels et son verrou | ✅ `EMAIL_TIMEOUT_MS` (`AbortSignal.timeout`, délai dépassé = email non parti, `false`) et `PUSH_TIMEOUT_MS` (option `timeout` de web-push), 10 s |
| AE-4 (E5) | Une erreur de base (pool épuisé, transaction expirée, conflit de sérialisation) répondait 400 sans être journalisée ; taille du pool non documentée | ✅ `middleware/error.ts` : toute erreur Prisma hors P2002/P2025 est journalisée (`db_error`, code) ; P2024/P2028 ⇒ 503, P2034 ⇒ 409 « réessayez », base injoignable ⇒ 503 ; `connection_limit` / `pool_timeout` documentés (`DEPLOIEMENT.md` § 2.5) |
| AE-5 (E6) | L'expiration ne lisait que les 200 plus anciennes réservations en attente ; celles laissées de côté (paiement en cours, Stripe injoignable) occupaient chaque lot, bloquaient les suivantes et coûtaient 200 appels Stripe par minute | ✅ `reservations.expiry_retry_at` : une réservation sautée n'est relue qu'après `EXPIRY_RETRY_DELAY_MS` (10 min) |
| AE-6 (E7) | `deploy-release.sh` : message faux si le seed échoue après les migrations, pas de retour automatique si `/api/ready` échoue, deux déploiements simultanés possibles | ✅ verrou `flock` (`APP_ROOT/.deploy.lock`) ; échec de `/api/ready` ⇒ retour automatique à la version précédente (le code, pas la base) ; un seed en échec dit que la base est migrée |
| AE-7 (E8) | `backup-db.sh` retirait tous les paramètres de l'URL (`sslmode`, `host=`) et passait le mot de passe en argument (visible dans `ps`) | ✅ `scripts/pg-url.sh` (aussi pour `restore-db.sh`) : seuls les paramètres propres à Prisma sont retirés ; mot de passe décodé dans `PGPASSWORD` |
| AE-8 (E9) | CI : le contrôle de démarrage ne vérifiait pas `/api/ready` ; les attentes e2e ne faisaient pas échouer le job si l'API ne démarrait pas ; un build front sans `VITE_API_URL` passait (CSP qui bloque l'API) | ✅ `smoke-compiled.sh` vérifie `/api/ready` et le refus de `TRUST_PROXY=true` ; attentes e2e en échec explicite avec le journal ; `cspApiOrigin` (`vite.config.ts`) refuse un build sans `VITE_API_URL` |

Tests : `server/test/lot-ae-exploitation.test.ts`, `server/test/lot-ae-expiry.test.ts` ; `scripts/smoke-compiled.sh` (CI). Migration `20261210200000_lot_ae_exploitation`.

## Lot AF — Interface, point global du 2026-12-09

| # | Défaut | État |
|---|---|---|
| AF-1 (F1) | `/controle` : la synchronisation réécrivait sa propre copie de la file — une entrée accordée hors ligne pendant qu'elle tournait était effacée sans confirmation ; un 403 (compte non habilité sur le site d'un collègue, tablette partagée) comptait comme un refus définitif et l'entrée était perdue | ✅ `removeQueued` (`src/lib/access.ts`) retire chaque entrée traitée de la file **stockée** ; un 403 garde l'entrée en file pour un compte habilité, et l'écran le dit |
| AF-2 (F2) | Le formulaire de réservation s'affichait pour un hôte (refusé 403 par le serveur) ; un visiteur ne recevait que « Non authentifié », sans lien de connexion | ✅ `ConciergeDetail` : même règle que `POST /reservations` (cycliste ou admin) ; visiteur ⇒ « Se connecter pour réserver » (retour à la page après connexion), autre rôle ⇒ explication, sans formulaire |
| AF-3 (F3) | Après un remboursement partiel, le montant initial s'affichait encore (réservations du cycliste, « Payé par le cycliste » des commissions de l'hôte, fiche et agenda de l'hôte) | ✅ `paidBreakdown` / `paidAmountLabel` (net servi par `acquired_amount`) et `paidByCyclist` (net de la vente : plateforme + hôte) dans `src/lib/paidAmount.ts` |
| AF-4 (F4) | « Couper l'accès de ce pass » proposé au personnel `staff`, que le serveur refuse (403) | ✅ chaque site porte `canRevoke` (hôte, admin, owner/manager de l'organisation — `SITE_MANAGERS` du serveur) ; le bouton n'apparaît que là |
| AF-5 (F5) | Préférences de notifications push en « Chargement… » pour toujours si leur lecture échouait | ✅ `ErrorState` + « Réessayer » (`PushNotificationsCard`) |
| AF-6 (F6) | `Payments.tsx` et `Reservations.tsx` disaient que le dépassement « s'ajoute » au montant de la réservation (les CGU disent l'inverse) et taisaient le plafond journalier | ✅ textes alignés sur les CGU (paiement séparé, reçu distinct, plafond journalier) ; garde `src/lib/overstayTexts.test.ts`. `Terms.tsx` (pénalité sur le montant initial) **non modifié** : relecture juridique à part |
| AF-7 (F7) | Accessibilité : boutons d'équipements sans `aria-pressed` (formulaire de l'hôte) ; `OperatorSite` sans `h1` pendant le chargement et en erreur | ✅ `aria-pressed` ; titre de niveau 1 de repli |
| AF-8 (F8) | Un clic sur une notification redirigeait le premier onglet trouvé, même en plein paiement ou en pleine saisie | ✅ `public/push-listener.js` : un onglet déjà sur la page visée est mis au premier plan, sinon une nouvelle fenêtre ; aucun onglet n'est redirigé |
| AF-9 (F9) | La page de dépôt d'un avis ne proposait pas « Réessayer » après une panne passagère | ✅ « Réessayer » sur une panne réseau, 5xx ou 429 ; pas sur un refus (404, réservation d'un autre) |

Tests : `src/pages/AccessCheck.test.tsx`, `src/components/ConciergeDetail.test.tsx`, `src/lib/paidAmount.test.ts`, `src/components/PushNotificationsCard.test.tsx`, `src/lib/overstayTexts.test.ts`, `src/pages/OwnerConciergeForm.test.tsx`, `src/pages/operator/OperatorSite.test.tsx`, `src/lib/pushListener.test.ts`, `src/pages/ReviewPage.test.tsx`. Aucune migration, aucun changement serveur.


## Lot AC — Argent : versement après la prestation, point global du 2026-12-09

Décision M3 (2026-12-10) : l'hôte est payé une fois la prestation rendue, sauf les périodes de pass.

| # | Défaut | État |
|---|---|---|
| AC-1 (M3) | Les versements prenaient les commissions selon leur date de paiement : une réservation pour dans deux mois était versée la semaine suivante. Une annulation ensuite devait reprendre l'argent à l'hôte ; si son compte Stripe l'avait déjà viré à sa banque, la reprise était refusée et le cycliste ne pouvait plus être remboursé (409) | ✅ `serviceRenderedWhere` (`payouts.ts`) : `runPayouts` ne rattache une commission qu'une fois la prestation rendue — fin du créneau passée, réservation terminée (sortie anticipée) ou annulée (frais acquis). Exceptions : période de pass (facture d'abonnement, ni annulable ni remboursable par l'application) et dépassement (constaté au check-out), versés dès leur paiement. La page Revenus de l'hôte l'annonce. CGU inchangées (« calendrier de reversement en vigueur ») |
| AC-2 (M4) | Un paiement de pénalité abouti sur une pénalité remise entre-temps (ou soldée par un versement, ou inconnue), ou inférieur au dû, n'était ni écrit, ni rendu, ni signalé | ✅ `onPenaltyPaymentSucceeded` (`penaltyRecovery.ts`, webhook et reprise des paiements ouverts) : soldé s'il est dû, sinon `refundOrphanPenaltyPayment` le rend en entier (clé `penalty_orphan_<pi>`, marque `orphan`, sans écriture), trace `penalty.orphan_refund` une fois et alerte les admins ; un paiement insuffisant libère la pénalité (`payment_intent_id` retiré), qui reste due. Un lot de compensation en cours de virement n'est pas tranché (reprise plus tard) |
| AC-3 (M5) | Le renouvellement d'un pass comptait comme une place relouée : le cycliste absent recevait un crédit pour une place que l'abonnement occupait déjà | ✅ `findRelets` (`noShow.ts`) : une période de pass ne compte que si le pass a été souscrit **après** le constat |
| AC-4 (M6) | Contestation gagnée : la commission repassait « à verser » sans verrou ni condition — remboursée entre-temps, elle redevenait versable | ✅ `closeChargeback` : dégel sous les verrous de la vente (`lockReservation`, `lockSaleRows`) et seulement depuis `on_hold` (`updateMany` conditionnel) |

Tests : `server/test/lot-ac-argent.test.ts`, `server/test/no-show.test.ts` (M5). Les tests de versement font passer les créneaux dans le passé avant un passage (`endServices`, `test/helpers.ts`). Aucune migration.
## Lot AG — Argent : annulation tardive et reprises incertaines, point global du 2026-12-09 (suite)

Décision M1 (2026-12-10) : une réservation payée ne s'annule plus par le cycliste au-delà de
15 minutes après son heure de début ; une absence suit le chemin de la non-présentation.

| # | Défaut | État |
|---|---|---|
| AG-1 (M1) | Le cycliste pouvait annuler une réservation payée après son début, et même après la fin du créneau : au taux de la politique (0 % par défaut), il était remboursé en entier, le constat de non-présentation de l'hôte ne servait plus, et une part déjà versée (lot AC) lui était reprise | ✅ `cyclistCancelClosed` (`routes/reservations.ts`) : au-delà de `RESERVATION_START_TOLERANCE_MINUTES` après le début, `POST /reservations/:id/cancel` refuse (409) au cycliste une réservation payée — revérifié sous verrou dans `plan` ; un admin garde la main, une réservation impayée reste annulable. Front : `cyclistCancelClosed` (`src/lib/reservationStatus.ts`) retire « Annuler » et l'explique. Les CGU (§7) devront le dire à la relecture juridique |
| AG-2 (M2) | Une reprise de la part hôte au résultat inconnu (coupure, 5xx, 409, 429) était prise pour un refus : 409 « Stripe refuse » côté application (la reprise pouvait être faite, sans trace), « reprise refusée, à traiter manuellement » côté webhook (un admin l'aurait reprise une seconde fois) | ✅ `clawbackOwnerShare` classe l'erreur (`stripeOutcomeUnknown`) : refus certain ⇒ 409 ; résultat inconnu ⇒ la reprise est relue (`listReversals`) et sert si elle existe, sinon 502 « réessayez » et alerte des admins (`CLAWBACK_OUTCOME_UNKNOWN_MESSAGE`). Webhook et rattrapages (`tryClawback`) laissent remonter un 5xx : rien n'est écrit, Stripe relivre ou le passage suivant refait, et retrouve la reprise |
| AG-3 (M3) | Rendre une reprise prenait deux appels (virement, puis marquage de la reprise) : marquage tombé ⇒ la reprise, déjà rendue, était réutilisée pour un remboursement (rien n'était repris), ou rendue une seconde fois après l'expiration de la clé (24 h) | ✅ Le virement de retour porte le groupe `clawback_return_<reprise>` ; `clawbackReturnTransfer` le cherche avant tout retour (`returnClawback`) et avant toute réutilisation (`clawbackOwnerShare`) ; un marquage qui échoue est seulement journalisé (l'argent est rendu, le groupe fait foi) |

Tests : `server/test/lot-ag-argent.test.ts`, `src/lib/reservationStatus.test.ts`. Deux tests qui annulaient comme cycliste un créneau passé par `endServices` le font comme admin. Aucune migration.

## Lot AH — Sécurité et RGPD, point global du 2026-12-09 (suite)

| # | Défaut | État |
|---|---|---|
| AH-1 (S1) | Le verrouillage n'était lu qu'au début de la requête : des essais de connexion lancés ensemble passaient tous la garde et étaient tous vérifiés (bien au-delà du seuil), et un bon mot de passe trouvé parmi eux ouvrait la session alors que le compte venait d'être verrouillé. Même faille sur les vérifications d'un compte connecté (`assertFactor`) | ✅ `reserveLoginAttempt` (`auth/lockout.ts`) réserve la tentative **avant** la vérification, par un incrément conditionnel en base (non verrouillé, sous le seuil) : au plus `AUTH_MAX_FAILED_ATTEMPTS` essais sont vérifiés avant le verrou, simultanés ou non. Échec ⇒ la réservation reste comptée (`countLoginFailure` pose le verrou au seuil) ; connexion réussie ⇒ `clearLoginFailures` ; bon mot de passe sans session (code 2FA attendu, compte suspendu) ou vérification réussie d'un compte connecté ⇒ `releaseLoginAttempt` rend la place. Un compteur resté au seuil sans verrou devient un verrou ordinaire, qui expire (jamais de compte bloqué sans fin) |
| AH-2 (S2) | L'effacement RGPD vidait `profiles.stripe_customer_id`, mais le client Stripe créé pour les pass gardait le nom, l'email et l'id de la personne, sans plus aucun lien pour le retrouver | ✅ `anonymizeUser` supprime le client Stripe après l'effacement en base (`eraseStripeCustomer`, `gdpr.ts` ; Stripe garde factures et paiements). Déjà supprimé ⇒ rien ; panne ⇒ l'effacement reste fait, l'échec est tracé (`gdpr.stripe_customer_erase_failed`, id du client seul) et les admins sont alertés pour le supprimer dans Stripe |
| AH-3 (S3) | `POST /admin/integrations/:id/test` n'avait aucune limite : chaque appel envoie un email, une notification ou appelle Stripe | ✅ `INTEGRATION_TEST_MAX` (5) tests d'un même service par admin sur `INTEGRATION_TEST_WINDOW_MS` (10 min), comptés sur le journal (`integration.test`, commun aux instances) ⇒ 429, sans appel ni trace |
| AH-4 (S4) | Le code d'inscription admin était comparé par `!==` : la durée de la comparaison renseigne sur le préfixe juste | ✅ Comparaison à temps constant (`sameToken`, `metrics.ts`, déjà utilisée pour `CRON_TOKEN` et `METRICS_TOKEN`) |

Tests : `server/test/lot-ah-securite.test.ts`. Libellé de la nouvelle action d'audit dans `src/lib/auditActions.ts`. Aucune migration.

## Lot AI — Interface : ce que l'écran annonce, point global du 2026-12-09 (suite)

| # | Défaut | État |
|---|---|---|
| AI-1 (F1) | « Reversements générés » (et un second toast « Succès ») s'affichaient même quand aucun lot n'était créé ; « Reversement … versé » s'affichait quand le virement avait échoué ou restait au résultat inconnu (la route répond 200 avec le lot `failed` ou `processing`) | ✅ `PayoutBatches.tsx` : le message se décide sur la réponse — « Rien à générer » sans « Succès » ; `payoutOutcome` (`src/lib/payoutOutcome.ts`) : « Succès » pour un lot `paid` seulement, « Virement en échec » (motif) ou « Virement en cours » sinon |
| AI-2 (F2) | « Pénalité réglée » s'affichait après tout paiement Stripe, même si le serveur refusait (409 : pénalité remise ou soldée entre-temps, paiement rendu ; 402 : paiement pas encore confirmé) | ✅ `HostPenaltiesCard.tsx` (`confirmPaid`) : « réglée » seulement sur une pénalité `settled` ; 402 ou panne ⇒ « Paiement en cours de vérification » (le webhook l'enregistre) ; autre refus ⇒ « Pénalité non réglée » avec le message du serveur |
| AI-3 (F3) | « Rembourser » était proposé sur un litige portant sur une période de pass, que le serveur refuse (409, `assertNotPassPeriod`) | ✅ `refundBlockedReason` (`src/lib/disputes.ts`) désactive le bouton et dit quoi faire (résilier le pass ou rembourser la facture dans Stripe, puis rejeter le litige avec la décision) |
| AI-4 (F4) | Une fiche fermée (hôte effacé, suppression avec historique) restait dans la file « En attente » et son compteur, avec des boutons qui répondaient 410 | ✅ `GET /concierges/admin` : hors des statuts de modération et de leurs compteurs, onglet `status=closed` (`counts.closed`) ; `/admin/stats` ne la compte plus « en attente ». Front : onglet « Fermées », badge, aucune décision proposée |
| AI-5 (F5) | Les écrans admin (« À reverser ») et hôte comptaient comme dues au prochain lot des commissions dont la prestation n'était pas rendue (lot AC : versées après la fin du créneau) | ✅ Totaux `payable` / `upcoming` (et leurs `counts`) calculés en base avec `serviceRenderedWhere` ; « À reverser » = versable au prochain lot, l'à-venir à part ; l'hôte voit « dont … versés après la fin de la prestation » |
| AI-6 (F6) | Une commission gelée par une contestation bancaire (`on_hold`) était comptée dans les revenus de l'hôte sans explication | ✅ `totals.on_hold` (commissions, `/owner/stats`) ; Revenus et Statistiques de l'hôte le disent (« versé si la contestation est rejetée, repris si elle aboutit ») ; l'admin le voit sous « À reverser » |

Tests : `server/test/lot-ai-interface.test.ts`, `PayoutBatches.test.tsx`, `HostPenaltiesCard.test.tsx`, `AdminConcierges.test.tsx`, `src/lib/disputes.test.ts`. Aucune migration.

## Lot AJ — Exploitation et documentation, point global du 2026-12-09 (suite)

| # | Défaut | État |
|---|---|---|
| AJ-1 (E1) | Les clients S3 (images, preuves privées) n'avaient aucun délai : un stockage qui ne répond plus bloquait l'envoi d'une photo, le constat de non-présentation et le test de la page Intégrations sans limite | ✅ `s3ClientOptions` (`server/src/s3Options.ts`), commun à `storage.ts` et `evidence.ts` : 10 s par appel, 3 s de connexion, un seul nouvel essai |
| AJ-2 (E2) | La liste « prêt pour la mise en ligne » ignorait `TRUST_PROXY=true` (que la production refuse), des tâches périodiques coupées (`RUN_SCHEDULERS=false` sans cron externe : ni relances, ni expiration, ni purges) et des images sur disque local avec plusieurs instances ; « versements planifiés » se disait prêt avec `RUN_SCHEDULERS=false` | ✅ Éléments `trust_proxy` et `scheduled_jobs` (requis), `shared_storage` ; `payouts` exige `RUN_SCHEDULERS` ou `CRON_TOKEN` ; `metrics` rejoue la garde du jeton |
| AJ-3 (E3) | `JWT_ACCESS_TTL`/`JWT_REFRESH_TTL`, `REFRESH_COOKIE_SAMESITE` et `STORAGE_DRIVER` n'étaient pas vérifiés : « 30 days » plaisait à jsonwebtoken mais le cookie retombait en silence sur 30 jours ; « S3 » rangeait les images sur le disque | ✅ `assertConfigFormats` (`env.ts`, tous environnements, au démarrage) : durées `<nombre><s\|m\|h\|d>` (`durationMs`, lue aussi par `cookies.ts`), accès plus court que la session, `lax\|strict\|none`, `local\|s3` |
| AJ-4 (E4) | `deploy-release.sh` lisait mal `export NOM=…` ou `NOM='…'` (valeur vide ou entourée de guillemets : `STORAGE_DRIVER` mal lu, `PORT` perdu pour `/api/ready`) ; `backup-db.sh` de même pour `DATABASE_URL` | ✅ `env_file_value` (`server/scripts/env-file.sh`), commun aux deux scripts : `export`, guillemets simples ou doubles, commentaire, CRLF ; le fichier n'est jamais exécuté |
| AJ-5 (E5) | Un `METRICS_TOKEN` court ou d'exemple ouvrait `/metrics` en production | ✅ `assertProductionMetricsToken` : 32 caractères au moins, pas de valeur d'exemple (comme `CRON_TOKEN`), démarrage refusé ; vide = `/metrics` fermé |
| AJ-6 (E6, E7) | Compteurs de tests périmés dans `POINT_FONCTIONNEL.md` ; `DOCUMENTATION_TECHNIQUE.md` disait `ACCESS_SECRET` optionnel | ✅ Compteurs à jour ; `ACCESS_SECRET` obligatoire en production (lot L) |

Tests : `server/test/lot-aj-exploitation.test.ts`. Aucune migration.

## Lot AK — Conformité : décisions D5, D6, D7 (et D1 à D8 consignées), 2026-12-09

| # | Défaut | État |
|---|---|---|
| AK-1 (D5) | Les durées de conservation des passages et des IP/emails du journal d'audit étaient vides par défaut : rien n'était purgé par ancienneté | ✅ Défauts `ACCESS_ENTRY_RETENTION_DAYS=90` et `AUDIT_PERSONAL_DATA_RETENTION_DAYS=365` (`env.ts`) ; 0 coupe ; l'élément `retention` de la liste de mise en ligne les exige |
| AK-2 (D5) | Un compte jamais revenu gardait ses données sans limite | ✅ `inactivity.ts` : `last_active_at` noté à la connexion, à l'inscription et au rafraîchissement (`markActive`, une écriture par heure) ; avertissement par email 30 jours avant (`inactivity_notice_at`, posé seulement si l'email est parti) ; effacement par `anonymizeUser` après `INACTIVE_ACCOUNT_RETENTION_DAYS` (1095) et 30 jours d'avertissement — mêmes refus que la suppression demandée, pénalité d'hôte due ⇒ gardé, jamais un admin ; tracé `user.inactive_erase` ; tâche de conservation ; valeur 1-364 refusée au démarrage |
| AK-3 (D6) | Les CGU réservaient l'inscription aux majeurs sans que l'inscription le demande | ✅ Case « Je certifie avoir 18 ans ou plus et j'accepte… » (inscription et inscription admin), message du serveur sur `acceptTerms` |
| AK-4 (D7) | Aucun médiateur de la consommation n'était indiqué (L612-1, L616-1 C. conso.) | ✅ Réglages `mediator_name`, `mediator_url` (https), `mediator_address` (Admin → Réglages, publics par `GET /api/config`) ; `MediatorNotice` en pied de page et sur la page Litiges du cycliste ; rappel dans l'email de décision d'un litige (résolu, et désormais rejeté — le cycliste n'était pas prévenu d'un rejet) ; élément requis `mediator` de la liste de mise en ligne |
| AK-5 | Décisions D1 à D8 non consignées | ✅ `RELECTURE_JURIDIQUE.md` § 2 bis et § 3, `business/DECISIONS_JURIDIQUES.md` § 12 ; D1 (attestation), D3 → lot AL ; D4 → lot AM ; textes → lot AN |

Tests : `server/test/lot-ak-conformite.test.ts`, `src/pages/Disputes.test.tsx`, `Auth.test.tsx`,
`AuthAdmin.test.tsx`. Migration `20261211100000_lot_ak_conformite` (`users.last_active_at`,
`users.inactivity_notice_at`).
## Lot AL — Obligations d'intermédiaire : décisions D1 et D3, 2026-12-09

| # | Défaut | État |
|---|---|---|
| AL-1 (D3) | Le cycliste ne savait pas si l'hôte agissait en professionnel ou en particulier (L111-7 II, D111-8 C. conso.) | ✅ `profiles.host_status` déclaré par l'hôte (`PUT /profiles/me/host-info`, carte « Statut d'hôte » du Profil) ; badge sur la liste et la fiche, avec la mention « le droit de la consommation ne s'applique pas » face à un particulier ; seule la qualité est publique |
| AL-2 (D3, DAC7) | Aucune donnée pour la déclaration annuelle des revenus des hôtes | ✅ Raison sociale, SIRET (clé de Luhn), TVA, adresse (professionnel) ; date de naissance (majeur), NIF, adresse (particulier) ; export CSV `GET /compliance/dac7?year=` (par trimestre, ventes remboursées exclues, hôte effacé lu dans l'archive `tax_data`), tracé `dac7.export` |
| AL-3 (D1) | Aucune preuve d'assurance de l'hôte | ✅ `insurance_certificates` : dépôt PDF/JPEG/PNG en stockage privé (`evidence.ts`, signature PDF contrôlée, image ré-encodée), vérification admin (passage conditionnel), emails de décision, rappels à J-30 et à l'échéance (une fois chacun) ; montants minimaux annoncés (5 000 €/vélo, 50 000 €/sinistre, RC 1 M€), jamais un plafond opposé au cycliste |
| AL-4 (D1, D3) | Une fiche s'approuvait sans hôte identifié ni assuré | ✅ `assertHostCompliant` à l'approbation (409 avec ce qui manque) sous `HOST_COMPLIANCE_REQUIRED` — vrai par défaut et obligatoire en production (`assertProductionHostCompliance`, élément `host_compliance` de la liste de mise en ligne) |
| AL-5 (DSA art. 16-17) | Aucun moyen de signaler une fiche ou un avis | ✅ `content_reports` : `POST /reports` (avec ou sans compte ; adresse exigée sans compte ; doublon 409 ; 10/adresse/24 h ; accusé à texte fixe), file admin `/admin/conformite` sans l'adresse du signalant, décision motivée notifiée au signalant et à l'auteur si une mesure est prise, `GET /reports/mine` ; texte et adresse vidés un an après la décision |
| AL-6 (P2B art. 5, L111-7 II) | Critères de classement non publiés | ✅ Page `/classement` (lien de pied de page) : ordre par défaut = fiches les plus récentes, tris choisis, aucun placement payant |
| AL-7 (P2B art. 3) | Une hausse de commission ou de pénalité s'appliquait sans préavis aux hôtes | ✅ Hausse programmée au plus tôt 15 jours après l'annonce par email aux hôtes (`commission_settings.effective_from`, clé `host_cancel_penalty_scheduled`), retirable avant échéance ; la version en vigueur est lue par date (`inForceCommission`, `getSettings`) ; une baisse est immédiate ; `promoteDueHostTerms` (tâche des rappels) range ce qui est échu |
| AL-8 (RGPD) | Nouvelles données personnelles | ✅ Export (`host_info`, `insurance_certificates`, `content_reports`) et effacement (déclaration archivée dans `erased_account_archives.tax_data` pour un ancien hôte, attestations et fichiers supprimés, signalements détachés) |

Tests : `server/test/lot-al-intermediaire.test.ts` (22), `src/components/lotAL.test.tsx`,
`src/lib/lotALSync.test.ts` ; tests de commission adaptés (`pinCommissionRate` écrit la version en
base). Migration `20261212100000_lot_al_intermediaire`.

## Lot AM — Rétractation des pass : décision D4, 2026-12-09

| # | Défaut | État |
|---|---|---|
| AM-1 (L221-28 12°) | L'exclusion du droit de rétractation pour un stationnement daté n'était énoncée nulle part | ✅ Mention sous le formulaire d'une réservation à date déterminée (sur mesure, pass journée) et dans la FAQ de `/pass` (`DATED_PARKING_NO_WITHDRAWAL`, `src/lib/passWithdrawal.ts`) |
| AM-2 (L221-25) | Le pass démarrait au paiement, avant la fin du délai de rétractation, sans demande expresse du cycliste | ✅ Case non pré-cochée sur la fiche (`IMMEDIATE_START_LABEL`) ; `POST /passes` refuse (400) sans `immediate_start: true` ; demande horodatée par le serveur (`passes.immediate_start_requested_at`), tracée dans `pass.subscribe` |
| AM-3 (L221-18, L221-25) | Aucune rétractation possible : seule la résiliation en fin de période existait | ✅ `POST /passes/:id/withdraw` (`passWithdrawal.ts`) : dans les 14 jours, abonnement Stripe arrêté, pass clos à la date de la demande, période payée remboursée moins les jours entamés (`withdrawalSplit`), rien de dû sans demande de démarrage immédiat ; remboursement par `refundReservation({ passPeriod: true })` — seul chemin qui rembourse une période de pass, sur le PaymentIntent de sa facture (`invoicePayments`), reprise de la part hôte comprise ; période ramenée à la date (`completed`) ou annulée si tout est rendu ; rejouable (date posée une fois, clé `withdraw_…`) |
| AM-4 (directive 2023/2673) | Pas de fonction de rétractation en ligne | ✅ Bouton « Se rétracter du contrat ici » dans « Mes pass », confirmation « Confirmer la rétractation », délai affiché ; message selon les montants renvoyés par le serveur ; accusé de réception par email (support durable, L221-21 : `passWithdrawalEmailHtml`) |
| AM-5 (L215-1) | Aucun rappel avant la reconduction d'un pass annuel | ✅ `sendPassRenewalNotices` (tâche des rappels, `pass_renewal_notices_sent`) : email entre 75 et 31 jours du terme, une fois par période (`renewal_notice_for`, posé seulement si l'email est parti, tracé `pass.renewal_notice`) ; une reconduction sans rappel ouvre la résiliation à tout moment au prorata (`free_termination_since`, posé par `recordPassPeriod`, bouton « Résilier sans attendre ») |

Tests : `server/test/lot-am-retractation.test.ts` (10), `src/pages/MyPasses.lotAM.test.tsx`,
`src/lib/lotAMSync.test.ts` (prorata front = serveur), `ConciergeDetail.test.tsx` et
`e2e/pass.spec.ts` (case, exclusion, rétractation). Migration `20261213100000_lot_am_retractation`.

## Lot AN — CGU et politique de confidentialité : décisions D1 à D8, 2026-12-09

| # | Défaut | État |
|---|---|---|
| AN-1 (D4, L221-5) | Les CGU ne disaient rien du droit de rétractation | ✅ CGU § 8 : exclusion du stationnement daté (L221-28 12°), 14 jours pour les pass, bouton ou déclaration libre, remboursement sous 14 jours par le même moyen de paiement, prorata des jours entamés (L221-25), **formulaire type** de l'annexe à l'article R221-1 (`WITHDRAWAL_FORM_LINES`, `src/lib/legalTexts.ts`) ; § 7 : reconduction, rappel L215-1 et résiliation à tout moment à défaut |
| AN-2 (D1, D3) | Garde, assurance et qualité des hôtes absentes du texte ; « [Préciser le régime d'assurance] » | ✅ CGU § 1 (intermédiaire), § 4 (qualité professionnel/particulier), § 5 (classement `/classement`, avis, signalement), § 11 (conditions des hôtes : DAC7, minimums d'assurance lus dans `INSURANCE_MINIMUMS`, pénalité, annulations répétées, préavis de 15 jours, réclamations), § 13 (aucune limite au droit à réparation du consommateur) |
| AN-3 (D2, D6, D7) | « [pays applicable] », « [ville] », âge non précisé, médiation absente | ✅ CGU § 3 (18 ans ou plus, déclaratif ; suppression après 3 ans sans connexion), § 16 (droit français, protections du consommateur, Lyon entre professionnels, médiateur lu dans les réglages, comme le pied de page) |
| AN-4 (D5, D8) | Politique de confidentialité : « [durée] », hébergeur « [nom] », sous-traitants anonymes | ✅ Privacy § 4 (IONOS, Stripe, Resend, Mapbox, services push ; DPF + clauses contractuelles types), § 5 (durées du code), § 2 (données des hôtes, pass, signalements) |
| AN-5 (M1) | CGU § 7 muettes sur l'annulation après le début du créneau | ✅ CGU § 10 |
| AN-6 | Version affichée écrite à la main dans chaque page, sans lien avec `TERMS_VERSION` | ✅ `TERMS_VERSION` = `2026-12-09.1` ; version et date affichées lues dans `src/lib/legalTexts.ts`, comparées au serveur par `legalTexts.test.tsx` (avec le contenu D1–D8 et le formulaire). Les comptes existants acceptent la nouvelle version à la connexion (`TermsUpdateDialog`) |

Reste : relecture de l'avocat (`docs/RELECTURE_JURIDIQUE.md` § 2 ter) et mentions de l'éditeur
(§ 1) ; l'encart « soumis à la validation d'un conseil juridique » reste en bas des pages jusque-là.

## Invariants issus de ce plan (à ne pas régresser)

1. **Aucun secret de session dans le JSON** : le refresh token est cookie-only.
2. **Aucun mode mock silencieux** : en production, pas de paiement sans Stripe configuré.
3. **Aucune donnée personnelle dans un endpoint public** : les avis n'exposent pas d'email.
4. **Un versement ne part qu'une fois** : claim atomique + clé d'idempotence + id de transfert.
5. **Un lot ne peut pas être vide** : le montant est recalculé depuis les commissions rattachées.
6. **Une réservation annulée ou remboursée ne peut plus être payée.**
7. **Un échec de settlement dans le webhook n'est jamais silencieux** (5xx ou log + skip métier).
8. **Une commission ne passe `paid` que par un versement réel** (`processPayout`) : aucune route de marquage manuel.
9. **Un remboursement ne s'écrit que par `recordRefund`** (`refunds.ts`) : statut, commission et grand-livre ensemble ; `partially_refunded` dès qu'il reste quelque chose d'acquis.
10. **Une part hôte déjà versée n'est jamais remboursée sans être reprise** : reversal Stripe idempotent avant le remboursement ; refus ⇒ rien n'est émis.
11. **Un mouvement fait dans Stripe hors application s'écrit une seule fois** (référence Stripe + verrou par réservation) ; une contestation bancaire gèle la commission jusqu'à son issue.
12. **Une vente encaissée n'écrit sa commission et son grand-livre que par `recordSale`** (`settlement.ts`) ; une période de pass n'est écrite qu'une fois (`stripe_invoice_id` unique).
13. **Une entrée sur un site ne s'écrit que par `verifyAccess`** (`access.ts`) : une entrée acceptée hors ligne est revalidée à la resynchronisation, et `(pass_id, totp_counter)` unique empêche le rejeu. Le QR ne porte aucun secret.
14. **Un service non rendu par l'hôte est remboursé en entier**, commission comprise ; une non-présentation ne retient que des frais plafonnés (`noShowFee`), jamais tout par défaut.
15. **`total_amount` est le montant payé** : un dépassement constaté n'y entre pas tant qu'il n'est pas encaissé.
16. **La pénalité de l'hôte n'est jamais prise sur le remboursement du cycliste** et n'entre au grand-livre (`host_penalty`) qu'au versement qui la compense ; un lot vire toujours au moins 1 € (`MIN_NET_PAYOUT` ; `amount` = parts hôte − `penalty_amount`). Une pénalité plus grande qu'un lot se compense **en plusieurs fois** : la part rattachée (`offset_amount`) devient, au versement, une ligne de `host_penalty_offsets` (écrite uniquement par `settlePenaltyOffsets`), et la pénalité ne passe `settled` qu'une fois entièrement recouvrée.
17. **Le dépassement est une vente à part** : jamais ajouté à `total_amount`, écrit au grand-livre uniquement par `settleOverstay` (une fois, `pending → paid`), jamais sur une période de pass, et jamais une condition de restitution du vélo. Ses remboursements portent une référence `OVS-…` (`saleRefundWhere`) : ils ne comptent jamais dans ceux de la réservation, et inversement ; un remboursement du dépassement ne change que `overstay_status`.
18. **Aucune sanction sans les CGU qui la prévoient** (`acceptedSanctions`, `server/src/terms.ts`) : restriction pour dépassement impayé, blocage des nouveaux sites, procédure et suspension ne visent que l'utilisateur dont `terms_version` ≥ `SANCTIONS_TERMS_VERSION`. Une suspension n'est **jamais** automatique : seul un admin, après 7 jours d'observations et par un motif écrit. Une pénalité payée directement n'entre au grand-livre que par `settlePenaltyPayment` (`host_payment` = `host_penalty`, une fois) ; une pénalité en paiement direct (`payment_intent_id`) n'est plus rattachée à aucun lot.
19. **Un hôte effacé ne laisse rien de public** : sa fiche est fermée (410), sans nom, adresse, coordonnées ni photo (fichiers supprimés) ; seule l'archive légale `erased_account_archives`, en accès admin tracé et à durée légale, garde son identité. Comptabilité, réservations et avis restent.
20. **Une preuve n'est jamais publique ni obligatoire** : la photo d'un constat de non-présentation n'a pas d'URL (stockage privé, lu en flux par l'hôte du site ou un admin), n'est jamais exigée (sans elle, frais plafonnés à la première heure / au premier jour), ne déclenche aucune décision automatique et disparaît 30 jours après le constat ou la clôture d'un litige. Sa clé ne sort dans aucune réponse ni export.
21. **Un pass se contrôle sans `BarcodeDetector`** : le QR est un lien `/controle#qr=…` que tout appareil photo ouvre, le PIN reste toujours accepté, et le jeton ne voyage que dans le fragment (jamais dans une requête ni une URL envoyée au serveur). La page de retour après connexion n'est jamais une URL externe (`returnPath`).
22. **Le SMS n'est jamais un facteur unique** : login SMS différé ; le SMS ne servira qu'à la vérification du numéro ou aux notifications ; email + TOTP restent la référence (connexion, réinitialisation, 2FA). Aucun texte ne promet un code par SMS.
23. **Un remboursement de réservation ne s'émet que par `refundReservation`** : sous le verrou de la réservation, montant recalculé sur l'état frais, clé d'idempotence Stripe dérivée de l'état, écriture dans la même transaction. Jamais au seul grand-livre quand Stripe est actif (pas de PaymentIntent ⇒ 409).
24. **Une période de pass ne se rembourse pas dans l'application** : elle se résilie ; un remboursement fait sur sa facture dans Stripe est écrit par la synchronisation.
25. **Une fiche avec un historique ne se supprime jamais** : elle se ferme (410) ; la base refuse la suppression d'un site qui a des réservations.
26. **On n'ajoute personne à une organisation sans son accord** : invitation acceptée par un compte dont l'email vérifié est celui invité ; aucune réponse ne révèle l'existence d'un compte.
27. **Toute vérification d'un facteur (mot de passe, code 2FA) compte dans le verrouillage**, connexion ou non (`auth/lockout.ts`).
28. **Rien de public par défaut en production** : `/metrics` exige `METRICS_TOKEN` ; la CSP n'autorise que l'origine de l'API ; une fiche n'affiche que des photos de notre stockage.
29. **Un total affiché ne se calcule jamais sur la page reçue** : il vient du serveur, calculé en base sur tout le périmètre filtré.
30. **Une réponse arrivée pour un écran déjà quitté (site, page, recherche) est ignorée.**
31. **Un remboursement partiel ne retire pas le service restant** : dépôt, code et reçu restent disponibles (`paid` ou `partially_refunded`).
32. **Pas de code généré sans usage** : un composant `components/ui` non importé fait échouer les tests ; une dépendance n'entre que pour un import réel.
33. **Rien ne démarre en production sans sa configuration de production** : `NODE_ENV` explicite pour le serveur compilé ; secrets, Stripe, Resend et URLs https vérifiés au démarrage ; aucun mot de passe par défaut dans le seed.
34. **Une écriture qui ne vaut que si un email arrive attend sa livraison** : une mise en demeure n'est datée que si `sendEmail` a renvoyé `true`.
35. **Une tâche périodique survit aux redéploiements** : premier passage au démarrage (sauf les versements), un seul passage à la fois, attendu à l'arrêt.
36. **Une réservation garde les conditions acceptées** : remboursement, frais et dépassement se calculent sur ses `booked_*`, jamais sur la fiche du jour.
37. **On n'efface pas un compte à qui l'on doit, ou qui doit** : revenus à verser ou dépassement impayé ⇒ 409.
38. **Un paiement sans service est rendu** : facture de pass payée après la fin du pass, paiement sur réservation annulée — remboursés, jamais écrits en vente.
39. **Toute transition d'état disputée est un passage conditionnel** (`updateMany` sur l'état attendu, ou verrou) : le perdant reçoit 409 et n'écrit rien.
40. **Le serveur n'appelle que des adresses qu'il a choisies** : une URL fournie par un utilisateur (push) est vérifiée contre une liste d'hôtes, à l'inscription et à l'envoi.
41. **Une réponse publique ne porte aucun identifiant interne** (hôte, admin) ni motif de modération.
42. **Aucune liste publique ni export sans plafond** ; un export trop gros est refusé, jamais tronqué ; un export de données personnelles est tracé.
43. **Un échec de chargement n'est jamais un état vide** ni un formulaire vierge qu'on pourrait enregistrer : erreur et « Réessayer ».
44. **Une liste plafonnée ne fournit jamais un total** : les comptes viennent d'une route de comptage aux mêmes filtres (`/reservations/counts`, `due_total`), et l'écran dit quand il n'affiche pas tout.
45. **La pénalité de l'hôte porte sur ce qui reste payé** au moment de l'annulation (`acquiredAmount`, relu sous verrou), jamais sur le montant initial ; l'estimation affichée lit `acquired_amount`.
46. **Une liste du cycliste ne cache rien** : ce qu'il doit payer se lit sur un filtre en base, jamais sur une page plafonnée ; une liste plus longue que sa page le dit et se charge à la demande, dans un ordre stable (`created_at`, `id`).
47. **Un ancien membre du personnel ne garde aucune clé utile** : tout départ d'un détenteur de la clé PIN d'un site la renouvelle (`rotateSitePinKeys`) ; une entrée se vérifie avec la clé en vigueur à son heure, jamais avec une clé plus ancienne.
48. **Un versement ne dépend jamais d'un seul webhook** : l'état d'un compte Connect se relit chez Stripe quand le cache dit « pas prêt » ; il ne passe « prêt » que sur une réponse de Stripe.
49. **Aucun mouvement d'argent sans les verrous de ce qu'il touche, dans un ordre unique** : réservation → lot → commission → pénalité ; un lot vire le montant de ses commissions relu sous verrou ; une pénalité se solde au montant encaissé ; un remboursement émis par l'application finit toujours écrit au grand-livre.
50. **Aucune trace d'une personne là où elle n'a plus de lien** : un avis public ne la relie pas à ses autres avis ; un membre parti emporte ses sites ; un compte effacé ne laisse ni motif libre à son sujet ni organisation sans owner ; un mot de passe changé coupe toutes ses sessions, jetons d'accès et flux compris.
51. **Un écran ne contredit pas le serveur** : il offre ce que le serveur acceptera, sur la base que le serveur utilise (reste payé, compteurs en base) ; une réponse d'une vue quittée n'écrase pas la vue affichée ; un refus garde la saisie ; chaque page a son `<main id="contenu">` et son titre de niveau 1.
52. **Ce qui part en production est vérifié tel quel** : migrations égales au schéma, serveur compilé démarré avec ses garde-fous, code serveur linté ; une version des CGU, une migration ou une route ajoutée sans sa documentation fait échouer la CI.
53. **Un lot ne se verse qu'une fois et une reprise ne se perd pas** : un lot s'annule sous son verrou et jamais en cours de virement ; un virement au résultat inconnu laisse le lot en cours et se cherche chez Stripe avant tout nouvel essai ; une reprise de la part hôte sans remboursement est rendue ; toute reprise se décide sous verrou, après la garde « déjà écrite » ; une commission remboursée ne laisse rien d'acquis.
54. **Une mauvaise configuration se voit au démarrage, pas en service** : le serveur compilé ne tourne qu'en production (sauf opt-in explicite), refuse un code admin faible quand l'inscription admin est ouverte et un stockage des preuves public ; une sauvegarde se restaure dans une base vide, jamais par-dessus une base en service ; un ordre de fermeture de session atteint toutes les instances.
55. **Un compte ne prend que ce qui est à lui, et rien ne trahit son existence** : une fiche ne publie que des photos envoyées par son hôte ; un cookie de rafraîchissement ne tourne qu'une fois ; une adresse inconnue se verrouille et se vérifie au même coût qu'un compte ; la 2FA attend une adresse prouvée ; l'export rend tout ce qui est gardé sur la personne, l'effacement retire tout texte qui la désigne.
56. **Un euro ne se perçoit qu'une fois et ne se perd pas en route** : une pénalité est compensée **ou** payée, jamais les deux, et un paiement abandonné la rend compensable ; un remboursement ne ferme pas un dépôt en cours ; une reprise sans remboursement est rendue ; chaque somme remboursée sort du compte où elle était acquise ; un lot à 0 € se clôt ; le rapprochement couvre toute vente encaissée (pass compris) sans confondre contestation et remboursement.
57. **Un écran ne promet que ce qui est vrai côté serveur** : toute requête authentifiée renouvelle sa session ; un 401 ne veut dire que « jeton refusé » ; une action réussie met la session à jour ; une saisie refusée reste dans son champ ; un bouton n'apparaît que si le serveur l'acceptera, un état « activé » que si le serveur l'a enregistré ; un chargement qui échoue le dit, en français.
58. **Une panne ou une mise à jour ne prend pas le service en otage** : Redis tombé, l'API répond (limiteur ouvert, sondes jamais limitées) ; une IP partagée ne déconnecte personne ; une seule origine publique ; une version déployée est un tag, se construit à côté et se défait ; un cron fait exactement ce que fait le planificateur, avec un jeton de tâche, jamais celui d'une personne.
59. **Reprendre son compte coupe tout ce que l'autre y avait branché** : sessions, notifications push, second facteur et compte de versement posés avant la preuve de l'adresse ; une donnée de facturation ne sort qu'aux rôles qui facturent ; une donnée saisie par une personne lui est restituée et s'efface avec elle, même sur un site qui ne lui appartient plus ; une adresse inconnue se comporte en tout point comme un compte.
60. **Une preuve ne vaut que pour qui la présente, et un texte public passe par la modération** : un lien reçu par email n'agit que sur le compte connecté qui l'a demandé ; une garde de comptage se vérifie sous le verrou de l'action qu'elle protège, en ne comptant que des comptes actifs ; un texte affiché au public vient d'une liste ou d'un champ modéré ; aucune action d'un tiers ne fait partir d'emails sans plafond par destinataire ; aucun secret ne quitte le serveur dans une trace.
61. **Un même argent ne bouge qu'une fois, et un échec ne reste pas muet** : un remboursement émis mais non écrit se retrouve par sa clé avant d'être rattrapé ; un paiement abouti se règle avant d'en ouvrir un autre ; un paiement sans vente à régler est rendu ; une clé d'idempotence change après un refus certain, jamais après un résultat inconnu ; un appel Stripe tient dans la transaction qui l'attend ; un remboursement refusé par la banque alerte ; une date de fin ne recule pas sur un événement en retard.
62. **Une panne n'est pas un refus, et l'écran ne promet que ce que le serveur fait** : seul un refus explicite du serveur efface une session, retire un accès enregistré ou refuse une entrée — une erreur passagère garde l'état et laisse la décision au mode hors ligne ; un texte annonce l'effet réel de l'action (résiliation, montant net payé) ; un réglage plateforme publié est appliqué par le serveur.
63. **Ce que la doc d'exploitation fait lancer tourne vraiment, et une configuration fausse s'arrête au démarrage** : commandes de sauvegarde et de restauration testées telles que documentées (chemins de la disposition par versions, inscriptibles par `deploy`) ; intervalles, clé Stripe et origine CORS vérifiés au démarrage ; une tâche n'a qu'un verrou, quelle que soit la voie qui la lance ; un secret ne passe jamais dans une adresse.
64. **Un résultat inconnu n'est jamais pris pour un refus** : tant que Stripe n'a pas dit non, l'argent a peut-être bougé — une reprise de la part hôte reste prise (inscrite, tranchée après le délai de grâce), un lot reste en cours, et tout virement se cherche chez Stripe avant d'être fait ; une clé d'idempotence déjà consommée par une opération défaite n'est jamais rejouée ; aucun lot n'est créé tant que Stripe connaît un virement que la base ignore.
65. **Un droit délégué s'éteint avec celui qui l'a donné** : une invitation ne s'accepte que si son auteur peut encore l'envoyer (relu sous verrou) ; toute suspension d'un détenteur de la clé PIN la renouvelle, et un appareil refusé oublie son paquet ; un lien de réinitialisation ne sert qu'une fois et meurt avec tout changement de mot de passe.
66. **L'exploitation échoue tôt et fort** : une variable mal écrite ou dangereuse refuse le démarrage (`numberEnv`, `assertProductionTrustProxy`) ; tout appel à un service externe a un délai ; une erreur de base est journalisée et dit « réessayez » quand elle est passagère ; une tâche périodique ne relit pas sans fin ce qu'elle a dû laisser de côté ; une recherche de la base a son index ; un déploiement est seul, se rétablit s'il ne répond pas, et un build sans API publique est refusé.
67. **L'écran ne propose que ce que le serveur acceptera, et ne perd rien** : une action réservée (réserver, couper un accès) n'est offerte qu'au rôle que le serveur accepte ; un montant affiché après remboursement est le net ; une file hors ligne ne se réécrit jamais d'après une copie, et un refus d'habilitation n'est pas un refus de l'entrée ; tout chargement qui échoue offre « Réessayer » ; une notification ne quitte jamais une page en cours.
68. **L'hôte n'est payé que pour un service rendu, et aucun argent n'est gardé sans écriture** : une commission n'entre dans un lot qu'après la fin de sa prestation (sauf période de pass et dépassement) ; un paiement reçu pour une dette qui n'existe plus, ou insuffisant, est rendu et signalé ; un dégel ou un changement de statut d'argent se fait sous verrou, depuis l'état attendu seulement.
69. **Une absence n'est jamais remboursée par une annulation, et un doute n'est jamais un refus** : passé 15 minutes après le début, une réservation payée ne s'annule plus par le cycliste (non-présentation) ; une reprise de la part hôte au résultat inconnu est relue chez Stripe ou réessayée, jamais écrite « refusée » ; une reprise rendue à l'hôte (groupe `clawback_return_<reprise>`) n'est ni réutilisée, ni rendue deux fois.
70. **Un verrou se pose avant le secret, et un effacement va jusque chez les prestataires** : toute vérification d'un mot de passe ou d'un code réserve d'abord sa tentative en base (au plus le seuil d'essais vérifiés, même simultanés) ; un compteur saturé devient un verrou qui expire ; les données d'une personne effacée sont retirées aussi des services externes qui les gardaient (client Stripe), ou l'échec est tracé et signalé ; une action qui appelle un service externe a un plafond ; un secret se compare à temps constant.
71. **Un écran ne dit « fait » que si le serveur l'a fait, et « dû » que si c'est versable** : un message de succès se décide sur la réponse (lot créé, virement `paid`, pénalité `settled`), jamais sur la seule absence d'erreur ; une action que le serveur refuse n'est pas proposée ; une fiche fermée n'est plus à modérer ; un montant « à verser » ne compte que ce qui entre au prochain lot, et une part gelée est dite comme telle.
72. **Une configuration invalide ne démarre pas, et la liste de mise en ligne dit tout ce que la production refuserait** : durées, SameSite, pilote de stockage et jetons vérifiés au démarrage ; tout appel à un service externe (S3 compris) a un délai ; les scripts lisent le fichier d'environnement sans l'exécuter, par un seul lecteur (`env-file.sh`).
73. **Une donnée personnelle a une durée, et un consommateur sait à qui s'adresser** : passages, IP/emails d'audit et comptes inactifs ont une durée par défaut (90 j, 1 an, 3 ans) ; un compte inactif n'est effacé qu'après un avertissement parti depuis 30 jours, par `anonymizeUser` et ses refus, jamais un admin ; le médiateur est un réglage public, rappelé à chaque décision de litige, exigé avant la mise en ligne ; aucun plafond d'indemnisation n'est opposé au cycliste.
74. **L'hôte est identifié, assuré et prévenu ; le contenu se signale** : une fiche ne s'approuve en production qu'avec un statut d'hôte complet et une attestation d'assurance acceptée en cours de validité ; le public ne voit de l'hôte que sa qualité ; une attestation n'a jamais d'URL ; une hausse des conditions faites aux hôtes (commission, pénalité) n'entre en vigueur qu'après 15 jours de préavis annoncé, une baisse tout de suite, et toute lecture du taux passe par la version en vigueur à la date (`inForceCommission`) ; un signalement est tranché par une décision motivée notifiée, jamais avec l'adresse du signalant servie à l'admin.
75. **Un abonné se rétracte en un clic et n'est jamais reconduit sans le savoir** : un pass ne commence avant la fin du délai de rétractation que sur demande expresse horodatée par le serveur ; pendant 14 jours le cycliste se rétracte depuis « Mes pass », l'abonnement s'arrête et la part non écoulée lui revient par le seul chemin de remboursement (`refundReservation`, `passPeriod` réservé à la rétractation) ; sans demande, rien n'est dû ; un pass annuel reçoit son rappel de reconduction entre trois mois et un mois avant le terme, et à défaut se résilie à tout moment au prorata ; un stationnement daté n'ouvre pas de rétractation, et l'écran le dit avant la réservation.
76. **Les pages légales disent ce que fait le code, à la version horodatée** : `/cgu` et `/confidentialite` affichent la version de `src/lib/legalTexts.ts`, égale à `TERMS_VERSION` du serveur ; toute modification de leur texte relève les deux (les comptes acceptent la nouvelle version à la connexion) ; aucun plafond d'indemnisation n'y est opposé au consommateur ; le formulaire de rétractation reprend le modèle réglementaire.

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
| P1-8 | **Surcoût de dépassement** : soit l'encaisser (intent + commission + grand-livre), soit le sortir du montant facturé. | ✅ | **Encaissé à part** : le check-out ne touche jamais `total_amount` ; après 15 min de tolérance, l'heure entamée est due au tarif horaire, plafonnée (1 jour, 7 au-delà de 24 h réservées), jamais sur un pass. Paiement séparé (`/payments/:id/overstay/*`), vente écrite une fois par `settleOverstay` → `recordSale` (commission `overstay_reservation_id`, grand-livre `OVS-…`), reçu distinct, abandon tracé par l'hôte ; `server/src/overstay.ts`, `server/test/overstay.test.ts`. **Suite livrée** : relances automatiques d'un impayé à 3 et 10 jours (`sendOverstayReminders`, sans blocage de compte), remboursement total ou partiel par un admin (`refundOverstay` → `recordRefund({ sale: 'overstay' })`, part hôte reprise avant), remboursements et contestations faits dans Stripe sur le paiement du dépassement routés vers cette vente (`stripeSync.ts`), suivi admin (`GET /admin/overstays`) ; `server/test/overstay-recovery.test.ts`. **Reste** : recouvrement au-delà des relances (blocage de nouvelles réservations, contentieux) — non décidé, [DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) §3. |
| P1-9 | **Annulation à 100 % de frais** : écrire `cancellation_fee` et solder la commission (aujourd'hui aucune écriture, owner payé en entier). | ✅ | Décision : frais partagés **au prorata** (l'hôte garde sa part nette, la part plateforme passe en `cancellation_fee`), une seule règle de 0 à 100 %. `server/src/refunds.ts` (`recordRefund`), `server/test/cancellation-refunds.test.ts`. |
| P1-10 | **Statut de remboursement partiel** : écrire `partially_refunded` sur annulation partielle, garder le reçu lisible, autoriser l'arbitrage d'un litige partiel (ou l'interdire franchement). | ✅ | Arbitrage **autorisé** sur le reste payé ; reçu PDF avec « Remboursé / Net payé » ; annulation et remboursement admin d'une réservation `partially_refunded`. `cancellation-refunds.test.ts`, `pricing-cancellation.test.ts`, `Receipt.test.tsx`. |
| P1-11 | **Expiration des réservations `pending`** (TTL 15–30 min) + annulation/no-show côté owner. | 🟡 | Expiration **livrée** : 30 min (`PENDING_RESERVATION_TTL_MINUTES`), `server/src/reservationExpiry.ts`, `server/test/reservation-expiry.test.ts`. Annulation par l'hôte **livrée** (`POST /reservations/:id/owner-cancel`, remboursement intégral commission comprise) et non-présentation **livrée** (`POST /reservations/:id/no-show`, grâce 2 h / 24 h, frais plafonnés, solde remboursé) : `server/src/routes/reservations.ts`, `server/test/host-decisions.test.ts`, `host-decisions-stripe.test.ts` ; CGU §7. Boutons **livrés** dans l'agenda de l'hôte (`src/pages/OwnerAgenda.tsx`, `src/components/HostDecisionDialog.tsx`, règles d'affichage `src/lib/hostDecisions.ts`). Pénalité de l'hôte **livrée** (`server/src/penalties.ts`, `routes/penalties.ts`, `server/test/host-penalty.test.ts`) : barème dans les réglages plateforme, compensée sur les versements, remise admin tracée. **Reste** : recouvrement d'une pénalité qu'aucun versement ne couvre, deux tentatives de contact tracées, réduction des frais si la place est relouée ([DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) §1-2). |
| P1-12 | **Re-validation après modification matérielle** d'une fiche approuvée (adresse, tarifs, photos). | ✅ | Nom, description, adresse, coordonnées, photos ou tarifs modifiés par l'hôte ⇒ fiche `pending`, hors ligne jusqu'à réapprobation ; capacité, équipements, annulation et mise hors ligne sans relecture ; un admin modifie sans relecture. `server/src/routes/concierges.ts` (`REVALIDATED_FIELDS`), `server/test/concierge-revalidation.test.ts`. |
| P1-13 | **Retirer les routes « marquer une commission payée »** (sans virement ni écriture) et le hook mort. | ✅ | `commissions.ts`, `useCommissions.tsx`, `api.ts` ; `server/test/commissions-settlement.test.ts` (routes 404, lot annulé repris par le suivant). |
| P1-14 | **Clawback réel** : reversal Stripe ou créance explicite quand une commission déjà versée est remboursée. | ✅ | Décision : **reversal Stripe** du transfert du lot, avant le remboursement, idempotent ; refus ⇒ 409 sans rien émettre. Le litige n'est plus bloqué après versement. `refunds.ts` (`clawbackOwnerShare`), `server/test/clawback.test.ts` (SDK simulé), `disputes.test.ts`. |
| P1-15 | **RGPD** : retirer `calendarSecret` de l'export, effacer `special_requests`, `disputes.reason/resolution`, les PII d'`audit_logs`; documenter les durées. | ✅ | `server/src/gdpr.ts` (export sans secret iCal ; effacement des textes libres, IP et email du journal d'audit ; refus sous litige ouvert), `server/test/gdpr.test.ts` ; durées réelles dans `docs/RELECTURE_JURIDIQUE.md` §3. Reste hors code : fixer les durées (D5) et les purges par ancienneté. |
| P1-16 | **2FA** : échecs comptés dans le verrouillage, anti-rejeu du pas TOTP, mot de passe exigé pour activer/désactiver, révocation des autres sessions. | ✅ | `routes/auth.ts`, `auth/mfa.ts` (`consumeTotp`), migration `user_last_totp_step` ; `refreshTokens.ts` : seul un jeton déjà tourné révoque la famille ; `server/test/mfa.test.ts`. |

## Lot 3 — Qualité et documentation

| # | Sujet | État |
|---|---|---|
| Q-1 | Tests de concurrence (`/confirm` simultané, `runPayouts` concurrent, double `processPayout`) | ✅ `server/test/concurrency.test.ts` : dernière place disputée (201 + 409), réservations simultanées avec de la place (toutes acceptées), double `/confirm` (une commission, un jeu d'écritures), double `processPayout` (un versement). Deux défauts corrigés au passage : un conflit de sérialisation (P2034) sur `POST /reservations` est rejoué (3 essais) au lieu de répondre 400 ; le perdant d'un double règlement (P2002 sur la commission) rend la réservation réglée au lieu de 409. |
| Q-2 | Tests de la branche Stripe réelle (SDK mocké : intent, refund, transfer, webhook) | ⏳ |
| Q-3 | Rafraîchir `DOCUMENTATION_FONCTIONNELLE.md` (§7 et §8 périmés), README, compteurs du `PLANNING.md` | ✅ lot 1 (voir ces fichiers) |
| Q-4 | Factoriser les gardes de rôle front (`ProtectedRoute`) et le calcul de prix partagé | ⏳ |
| Q-5 | Accessibilité : `lang="fr"`, modale de réservation (`role="dialog"`, focus, Échap), étoiles et badges clavier | ✅ `lang="fr"` ; la fiche prend le focus à l'ouverture, le garde (Tab / Maj+Tab) et le rend à la fermeture ; note d'avis en groupe radio nommé, utilisable aux flèches ; filtres d'équipements en vrais boutons (`aria-pressed`) ; notes affichées avec un équivalent texte. Reste hors périmètre : audit complet (contrastes, lecteur d'écran réel). |
| Q-6 | Épingler `TZ=UTC` pour les tests front : `OwnerCommissions` attend un format `fr-FR` calculé en UTC et échoue sur un poste en Africa/Lagos. | ✅ `vitest.config.ts` (`process.env.TZ = "UTC"`) |
| Q-7 | Tests front instables en local : 7 à 30 dépassements du délai de 5 s selon les passages (même avec `--maxWorkers=4`) ; chaque fichier fautif passe isolé. Cause : le premier test de chaque fichier paie le démarrage (jsdom, Radix, user-event), jusqu'à ~6 s. | ✅ `vitest.config.ts` (`testTimeout: 15000`, le backend fixe déjà 30 s) |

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

# Prompt d'implémentation — décisions juridiques

**Objet** : transformer les décisions de [`DECISIONS_JURIDIQUES.md`](./DECISIONS_JURIDIQUES.md)
en code, sans casser les invariants du dépôt. Ce document contient **un prompt par lot** :
un lot = une branche = une PR. Le prompt est prévu pour Claude Code, mais reste lisible
par un humain.

## Mode d'emploi

1. Ouvrir une session Claude Code neuve par lot.
2. Coller le **prompt 0** (cadrage) et attendre le plan.
3. Coller le prompt du lot après validation du plan.
4. Vérifier le diff, lancer les tests, relire les chemins d'argent.
5. Mettre à jour `DECISIONS_JURIDIQUES.md` / `PLAN_CORRECTION.md` dans la même PR.

---

## Prompt 0 — Cadrage (à coller d'abord, sans code)

```text
Tu es développeur senior sur BikeConciergerie (C:\wamp64\www\bike-safe-spot).
Lis dans cet ordre : @CLAUDE.md, @docs/PLAN_CORRECTION.md,
@docs/business/DECISIONS_JURIDIQUES.md, @docs/DOCUMENTATION_TECHNIQUE.md,
@server/src/refunds.ts, @server/src/routes/reservations.ts,
@server/src/routes/validation.ts.

Objectif : produire un plan d'implémentation des décisions juridiques, sans coder.
Découpe en 3 lots :
A. Annulation par l'hôte + no-show (P1-11 restant).
B. Surcoût de dépassement (P1-8).
C. Portail employeur + factures (B4).

Pour chaque lot : fichiers exacts, champs Prisma/migration, routes API (méthode, chemin,
rôle, codes 400/403/404/409), règles de remboursement, tests back/front, impacts CGU.
Signale les points qui demandent une décision produit et ce qui est hors périmètre.
Ne code rien. Attends ma validation.
```

---

## Prompt 1 — Annulation hôte, no-show, surcoût (lots A + B)

```text
Contexte : appliquer les décisions de @docs/business/DECISIONS_JURIDIQUES.md (§1 à §3).
Lis @CLAUDE.md, @server/src/refunds.ts, @server/src/routes/reservations.ts,
@server/src/routes/validation.ts, @src/pages/Reservations.tsx,
@src/pages/OwnerValidation.tsx, @src/pages/Terms.tsx.

### Règle 1 — Annulation par l'hôte : remboursement intégral

- Ajouter `POST /api/reservations/:id/owner-cancel`, réservé à l'hôte du site ou à un admin.
  Corps : `{ reason: string }` (3 à 500 caractères).
- Refuser (409) si la réservation n'est pas `pending`/`confirmed`, ou si elle est déjà
  annulée/remboursée.
- Rembourser **100 % de `acquiredAmount(reservation)`**, commission comprise :
  - `assertRefundable` puis `clawbackOwnerShare(reservation, acquired, 'prorata')` ;
  - refund Stripe total avec `metadata: APP_REFUND_METADATA` ;
  - `recordRefund(tx, { refund: acquired, rule: 'prorata', cancellation: true, ... })`.
- Statut `cancelled`, `payment_status` `refunded` (ou `partially_refunded` si un remboursement
  antérieur a déjà consommé une partie), `cancelled_by = 'owner'`, `cancellation_reason`.
- Audit `reservation.owner_cancel` (acteur, motif, montant) et email au cycliste avec le
  montant et le délai de 14 jours.
- La **pénalité hôte** est hors périmètre de ce lot : la documenter dans le contrat hôte,
  ne pas l'inventer en code.

### Règle 2 — No-show : frais plafonnés, jamais « tout » par principe

- Ajouter `POST /api/reservations/:id/no-show`, réservé à l'hôte/admin.
  Corps : `{ note: string }` (preuve/constat, 3 à 500 caractères).
- Refuser (409) avant la fin du délai de grâce :
  - 2 h après `start_date` si la durée est ≤ 24 h ;
  - 24 h après `start_date` sinon.
- Refuser si `pass_id` n'est pas nul (un pass ne se traite pas comme un no-show ponctuel).
- Calculer `fee` :
  - durée ≤ 24 h : `min(total, max(hourly_rate, round(total * 0.5, 2), 5))` ;
  - durée > 24 h : `min(total, max(daily_rate, round(total * 0.25, 2), 7 * daily_rate))`.
- Rembourser `acquired - fee` (0 possible) via `recordRefund`, `cancellation: true`,
  `rule: 'prorata'` ; statut `cancelled`, `cancelled_by = 'owner'`,
  `cancellation_reason = 'no_show'`, `no_show_at = now`.
- Audit `reservation.no_show` avec le montant retenu et la note.
- La commission ne porte que sur le montant retenu (le prorata de `recordRefund` le fait) ;
  ne jamais prendre de commission sur la partie remboursée.

### Règle 3 — Surcoût : le sortir du montant affiché

- Dans `check-out`, **ne plus modifier `total_amount`**. Calculer le dépassement et
  l'écrire dans une nouvelle colonne `overstay_amount` (Decimal, défaut 0), avec
  `overstay_hours` (Int, défaut 0).
- Réponse : `{ success, surcharge, overstay_hours, billable: false }`.
- Aucune commission, aucune écriture au grand-livre, aucun reçu modifié pour ce montant.
- Front `OwnerValidation` : remplacer « s'ajoute au montant et reste à percevoir » par
  « Dépassement constaté : X € — non inclus dans le montant payé, à régler avec l'hôte ».
  Ne pas afficher un total incluant le surcoût.
- Le reçu (`/payments/:id/receipt`) doit continuer à afficher le montant réellement payé.

### Base de données

- Migration `owner_cancel_no_show_overstay` :
  - `reservations.cancelled_by` (String nullable : cyclist|owner|admin|system) ;
  - `reservations.cancellation_reason` (String nullable) ;
  - `reservations.no_show_at` (DateTime nullable) ;
  - `reservations.overstay_amount` (Decimal(10,2), défaut 0) ;
  - `reservations.overstay_hours` (Int, défaut 0).
- Pas de suppression/renommage de colonne. `prisma migrate dev`, pas `db push`.

### Front

- `Reservations` : afficher le motif d'annulation et le montant remboursé.
- `OwnerValidation` / fiche réservation hôte : boutons « Annuler la réservation » et
  « Marquer no-show », avec motif/note obligatoire et confirmation.
- Aucune action destructive sans confirmation.
- Textes français, états loading/erreur, accessible clavier.

### CGU

- Ajouter les sections annulation par l'hôte (100 %, commission comprise, 14 jours),
  no-show (barème plafonné, grâce, contestation) et dépassement (hors montant payé,
  règlement séparé).
- Bumper `TERMS_VERSION` dans `server/src/routes/auth.ts` et la date affichée dans
  `Terms.tsx`.

### Tests obligatoires

- Annulation hôte : remboursement total, commission annulée, grand-livre équilibré,
  clawback si part versée, 403 pour un autre hôte, 409 si déjà annulée.
- No-show : grâce, plafond horaire/journalier, pass refusé, commission sur le seul
  montant retenu, remboursement du solde.
- Surcoût : `total_amount` inchangé, `overstay_amount` renseigné, reçu inchangé, pas
  d'écriture grand-livre.
- Non-régression : annulation cycliste, litiges, remboursements admin, reçu.

### Definition of Done

- `cd server && npx tsc --noEmit` et `npm test` verts ;
- `npm run typecheck`, `npm run lint`, `npm test` front verts ;
- migration appliquée sur base vierge ;
- `CLAUDE.md` mis à jour (règles d'annulation/no-show/surcoût) ;
- `PLAN_CORRECTION.md` P1-11/P1-8 mis à jour.

### Interdits

- Ne pas toucher au refresh token, au mock Stripe, au ledger hors `recordRefund`.
- Ne pas ajouter de dépendance.
- Ne pas modifier le montant payé d'une réservation existante.
- Ne pas facturer le surcoût dans ce lot.
```

---

## Prompt 2 — Portail employeur et factures (lot C / B4)

```text
Contexte : implémenter le portail employeur B4 selon
@docs/business/DECISIONS_JURIDIQUES.md §4.
Lis @CLAUDE.md, @server/prisma/schema.prisma (Organization, Contract, Invoice, Pass),
@server/src/passes.ts, @server/src/settlement.ts, @server/src/routes/organizations.ts.

### Modèle

- La **plateforme est le vendeur** : l'employeur est le client, le salarié le bénéficiaire.
- Ne pas créer d'abonnement Stripe pour un pass employeur : le salarié paie 0.
- `Contract` : sièges, prix par salarié, subvention, période, statut (`draft|active|ended`).
- `Invoice` : numéro séquentiel, période, HT/TVA/TTC, statut (`draft|open|paid|void`),
  `stripe_invoice_id` optionnel. Un avoir est une facture négative/`void` + crédit.

### Routes

- `POST /api/organizations/:id/contracts` (owner/manager de l'employeur, admin) ;
- `GET /api/organizations/:id/contracts` ;
- `PATCH /api/organizations/:id/contracts/:contractId` (statut, sièges) ;
- `POST /api/organizations/:id/employees/import` : CSV `email,nom` ; crée les invitations
  ou rattache les comptes existants ; refuse les doublons et les emails invalides ;
- `POST /api/organizations/:id/passes` : active un pass employeur pour un salarié et un
  site, sans paiement Stripe ;
- `POST /api/organizations/:id/invoices` (admin) : génère la facture de la période ;
- `GET /api/organizations/:id/invoices` et `GET /:invoiceId/pdf` ;
- `POST /api/organizations/:id/invoices/:invoiceId/mark-paid` (admin) : encaissement
  hors Stripe (virement/SEPA), avec référence de paiement obligatoire.

### Règles d'argent

- À l'encaissement d'une facture employeur, activer les pass et écrire le revenu **une
  seule fois** (`recordSale` / `recordPassPeriod`, clé d'idempotence = numéro de facture).
- Le prix par salarié et la subvention viennent du `Contract` ; ne pas les recalculer côté
  client.
- Le salarié ne reçoit **aucune facture** ; l'employeur reçoit la facture ; le salarié
  reçoit une attestation d'utilisation.
- Si un salarié part : le pass s'arrête à la fin de la période payée ; pas de remboursement
  automatique sans avoir.

### Facture valide (France)

Mentions obligatoires : vendeur (SIRET, TVA), client (SIRET, TVA), numéro séquentiel,
date, période, description (sièges/site), quantité, prix unitaire HT, TVA, total HT/TTC,
conditions et pénalités de retard. PDF lisible. Pas de facture à un salarié.

### Hors périmètre

- PDP / facturation électronique (prévoir un adaptateur, pas l'implémenter) ;
- titres-mobilité et FMD (partenariat séparé) ;
- paie et avantage en nature.

### Tests

- Isolation entre employeurs (404/403) ;
- import CSV (doublons, email invalide, formule Excel) ;
- numérotation continue et unique ;
- activation d'un pass sans débit Stripe ;
- facture payée ⇒ revenu écrit une seule fois ;
- départ d'un salarié ;
- PDF avec mentions obligatoires.

### Definition of Done

- typecheck/tests back et front verts ; migration sur base vierge ;
- `CLAUDE.md` mis à jour (règles B4) ; `PLAN_CORRECTION.md` B4 mis à jour ;
- aucune facture sans numéro, aucun pass employeur facturé au salarié.
```

---

## Prompt 3 — Revue avant merge

```text
Relis cette branche comme un auditeur juridique et financier. Cherche :
- un remboursement qui ne rend pas au cycliste la totalité de ce qu'il a payé ;
- une commission conservée sur un service non rendu ;
- un no-show non plafonné ou sans preuve ;
- un surcoût ajouté au montant payé ou au reçu ;
- une facture employeur sans numéro ou avec des mentions manquantes ;
- un pass employeur débité sur la carte du salarié ;
- une écriture comptable en double ou un grand-livre déséquilibré.
Donne un tableau finding / gravité / preuve / correctif. Ne modifie rien.
```

## Definition of Done commune

```text
- [ ] `cd server && npx tsc --noEmit` et `npm test` verts
- [ ] `npm run typecheck`, `npm run lint`, `npm test` (front) verts
- [ ] migration appliquée sur base vierge (`prisma migrate dev`)
- [ ] tests des 403/404/409 et des invariants financiers
- [ ] aucun secret, aucun console.log, aucun any non justifié
- [ ] CGU à jour + `TERMS_VERSION` bumpé
- [ ] `CLAUDE.md` et `PLAN_CORRECTION.md` à jour
- [ ] PR avec description, captures UI, rollback migration
```

## Ordre recommandé

| Semaine | Prompt | Livrable |
|---|---|---|
| 1 | 0 + 1 | Annulation hôte + no-show + surcoût séparé |
| 2 | 2 | Contrats employeur, factures, activation des pass |
| 3 | 3 | Revue juridique/financière et corrections |
| 4 | — | PDP / e-invoicing, titres-mobilité (lots séparés) |

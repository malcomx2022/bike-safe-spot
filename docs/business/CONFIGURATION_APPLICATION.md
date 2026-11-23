# Nouvelle configuration de l'application — « Pass & Operations »

**Date** : 2026-11-20 · **Objet** : aligner le produit sur le modèle rentable identifié
(marché français, unit economics, one-pager investisseur).

## 1. Le changement de cap

Aujourd'hui, BikeConciergerie est une **marketplace de places à l'heure** : le cycliste paie
6 €, la plateforme encaisse ~1 €, le propriétaire fixe ses tarifs. C'est un bon produit, mais
un mauvais business en France : le prix public de référence est de 10 €/mois, souvent gratuit
avec un abonnement transport, et le micro-paiement ne finance ni l'acquisition ni le support.

La nouvelle configuration fait passer l'application de « place à l'heure » à
**« abonnement + opérations »** :

> **BikeConciergerie Pass & Operations** — la plateforme qui vend des **pass vélo** aux
> employés, aux opérateurs et aux cyclistes, et qui donne aux sites les outils pour les
> exploiter (accès, occupation, facturation, services).

Le payeur n'est plus seulement le cycliste : c'est **l'employeur**, **l'opérateur de
parking**, **le bailleur**. Le cycliste reste l'utilisateur final, pas la principale source
de revenu.

## 2. Avant / après

| Dimension | Aujourd'hui | Configuration proposée |
|---|---|---|
| Positionnement | Marketplace de conciergeries | **Pass + logiciel d'exploitation** de places sécurisées |
| Client payant | Cycliste | **Employeur, opérateur, bailleur** (+ cycliste) |
| Unité de vente | Réservation horaire | **Pass mensuel/annuel**, contrat B2B, SaaS site |
| Prix moyen | 6–18 €/réservation | **25 €/mois** (pass), **149 €/mois** (site), **3 €/salarié** |
| Commission | 15 % + 0,50 € | 18 % (Host) ou 8–10 % (Pro) + SaaS |
| Reversements | Au fil des commissions | **Mensuel, seuil 50 €** |
| Rôles | cyclist / owner / admin | **cyclist / host / operator / employer / admin** |
| Navigation | 3 espaces | **4 espaces** : cycliste, opérateur, employeur, admin |
| Cœur produit | réservation + QR | **pass, accès, occupation, facturation, services** |
| KPI | réservations | **pass actifs, places occupées, ARPU/site, churn, marge** |

## 3. Nouvelle architecture de rôles et d'objets

### Rôles

| Rôle | Qui | Ce qu'il fait |
|---|---|---|
| **Cyclist** | Salarié, étudiant, riverain, touriste | Trouve un site, souscrit un pass, accède avec QR/PIN, réserve un service |
| **Host** | Commerce, hôtel, petite résidence | Publie 1 site (≤ 10 places), fixe ses tarifs, suit ses revenus |
| **Operator** | Parking, foncière, réseau multi-sites | Gère N sites, l'équipe, les accès, le pricing, les revenus consolidés |
| **Employer** | DRH, CSE, RSE, facility management | Achète des pass pour ses salariés, suit budget et impact, reçoit les factures |
| **Admin** | Équipe plateforme | Contrats, sites, finance, conformité, support |

Un utilisateur peut cumuler des rôles (un operator est aussi cycliste), mais **un espace =
un rôle actif**. Le rôle reste porté par l'organisation, jamais par le client.

### Objets métier à ajouter

```
Organization        opérateur, employeur, bailleur, assureur (SIRET, TVA, facturation)
OrganizationMember  owner | manager | staff | billing
Site                lieu physique : adresse, GPS, capacité, horaires, type d'accès
PassPlan            pass mensuel / annuel / entreprise (prix, durée, avantages)
Pass                instance d'un pass pour un cycliste (statut, dates, auto-renew)
Contract            contrat B2B : employeur ↔ sites, quota, subvention, période
Invoice             facture B2B (période, TVA, Stripe Invoice, statut)
ServiceOrder        lavage, gonflage, réparation, recharge (prix, provider, statut)
AccessCredential    QR / PIN / NFC, validité, dernier usage
Incident            vol, dégât, retard (photos, statut, remboursement)
PricingRule         tarif par site, créneau, jour, type de client
```

Les objets existants restent : `User`, `Profile`, `ConciergeService` (devient un `Site`),
`Reservation` (usage ponctuel), `Payment`, `Commission`, `Payout`, `LedgerEntry`, `Dispute`,
`AuditLog`.

## 4. Offre et packaging

### Côté opérateurs / hôtes

| Plan | Prix | Commission | Limites | Cible |
|---|---|---|---|---|
| **Host** | 0 €/mois | 18 % | 1 site, 10 places, 2 comptes | Commerce, hôtel, petite résidence |
| **Operator Pro** | 149 €/mois/site | 8 % | 10 sites, 500 places, API, équipe | Parking, foncière, réseau |
| **Operator Enterprise** | sur devis | 5 % | illimité, SSO, SLA, intégration matériel | Grands opérateurs, gares, universités |

### Côté employeurs

| Offre | Prix | Inclus |
|---|---|---|
| **Employer Pass** | 3 €/salarié/mois (min. 50) | Portail salariés, budget, facture, reporting RSE |
| **Employer Site** | 2 500–6 000 €/an | Pass sur un site dédié + signalétique + onboarding |

L'employeur peut **cofinancer** le pass : par exemple 50 % du pass plafonné à 30 €/mois,
déduit du forfait mobilités durables. La plateforme facture l'employeur, pas le salarié.

### Côté cyclistes

| Offre | Prix | Notes |
|---|---|---|
| **Pass mensuel** | 24,90 €/mois | Sans engagement, accès 24/7, 1 place garantie |
| **Pass annuel** | 249 €/an | 2 mois offerts |
| **Pass journée** | 6 € | Touristes, occasionnels |
| **Pass entreprise** | 0 € pour le salarié | Payé/cofinancé par l'employeur |
| **Services** | lavage 7 € · réparation dès 19 € · recharge 2 € | Commission plateforme 30 % |

**Fin de l'horaire comme produit principal** : l'accès ponctuel devient une option
« 2 h minimum, 5 € minimum » pour éviter les micro-transactions.

## 5. Nouvelle navigation

### Cycliste
`Trouver une place` · `Mon pass` · `Mes accès` · `Services` · `Mes réservations` · `Profil`

### Opérateur
`Vue d'ensemble` · `Sites` · `Occupation` · `Accès & équipe` · `Revenus` · `Factures` · `Paramètres`

### Employeur
`Salariés` · `Budget & pass` · `Factures` · `Impact RSE` · `Paramètres`

### Admin
`Contrats` · `Sites` · `Finance` · `Conformité` · `Support` · `Audit`

L'accueil public reste une carte + liste, mais le CTA devient **« Prendre un pass »** et non
plus « Réserver à l'heure ».

## 6. Modules à ajouter, par priorité

### P0 — pilote (8 semaines)

1. **Pass engine** : plans, souscription, renouvellement, annulation, prorata, QR/PIN.
2. **Organization & multi-site** : rattacher les sites à une organisation, inviter l'équipe.
3. **Employer portal MVP** : liste des salariés (CSV), quota, subvention, facture mensuelle.
4. **Stripe Billing** : abonnements, factures, TVA, relances, SEPA pour les entreprises.
5. **Checkout pass-first** : le pass en une page, l'heure en option secondaire.
6. **Facturation & reporting** : facture PDF, export CSV, impact CO₂/vélo.

### P1 — consolidation (8 semaines)

7. **Console opérateur multi-sites** : occupation par site, heatmap, prix suggérés.
8. **Accès** : QR hors-ligne, PIN tournant, webhook vers serrures (Bikeep/Wheelskeep).
9. **Services** : catalogue, créneaux, prestataire, commission.
10. **Incidents & assurance** : déclaration photo, suivi, export assureur.
11. **Contrats & tarifs** : grilles par organisation, remises volume, engagement.

### P2 — différenciation

12. **API partenaires** (opérateurs, apps mobilité, assureurs).
13. **SSO employeur** (SAML/OIDC), import RH.
14. **Pricing dynamique** (occupation, météo, événements).
15. **Marketplace de services** (réparateurs, laveurs) avec paiement et notation.

### À geler / retirer

- La réservation horaire comme parcours par défaut.
- L'onboarding self-serve complet des propriétaires (remplacé par Host + sales-assisted).
- Les allers-retours de reversement par réservation (passer au mensuel).
- Les écrans « commissions » orientés micro-transactions (les remplacer par « revenus »).

## 7. Configuration par défaut (settings + env)

```ini
# Plateforme
CURRENCY="EUR"
LOCALE="fr-FR"
TIMEZONE="Europe/Paris"
VAT_RATE="20"

# Pricing & commission
DEFAULT_COMMISSION_RATE="0.18"
DEFAULT_FIXED_FEE="0.90"
MIN_BOOKING_AMOUNT="5.00"
PASS_MONTHLY_PRICE="24.90"
PASS_YEARLY_PRICE="249.00"
PASS_DAY_PRICE="6.00"

# Reversements
PAYOUT_SCHEDULE="monthly"
PAYOUT_MIN_AMOUNT="50.00"

# Modules (pilotage par feature flag)
ENABLE_PASSES="true"
ENABLE_EMPLOYER_PORTAL="true"
ENABLE_MULTI_SITE="true"
ENABLE_SERVICES="false"
ENABLE_ACCESS_OFFLINE="true"
ENABLE_HOURLY="false"

# B2B
EMPLOYER_MIN_EMPLOYEES="50"
EMPLOYER_PER_EMPLOYEE_PRICE="3.00"
EMPLOYER_TRIAL_DAYS="30"
```

Ces valeurs vont dans la table `settings` (versionnée, comme le barème de commission) et non
en dur dans le code. Chaque organisation peut avoir des **entitlements** : `plan`, `features`,
`limits` (sites, places, comptes, API).

## 8. Modèle de données — esquisse Prisma

```prisma
model Organization {
  id          String   @id @default(uuid()) @db.Uuid
  name        String
  type        String   // operator | employer | landlord | insurer
  siret       String?
  vatNumber   String?
  billingEmail String?
  plan        String   @default("host")
  status      String   @default("active")
  createdAt   DateTime @default(now())
  members     OrganizationMember[]
  sites       Site[]
  contracts   Contract[]
  invoices    Invoice[]
}

model OrganizationMember {
  id     String @id @default(uuid()) @db.Uuid
  orgId  String @db.Uuid
  userId String @db.Uuid
  role   String // owner | manager | staff | billing
  org    Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  user   User         @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([orgId, userId])
}

model Site {
  id         String  @id @default(uuid()) @db.Uuid
  orgId      String  @db.Uuid
  name       String
  address    String
  city       String
  latitude   Float?
  longitude  Float?
  capacity   Int
  accessType String  @default("qr") // qr | pin | nfc | barrier
  status     String  @default("pending")
  // ... tarifs, horaires, photos
}

model PassPlan {
  id        String @id @default(uuid()) @db.Uuid
  code      String @unique // monthly | yearly | day | employer
  price     Decimal @db.Decimal(10,2)
  durationDays Int
  features  Json?
}

model Pass {
  id        String @id @default(uuid()) @db.Uuid
  userId    String @db.Uuid
  planId    String @db.Uuid
  siteId    String? @db.Uuid
  employerId String? @db.Uuid
  status    String @default("active") // active | paused | expired | cancelled
  startsAt  DateTime
  endsAt    DateTime
  autoRenew Boolean @default(true)
}

model Contract {
  id           String @id @default(uuid()) @db.Uuid
  employerId   String @db.Uuid
  siteId       String @db.Uuid
  seats        Int
  perEmployee  Decimal @db.Decimal(10,2)
  subsidyRate  Decimal @db.Decimal(5,4)
  startsAt     DateTime
  endsAt       DateTime
  status       String @default("active")
}

model Invoice {
  id            String @id @default(uuid()) @db.Uuid
  orgId         String @db.Uuid
  periodStart   DateTime
  periodEnd     DateTime
  amountHT      Decimal @db.Decimal(10,2)
  vatAmount     Decimal @db.Decimal(10,2)
  status        String @default("draft") // draft | open | paid | void
  stripeInvoiceId String?
}
```

`ConciergeService` est conservé et relié à `Site` (ou renommé par migration progressive) pour
ne pas casser les réservations existantes. `Reservation` reste le chemin « ponctuel » ;
`Pass` est le nouveau chemin principal.

## 9. Parcours cibles

### Salarié
1. Reçoit un lien de son employeur → vérifie son éligibilité (email pro).
2. Choisit un site proche → active son pass (0 € ou reste à charge).
3. Reçoit un QR dans la PWA → entre, gare, sort.
4. Voit son historique, son économie et son impact CO₂.

### Opérateur
1. Crée son organisation → ajoute ses sites (adresse, capacité, accès).
2. Définit la grille tarifaire et les horaires.
3. Invite l'équipe (managers, staff) → suit l'occupation en direct.
4. Consulte les revenus consolidés et les factures ; exporte les données.

### Employeur
1. Signe un contrat (seats, subvention, durée).
2. Importe les salariés (CSV ou SSO) → invite.
3. Suit le budget, l'usage, l'impact RSE ; reçoit la facture mensuelle.

### Admin
1. Valide les organisations et les contrats.
2. Surveille la finance (grand-livre, reversements, impayés).
3. Gère les incidents, la conformité (DAC7, TVA) et le support.

## 10. Migration en 3 lots

| Lot | Durée | Contenu | Critère de sortie |
|---|---|---|---|
| **A — Configuration** | 2 semaines | Settings, plans, pricing, flags, checkout pass-first, landing employeur | Un pass peut être vendu et facturé |
| **B — B2B MVP** | 6–8 semaines | Organization, Site, Pass, Employer portal, Stripe Billing | 1 employeur pilote, 50 salariés |
| **C — Opérations** | 8 semaines | Multi-sites, console opérateur, services, incidents, API | 3 opérateurs, 1 000 places |

Le lot A ne touche pas au schéma : il change les **valeurs par défaut**, l'ordre des parcours
et les écrans. Les lots B et C ajoutent les tables et les rôles.

## 11. Impact économique attendu

| Indicateur | Ancienne config | Nouvelle config |
|---|---|---|
| ARPU par site | ~15 €/mois | **~270 €/mois** (SaaS + commission) |
| ARPU par employé | — | **3 €/mois** + pass cofinancé |
| Panier cycliste | 6–18 € ponctuel | **24,90 €/mois** |
| Revenu récurrent | faible | **SaaS + contrats + pass** |
| CAC | ads consumer | **B2B2C** (employeur, opérateur) |
| Break-even | ~1 500 abonnés consumer | **~60–80 sites Pro ou 20 employeurs** |

## 12. Garde-fous

- **Ne pas tout construire** : le lot A suffit pour vendre le premier pilote.
- **Un seul territoire** au départ, 2–3 opérateurs et 2 employeurs.
- **Le paiement et la sécurité existants ne changent pas** : Stripe, cookie de refresh,
  ledger, audits, RGPD restent la base.
- **Mesurer avant d'étendre** : occupation, churn, marge par site, délai de paiement B2B.
- **Assurance et responsabilité** à cadrer avant le premier pass payant.

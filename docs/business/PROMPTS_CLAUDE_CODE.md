# Confier le développement à Claude Code — pack de prompts

**Objet** : intégrer la nouvelle configuration « Pass & Operations » (interface, backend,
base de données) en pilotant Claude Code par prompts. Chaque prompt = un lot = une branche =
une PR. Un prompt doit être **auto-suffisant** : contexte, périmètre, contraintes, critères
d'acceptation, tests, documentation.

> Règle fondatrice : **ne jamais demander « implémente toute la configuration »**. Claude Code
> produit alors un prototype large, difficile à relire et à sécuriser. On avance par tranches
> verticales testables.

## 0. Préparation (une fois)

Avant le premier prompt, le dépôt doit contenir :

- `CLAUDE.md` à jour (invariants, commandes, pièges) — c'est déjà le cas après le lot 1.
- `docs/PLAN_CORRECTION.md` (dettes et invariants).
- `docs/business/CONFIGURATION_APPLICATION.md` (cible produit).
- `docs/DOCUMENTATION_TECHNIQUE.md` (architecture, API, schéma).
- Un fichier `.env.example` complet (Stripe, flags).

Claude Code lit `CLAUDE.md` automatiquement ; les autres documents doivent être cités dans
chaque prompt avec `@docs/...`.

## 1. Les règles de session

1. **Un lot par session** : ouvrir une session neuve par prompt, ou vider le contexte.
2. **Plan d'abord** : demander un plan et la liste des fichiers avant de coder.
3. **Périmètre fermé** : lister les fichiers autorisés ; interdire les refactors opportunistes.
4. **Tests obligatoires** : aucun lot n'est terminé sans tests et sans commandes vertes.
5. **Docs dans la PR** : `CLAUDE.md` si un invariant change, sinon le doc du lot.
6. **Revue humaine** : les chemins d'argent (paiement, commission, reversement, facture)
   sont relus par un humain, même si les tests passent.
7. **Pas de dépendance nouvelle** sans justification écrite dans la PR.
8. **Migrations versionnées** : jamais `db push` ; toujours `prisma migrate dev`.

## 2. Prompt 0 — Cadrage (à faire en premier, sans code)

```text
Tu es développeur senior sur le dépôt BikeConciergerie (C:\wamp64\www\bike-safe-spot).
Lis dans cet ordre : @CLAUDE.md, @docs/PLAN_CORRECTION.md,
@docs/business/CONFIGURATION_APPLICATION.md, @docs/DOCUMENTATION_TECHNIQUE.md.

Objectif : produire un plan de mise en œuvre de la configuration « Pass & Operations »
en 3 lots (A configuration, B B2B MVP, C opérations), sans écrire de code.

Pour chaque lot, donne :
1. les fichiers à créer/modifier (chemins exacts) ;
2. les tables/colonnes Prisma et les migrations ;
3. les routes API (méthode, chemin, rôle, codes d'erreur) ;
4. les écrans et leur garde de rôle ;
5. les tests à écrire (back, front, e2e) ;
6. les risques et les points de décision produit.

Contraintes : respecter les invariants de CLAUDE.md ; ne pas casser le contrat snake_case ;
ne pas toucher au flux de paiement existant sans test dédié.
Livrable : un plan Markdown de 2 pages maximum, avec un ordre d'exécution.
Ne code rien. Attends ma validation.
```

## 3. Prompt 1 — Lot A : réglages, pricing, feature flags

```text
Contexte : configuration « Pass & Operations », lot A. Aucun changement de schéma sauf la
table de réglages si elle n'existe pas. Lis @CLAUDE.md, @docs/business/CONFIGURATION_APPLICATION.md
(§7) et @server/src/routes/settings.ts.

Objectif : rendre la plateforme configurable pour vendre des pass.
1. Ajouter une table `platform_settings` (clé/valeur typée, versionnée, auditée) ou étendre
   le mécanisme existant. Valeurs par défaut : commission 0.18, frais fixe 0.90, minimum
   de réservation 5.00 €, pass mensuel 24.90 €, annuel 249 €, journée 6 €, reversement
   mensuel avec seuil 50 €.
2. Exposer `GET/PATCH /api/admin/settings` (admin), avec validation zod et audit.
3. Ajouter les flags : `ENABLE_PASSES`, `ENABLE_HOURLY`, `ENABLE_EMPLOYER_PORTAL`,
   `ENABLE_MULTI_SITE`, `ENABLE_SERVICES`. Un flag désactivé doit masquer le parcours
   côté front et renvoyer 404/403 côté API.
4. Mettre à jour la commission et le calcul de prix pour utiliser ces réglages.
5. Tests : valeurs par défaut, validation, audit, flag off, non-régression du prix.

Critères d'acceptation :
- `cd server && npx tsc --noEmit` et `npm test` verts ;
- `npm run typecheck` et `npm test` front verts ;
- migration appliquée sur base vierge ;
- aucune valeur en dur dans le code (tout passe par les settings) ;
- `CLAUDE.md` mis à jour si un invariant change.

Interdits : toucher au ledger, au settlement, au refresh token ; ajouter une dépendance ;
modifier les écrans au-delà de ce qui est nécessaire pour les flags.
```

## 4. Prompt 2 — Lot A : accueil et tunnel « pass-first »

```text
Contexte : le pass devient le produit principal. Lis @CLAUDE.md,
@docs/business/CONFIGURATION_APPLICATION.md (§4, §5) et @src/pages/Index.tsx.

Objectif : refondre l'accueil et le tunnel d'achat.
1. Accueil : carte + liste conservées ; CTA principal « Prendre un pass » ; l'accès
   ponctuel devient un onglet secondaire.
2. Page `/pass` : comparaison mensuel / annuel / journée, avantages, FAQ, CTA.
3. Tunnel : choix du site → formule → paiement Stripe → confirmation avec QR.
4. Brancher sur les endpoints existants ; si le pass n'existe pas encore, utiliser un
   contrat mocké derrière un flag et documenter le contrat attendu.
5. États loading / erreur / vide ; mobile first ; accessibilité (focus, aria, clavier).
6. Tests RTL : CTA, flags, états, garde de rôle.

Critères : `npm run typecheck`, `npm run lint`, `npm test` verts ; captures desktop/mobile
dans la PR ; aucun composant UI hors shadcn.
Interdits : refondre la carte, changer le design system, toucher au backend.
```

## 5. Prompt 3 — Lot A : landing employeur + leads

```text
Objectif : capter les employeurs avant que le portail ne soit prêt.
1. Table `employer_leads` (entreprise, SIRET, contact, email, taille, sites, message,
   statut, source) + migration.
2. `POST /api/employer-leads` public, rate-limité, anti-spam (honeypot), validation zod.
3. `GET /api/admin/employer-leads` (admin) avec filtres et export CSV.
4. Page `/employeurs` : proposition de valeur, calcul d'économie, formulaire.
5. Email de confirmation au lead + notification admin (best-effort).
6. Tests : validation, doublon, 403, export, email échappé.
Critères : typecheck + tests verts ; pas de donnée personnelle exposée publiquement.
```

## 6. Prompt 4 — Lot B : schéma B2B

```text
Objectif : ajouter le socle de données sans casser l'existant.
Lis @server/prisma/schema.prisma et @docs/business/CONFIGURATION_APPLICATION.md (§8).

Créer : Organization, OrganizationMember, Site, PassPlan, Pass, Contract, Invoice.
- `Site` doit pouvoir référencer un `ConciergeService` existant (relation optionnelle) pour
  ne pas casser les réservations en cours.
- Index sur les clés étrangères, `onDelete` explicite, pas de colonne obligatoire sans défaut.
- Migration versionnée + seed idempotent (plans monthly/yearly/day, organisation démo).

Contraintes :
- pas de `db push` ; pas de suppression de colonne ; pas de renommage destructif ;
- `npx prisma migrate dev --name b2b_schema` doit passer sur base vierge ;
- `npx tsc --noEmit` et `npm test` verts.

Livrable : schéma + migration + seed + note de migration (rollback).
```

## 7. Prompt 5 — Lot B : rôles, organisations, RBAC

```text
Objectif : introduire host / operator / employer sans casser cyclist / owner / admin.
1. Étendre l'enum Role et `roles.ts` ; migration des owners existants vers `host`.
2. Middleware `requireOrgRole('operator', 'manager')` : l'appartenance est lue en base à
   chaque requête, jamais dans le token.
3. Routes : `POST /api/organizations`, `GET /api/organizations/me`,
   `POST /api/organizations/:id/members`, `GET /api/organizations/:id/sites`.
4. Scoping strict : un operator ne voit que ses sites ; un employer que ses contrats.
5. Tests : IDOR, rôle changé en cours de session, auto-promotion refusée, owner migré.
Critères : `npx tsc --noEmit`, `npm test` verts ; aucun rôle dérivé du client.
```

## 8. Prompt 6 — Lot B : pass + Stripe Billing

```text
Objectif : vendre un abonnement mensuel/annuel de bout en bout.
1. `POST /api/passes` : créer un abonnement Stripe (Price récurrent), retourner le
   client_secret ; `POST /api/passes/:id/cancel` (fin de période) ; webhook
   `invoice.paid` / `customer.subscription.deleted` idempotent.
2. Table `Pass` : statut, dates, auto-renew, employer_id, site_id.
3. Accès : générer un `AccessCredential` QR/PIN à l'activation, révoqué à l'expiration.
4. Ledger : reconnaître le revenu du pass (commission + part owner) au paiement de la facture.
5. Tests : idempotence webhook, double activation, annulation, échec de paiement, accès révoqué.

Critères : typecheck + tests verts ; aucune commission en double ; webhook signature vérifiée ;
mode mock interdit en production (invariant existant).
```

## 9. Prompt 7 — Lot B : portail employeur

```text
Objectif : permettre à un employeur d'acheter des pass pour ses salariés.
1. `Contract` : seats, subvention, période, site(s).
2. Import salariés CSV (email, nom, matricule) avec validation et doublons.
3. Invitation par email ; le salarié active son pass (0 € ou reste à charge).
4. Facture mensuelle : `Invoice` + Stripe Invoice + PDF ; TVA 20 %.
5. Écran `/employer` : salariés, budget consommé, factures, export RSE.
6. Tests : quota, subvention, dépassement, facture, accès cross-tenant.

Critères : un employer ne voit jamais un autre employeur ; typecheck + tests verts.
```

## 10. Prompt 8 — Lot C : console opérateur multi-sites

```text
Objectif : donner à un opérateur la vue consolidée de ses sites.
1. `/operator` : occupation temps réel, revenus, pass actifs, incidents, prochains versements.
2. `/operator/sites/:id` : capacité, tarifs, horaires, accès, équipe.
3. Agrégats API scopés organisation ; pas de N+1 ; pagination.
4. Tests : scoping, agrégats, états vides, erreurs.

Critères : typecheck + tests verts ; temps de réponse < 300 ms sur 1 000 réservations.
```

## 11. Prompt 9 — Lot C : accès QR/PIN hors-ligne

```text
Objectif : garantir l'entrée même sans réseau.
1. QR signé (HMAC) avec date d'expiration et identifiant de pass.
2. PIN tournant (TOTP ou dérivé) côté serveur et vérification hors-ligne côté app.
3. `POST /api/access/verify` (owner/operator) + fallback local.
4. Révocation immédiate (pass annulé, incident).
5. Tests : rejeu, expiration, mauvais site, révocation.

Critères : pas de secret dans le QR ; pas de validation côté client seul ; tests verts.
```

## 12. Prompts de qualité

### Revue « argent »

```text
Relis les changements de cette branche comme un auditeur financier. Cherche :
double paiement, commission en double, ledger déséquilibré, remboursement sans écriture,
facture B2B sans paiement, race condition. Donne un tableau finding / gravité / preuve /
correctif. Ne modifie rien.
```

### Tests adverses

```text
Écris des tests qui cassent l'implémentation : deux paiements concurrents, webhook rejoué,
pass annulé puis réactivé, changement de rôle en session, import CSV malveillant.
Les tests doivent échouer si l'invariant est violé, pas seulement couvrir le chemin heureux.
```

### Revue UI

```text
Vérifie la page : responsive 375 px, focus clavier, aria, contrastes, états loading/error/empty,
textes français. Liste les écarts et corrige uniquement ceux de la page concernée.
```

### Synchronisation doc

```text
Mets à jour @CLAUDE.md, @docs/PLAN_CORRECTION.md et le doc du lot avec ce qui a changé.
Ne documente pas ce qui n'est pas implémenté. Vérifie que les commandes citées passent.
```

## 13. Definition of Done (à coller dans chaque prompt)

```text
Definition of Done :
- [ ] `cd server && npx tsc --noEmit` et `npm test` verts
- [ ] `npm run typecheck`, `npm run lint`, `npm test` (front) verts
- [ ] migration appliquée sur base vierge (`prisma migrate dev`)
- [ ] tests des cas d'erreur (401/403/404/409) et des invariants financiers
- [ ] aucun secret, aucun `console.log`, aucun `any` non justifié
- [ ] doc mise à jour (CLAUDE.md si invariant, sinon doc du lot)
- [ ] PR avec description, captures UI si pertinent, et rollback migration
```

## 14. Ce qu'il ne faut pas déléguer

- **Les décisions produit** : prix, plans, subvention employeur, politique d'assurance.
- **Les contrats** : CGV, contrats opérateurs/employeurs, responsabilité de garde.
- **La revue des chemins d'argent** : même testés, ils doivent être relus.
- **La conformité** : TVA, DAC7, RGPD, assurance — à valider par un professionnel.

## 15. Ordre d'exécution recommandé

| Semaine | Prompt | Livrable |
|---|---|---|
| 1 | 0 puis 1 | Plan + settings/pricing/flags |
| 2 | 2 puis 3 | Accueil pass-first + landing employeur |
| 3–4 | 4 puis 5 | Schéma B2B + RBAC organisations |
| 5–6 | 6 | Pass + Stripe Billing |
| 7–8 | 7 | Portail employeur MVP |
| 9–10 | 8 | Console opérateur |
| 11–12 | 9 + qualité | Accès QR/PIN + revue |

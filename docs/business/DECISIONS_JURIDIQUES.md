# Décisions juridiques — annulation hôte, no-show, surcoût, pass employeur

**Date** : 2026-12-03 · **Droit applicable** : français · **Nature** : analyse de travail,
à valider par un avocat avant mise en production. Les montants et barèmes sont des
recommandations produit, pas des obligations légales chiffrées.

## Synthèse des choix recommandés

| Sujet | Décision recommandée | Raison principale |
|---|---|---|
| **Annulation par l'hôte** | **Remboursement intégral** du cycliste, **commission comprise**, sous 14 jours ; l'hôte supporte une pénalité contractuelle | Le service n'a pas été fourni : le consommateur doit être remis dans l'état où il était (C. conso. L216-2/L216-3 ; C. civ. 1229) |
| **No-show du cycliste** | **Pas de rétention automatique de « tout »** : frais forfaitaires plafonnés, annoncés et proportionnés ; preuve exigée | Une clause pénale manifestement excessive est modérable (C. civ. 1231-5) et peut être abusive (C. conso. L212-1) |
| **Surcoût de dépassement** | **Le retirer du montant affiché** tant qu'il n'est pas encaissable ; ensuite l'encaisser via un paiement séparé, avec accord et plafond | Un total affiché qui n'est pas le montant payé fausse le reçu et la comptabilité (C. conso. L121-1 ; C. com. L123-14) |
| **Pass employeur** | **La plateforme est le vendeur** (contrat B2B + facture à l'employeur) ; le salarié est bénéficiaire ; FMD via un émetteur de **titres-mobilité agréé** | Une seule facture valide, un seul responsable ; l'exonération FMD passe par les titres-mobilité, pas par une facture directe |

---

## 1. Annulation par l'hôte d'une réservation payée

### 1.1 Situation actuelle du code

`POST /api/reservations/:id/cancel` n'accepte que le **cycliste** ou un **admin**
(`server/src/routes/reservations.ts`). Un hôte ne peut donc pas annuler une réservation
payée : le seul contournement est administratif, sans règle de remboursement dédiée.

### 1.2 Droit applicable

- **C. conso. L216-2** : en cas de manquement du professionnel à son obligation de
  fourniture du service à la date convenue, le consommateur peut **résoudre le contrat**.
- **C. conso. L216-3** : lorsque le contrat est résolu, le professionnel **rembourse la
  totalité des sommes versées**, au plus tard **14 jours** après la dénonciation.
- **C. civ. 1217 et 1229** : la résolution anéantit le contrat et remet les parties dans
  l'état antérieur ; les restitutions sont dues.
- **C. civ. 1218** : la force majeure excuse l'inexécution, mais **n'excuse pas la
  restitution** de ce qui a été payé.
- **C. conso. L212-1 et R212-2** : les clauses créant un déséquilibre significatif au
  détriment du consommateur sont abusives ; une clause qui ferait supporter au cycliste
  la commission d'un service non rendu le serait probablement.

### 1.3 Décision

**Oui : remboursement à 100 %, commission comprise.** Le cycliste a payé un prix unique ;
il ne doit pas supporter la commission de la plateforme ni la part de l'hôte pour une
prestation qui n'a pas eu lieu.

La plateforme **reverse sa commission** et **reprend la part de l'hôte** :

- si la part de l'hôte n'a pas encore été versée : elle est annulée dans le grand-livre ;
- si elle a déjà été versée : **reversal Stripe** du transfert du lot (mécanisme
  `clawbackOwnerShare` déjà en place) avant le remboursement ;
- si la reprise échoue : la plateforme rembourse quand même le cycliste (obligation
  légale) et **se retourne contre l'hôte** (créance, compensation sur les versements
  suivants, suspension).

**Pénalité hôte** : l'hôte qui annule supporte une pénalité contractuelle (par exemple
15 % du montant, minimum 10 €, plafonnée), **distincte** du remboursement du cycliste.
Elle ne peut pas être déduite du remboursement du consommateur.

### 1.4 Règles opérationnelles

| Cas | Remboursement cycliste | Part hôte | Pénalité hôte |
|---|---|---|---|
| Hôte annule avant le début | **100 %** | reprise/annulation | oui, selon contrat |
| Hôte annule après check-in (fermeture, sécurité) | **prorata du temps non utilisé** + éventuel dédommagement | prorata | oui si faute |
| Hôte annule pour force majeure | **100 %** | reprise | non, sauf faute |
| Hôte annule car le cycliste a enfreint les règles | selon les CGU, reste dû justifié | selon CGU | non |
| Plateforme annule (surréservation, incident) | **100 %** + solution de repli | reprise | à la charge de la plateforme |

**Délai** : remboursement émis immédiatement ; le délai bancaire Stripe (5–10 jours) ne
doit pas dépasser les 14 jours légaux. Afficher « remboursé sous 14 jours » et non
« immédiat ».

### 1.5 Clauses à ajouter (CGU + contrat hôte)

CGU :
> « Si l'hôte annule une réservation payée, vous êtes remboursé de la totalité des sommes
> versées, commission comprise, dans un délai maximum de 14 jours. Si l'annulation
> intervient après votre arrivée, le remboursement est calculé au prorata du temps non
> utilisé. »

Contrat hôte :
> « L'hôte qui annule une réservation payée supporte une pénalité de X € / X % du montant,
> due à la plateforme, sans préjudice des sommes à rembourser au cycliste. La plateforme
> peut compenser cette pénalité sur les versements dus à l'hôte. Les annulations répétées
> peuvent entraîner la suspension du site. »

> **État (4 décembre 2026)** : la compensation se fait sur les versements, **en plusieurs
> fois** si un versement ne suffit pas (chaque versement laisse au moins 1 € à l'hôte), avec
> l'historique de chaque part déduite ; un admin peut remettre le reste dû. **À décider** :
> le recouvrement d'une pénalité qu'aucun versement ne couvrira plus (hôte qui cesse son
> activité) — facture à l'hôte, paiement par carte, ou abandon — et le seuil d'annulations
> répétées qui déclencherait une suspension. Rien n'est automatisé au-delà des versements.

---

## 2. No-show du cycliste

### 2.1 Droit applicable

- Le no-show est un **manquement du cycliste** à son obligation d'occuper la place.
- La rétention d'un montant est une **clause pénale** : elle doit être prévue, acceptée
  et **proportionnée** au préjudice (C. civ. 1231-5). Le juge peut la réduire si elle est
  manifestement excessive.
- Une clause créant un **déséquilibre significatif** au détriment du consommateur est
  abusive (C. conso. L212-1 ; R212-2). Rétention de 100 % d'un abonnement annuel pour un
  no-show serait très exposée.

### 2.2 Barème recommandé

| Produit | No-show constaté après | Frais recommandés | Plafond |
|---|---|---|---|
| Horaire / journée | 2 h de grâce | **première heure** ou 50 % du montant, minimum 5 € | 1 jour |
| Réservation longue (semaine/mois) | 24 h | **premier jour** ou 25 % du montant | 7 jours |
| Pass mensuel | 7 jours | **1 mois** maximum, puis résiliation | 1 mois |
| Pass annuel | 30 jours | **1 mois** maximum, puis résiliation | 1 mois |
| Pass employeur | selon contrat employeur | pas de frais salarié ; l'employeur supporte la place réservée | contrat |

Le solde non retenu est **remboursé** (statut `partially_refunded`). Si l'hôte reloue la
place, les frais doivent être réduits ou remboursés pour éviter une double recette.

### 2.3 Preuve et procédure

1. **Grâce** : 2 h (horaire/journée) ou 24 h (longue durée) après le début.
2. **Deux tentatives de contact** (email/SMS/téléphone) tracées.
3. **Constat** : horodatage, photo de la place vide, note du staff, case « no-show ».
4. **Notification** au cycliste avec motif et montant retenu ; possibilité de contester
   sous 7 jours.
5. **Arbitrage** plateforme en cas de contestation ; remboursement si l'accès était
   impossible (site fermé, code invalide, place occupée).

### 2.4 Commission sur le no-show

Recommandation : **commission uniquement sur le montant effectivement retenu**, pas sur
le montant remboursé. Une commission sur un service non rendu serait difficile à
justifier. Pour un no-show à 0 € de frais, la plateforme ne prend rien (ou des frais
fixes de dossier explicitement prévus).

### 2.5 Clause type

> « En cas de non-présentation, et après un délai de grâce de X heures et deux tentatives
> de contact, des frais de non-présentation de Y € (plafonnés à Z) sont retenus ; le solde
> vous est remboursé. Ces frais ne s'appliquent pas si l'accès au site était impossible. »

---

## 3. Surcoût de dépassement (P1-8)

### 3.1 Problème actuel

`server/src/routes/validation.ts` ajoute le surcoût à `totalAmount` au check-out, sans
encaissement, sans commission ni écriture au grand-livre. L'UI affiche « reste à
percevoir ». Le reçu et le montant affiché ne correspondent donc pas à l'argent reçu.

### 3.2 Qualification juridique

- Le surcoût est un **prix complémentaire** ou une **clause pénale** : il doit être
  annoncé **avant** la réservation (CGU, fiche du site) et proportionné.
- Afficher un total incluant un montant non encaissé peut être une **pratique commerciale
  trompeuse** (C. conso. L121-1) et fausse la comptabilité (C. com. L123-14) et la TVA.
- Le reçu doit correspondre aux **sommes réellement payées**.

### 3.3 Options

| Option | Avantages | Inconvénients | Recommandation |
|---|---|---|---|
| **A. Retirer du montant** et laisser l'hôte traiter le dépassement hors plateforme | Simple, honnête, aucun risque de faux reçu | L'hôte doit encaisser lui-même ; pas de commission | **Maintenant** |
| **B. Encaisser au check-out** (lien de paiement / carte enregistrée) | Montant cohérent, commission possible | Consentement, SCA, échecs de paiement, relances | **Ensuite** |
| **C. Empreinte bancaire** à la réservation | Paiement garanti | Autorisation longue limitée, SCA, complexité | Plus tard |

### 3.4 Décision recommandée

1. **Tant que l'encaissement n'existe pas** : ne **pas** modifier `totalAmount`. Afficher
   le dépassement comme une **information** (« dépassement constaté : X €, à régler avec
   l'hôte ») et ne pas l'inclure dans le reçu ni dans la commission.
2. **Ensuite** : encaisser via un **paiement séparé** (lien Stripe ou carte enregistrée),
   avec :
   - accord préalable dans les CGU et rappel au check-out ;
   - **grâce** de 15 minutes ;
   - facturation par heure entamée au tarif horaire du site ;
   - **plafond** (1 jour, ou 1 semaine pour les longs séjours) ;
   - reçu séparé et écriture `recordSale`/grand-livre ;
   - si le paiement échoue : facture/créance, pas de blocage du vélo (pas de droit de
     rétention).
3. **Pass** : le dépassement se règle par le renouvellement de la période, pas par un
   surcoût horaire.

> **État (3 décembre 2026)** : point 2 livré — paiement séparé depuis l'espace du cycliste
> (pas de carte enregistrée ni de prélèvement d'office), tolérance de 15 min, plafond d'un
> jour ou sept, reçu distinct, `recordSale`. Un dépassement impayé reste une créance
> affichée ; ni relance automatique ni ajout à une facture suivante pour l'instant.
>
> **État (4 décembre 2026)** : relances automatiques livrées (rappel à J+3, dernier rappel à
> J+10, email et notification), sans pénalité ni blocage ; remboursement d'un dépassement
> encaissé par un admin (total ou partiel, motif tracé). **À décider** : la suite d'un impayé
> après le dernier rappel (refus de nouvelles réservations tant qu'il reste dû, cession ou
> abandon de la créance). Rien n'est automatisé au-delà des deux rappels.

### 3.5 Clause type

> « Tout dépassement de l'heure de fin est facturé par heure entamée au tarif horaire
> affiché, après une tolérance de 15 minutes et dans la limite de X €. Le montant est
> réglé séparément à la sortie ; à défaut, il est ajouté à votre prochaine facture. »

---

## 4. Portail employeur (B4), pass offert et factures

### 4.1 Montage juridique : qui vend quoi ?

| Montage | Contrat | Facture | Avantages | Risques |
|---|---|---|---|---|
| **A. Plateforme vendeur (recommandé)** | Employeur ↔ plateforme ; plateforme ↔ hôte | **Une facture plateforme** à l'employeur | Simple, un responsable, une facture valide | La plateforme porte le risque de crédit et la TVA |
| **B. Plateforme agent** | Employeur ↔ hôte ; plateforme intermédiaire | Facture hôte + facture commission plateforme | La plateforme ne porte pas le risque | Deux factures, plus complexe pour l'employeur |
| **C. Titres-mobilité** | Employeur ↔ émetteur agréé ; salarié paie avec titres | Titres + facture de l'émetteur | Exonération FMD possible | Nécessite un émetteur agréé partenaire |

**Recommandation** : **A** pour le pilote (facture unique, employeur rassuré), avec un
contrat de sous-traitance/partenariat avec chaque hôte. Ajouter **C** en option si
l'employeur veut l'exonération FMD.

### 4.2 Flux d'argent du pass offert

```
Employeur ──(facture mensuelle, SEPA/virement)──▶ Plateforme
                                                    │
                                                    ├──▶ Hôte : capacité réservée / usage
                                                    └──▶ Stripe : frais, reversements
Salarié : 0 € (bénéficiaire, pas client payant)
```

- L'employeur paie **des sièges** (places réservées) ou **des pass actifs** ; le contrat
  doit dire lequel. Une facture pour des sièges non activés doit être libellée
  « réservation de capacité », pas « pass utilisé ».
- Le salarié ne reçoit **pas de facture** : il reçoit une **attestation d'utilisation**
  (pour l'employeur/le CSE), pas un document fiscal.
- Départ du salarié : le pass s'arrête à la fin de la période payée ; avoir/remboursement
  selon contrat ; l'employeur doit notifier.

### 4.3 Facture B2B valide : checklist

Une facture émise par la plateforme à l'employeur doit comporter :

- identité complète du vendeur (dénomination, adresse, **SIREN/SIRET**, **TVA
  intracommunautaire**) ;
- identité du client (dénomination, adresse, SIRET, TVA) ;
- **numéro unique et séquentiel**, date d'émission ;
- date de la prestation / période ;
- description précise (nombre de sièges, site, période) ;
- quantité, prix unitaire **HT**, taux et montant de **TVA**, total **HT** et **TTC** ;
- conditions de paiement, date d'échéance, pénalités de retard et indemnité forfaitaire
  de recouvrement (40 €) ;
- mentions spécifiques le cas échéant (« TVA non applicable, art. 293 B du CGI »,
  autoliquidation, etc.) ;
- conservation **10 ans** (documents comptables).

Base : C. com. L441-9 ; CGI art. 242 nonies A.

### 4.4 Facturation électronique (calendrier 2026-2027)

- **Réception obligatoire pour toutes les entreprises depuis le 1er septembre 2026.**
- **Émission obligatoire** : grandes entreprises et ETI depuis septembre 2026 ; **PME,
  TPE et micro-entreprises au 1er septembre 2027**.
- La facture doit passer par une **plateforme de dématérialisation partenaire (PDP)** et
  être au format structuré (Factur-X, UBL, CII), avec e-reporting.
- Conséquence : un PDF envoyé par email ne suffit plus pour une facture B2B domestique.
  Prévoir un prestataire (PDP) ou une solution de facturation conforme.

### 4.5 FMD et titres-mobilité

- Le FMD est **exonéré** dans la limite de **600 €/an** par salarié (dont 300 € de prime
  carburant), ou **900 €/an** en cumul avec l'abonnement transports publics.
- Les **titres-mobilité** peuvent payer « l'achat de titres permettant l'accès à un
  stationnement sécurisé pour cycles » (Service-Public). Ils sont émis par des
  **émetteurs agréés**.
- Une facture directe de la plateforme à l'employeur **n'ouvre pas** automatiquement
  l'exonération FMD : pour l'exonération, passer par un émetteur agréé ou valider le
  traitement avec un expert-comptable.
- La plateforme ne doit pas promettre l'exonération : elle fournit les justificatifs,
  l'employeur décide et déclare.

### 4.6 Social, TVA, données

- **Social** : le pass peut être un avantage en nature s'il n'entre pas dans le FMD ; la
  qualification dépend de l'usage (domicile-travail ou loisir). À valider par l'employeur
  et son expert-comptable ; la plateforme ne fait pas la paie.
- **TVA** : la prestation à l'employeur est en principe soumise à 20 % ; le traitement du
  stationnement vélo (exclusion des emplacements de stationnement de l'exonération des
  locations nues, CGI art. 261 D) doit être confirmé. Ne pas afficher « HT » sans base.
- **Données** : l'employeur ne doit recevoir que des données agrégées (nombre de pass,
  occupation), pas les horaires individuels d'entrée/sortie, sauf nécessité et information
  des salariés ; CSE si applicable ; DPA plateforme/employeur ; durée de conservation.

### 4.7 MVP B4 recommandé

1. `Contract` (employeur, site, sièges, prix, subvention, période) + validation admin.
2. Facturation mensuelle **numérotée** (`Invoice`), paiement SEPA/virement, avoirs.
3. Activation des pass salariés sans Stripe côté salarié (`employerOrgId`, prix 0).
4. Attestation d'utilisation + export agrégé pour l'employeur.
5. PDP/e-invoicing : brancher un prestataire avant l'émission 2027.
6. Titres-mobilité : partenariat agréé, hors MVP si trop lourd.

---

## 5. Impacts code et documentation

| Point | Fichier | Action |
|---|---|---|
| Annulation hôte | `server/src/routes/reservations.ts` | Route `owner-cancel`, remboursement 100 %, audit, notification, pénalité |
| Statuts | `schema.prisma` | `cancelled_by`, `cancellation_reason`, `no_show_at` (ou statut `no_show`) |
| No-show | `routes/reservations.ts` + UI owner | Constat, grâce, frais plafonnés, contestation |
| Surcoût | `routes/validation.ts` | Ne plus modifier `totalAmount` ; information séparée puis encaissement |
| Pass employeur | `passes.ts`, `routes/organizations.ts` | Chemin employeur (facture, activation sans Stripe salarié) |
| Factures | modèle `Invoice` | Numérotation séquentielle, avoirs, PDP |
| CGU | `src/pages/Terms.tsx` | Sections annulation hôte, no-show, dépassement, pass employeur ; bump `TERMS_VERSION` |
| Contrats | docs business | Contrat hôte (pénalité), contrat employeur (sièges, facture, données) |

---

## 6. Sources

- [C. conso. L216-2](https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000032209934) et
  [L216-3](https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000032209935) — résolution
  et remboursement intégral sous 14 jours.
- [C. conso. R212-2](https://www.legifrance.gouv.fr/loda/article_lc/LEGIARTI000032807198) —
  clauses présumées abusives.
- [Forfait mobilités durables](https://entreprendre.service-public.gouv.fr/vosdroits/F33808) —
  plafonds 600/900 €, titres-mobilité et stationnement sécurisé.
- [Calendrier de la facturation électronique 2026-2027](https://www.data.gouv.fr/datasets/calendrier-des-obligations-de-la-facturation-electronique-par-statut-dentreprise-2026-2027/informations).
- [DSA et marketplaces — Art. 30](https://www.freshfields.com/en/our-thinking/blogs/technology-quotient/dsa-decoded-9-the-dsa-and-online-marketplaces-102lx12) —
  vérification des professionnels (KYBC).
- [CGI art. 261 D](https://www.legifrance.gouv.fr/loda/article_lc/LEGIARTI000034596921) —
  exonération des locations nues et exception des emplacements de stationnement.

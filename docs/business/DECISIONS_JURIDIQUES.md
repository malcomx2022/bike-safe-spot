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
| **Dépassement impayé** (décidé le 4/12/2026) | Mise en demeure à J+10 ; 8 jours après, **blocage des nouvelles réservations** jusqu'au paiement ; abandon à la prescription (2 ans) | Refus de vente fondé sur un motif légitime (C. conso. L121-11), proportionné, levé au paiement ; frais de recouvrement non refacturables (CPCE L111-8) |
| **Pénalité non couverte** (décidé le 4/12/2026) | Facture du reste dû après 60 jours sans compensation, payable sous 30 jours ; puis mise en demeure et **blocage des nouveaux sites** ; injonction de payer au-delà de 150 € | Compensation (C. civ. 1347) puis recouvrement de droit commun ; clause pénale modérée (C. civ. 1231-5) |
| **Annulations répétées** (décidé le 4/12/2026) | Barème gradué sur 90 jours : avertissement à 2, **suspension motivée de 30 jours** à 3 après 7 jours d'observations, résiliation avec préavis de 30 jours en cas de récidive | Règlement P2B (UE) 2019/1150 art. 3-4 ; pas de décision entièrement automatisée (RGPD art. 22) |
| **Connexion par SMS** (décidé le 5/12/2026) | **Différée.** Le SMS ne servira qu'à vérifier un numéro ou à notifier, **jamais comme facteur unique** ; email + TOTP restent la référence | Un SMS se détourne (portabilité frauduleuse de la ligne, interception) : il ne peut pas, seul, prouver l'identité ; la 2FA TOTP existe déjà |
| **Date de versement de l'hôte** (décidé le 10/12/2026, M3) | L'hôte est payé **une fois la prestation rendue** (fin du créneau, sortie ou annulation) ; une période de pass, dès son paiement | Une annulation avant la prestation ne reprend jamais l'argent déjà viré à l'hôte : le cycliste est toujours remboursable |
| **Annulation après le début** (décidé le 10/12/2026, M1) | Une réservation **payée** ne s'annule plus par le cycliste **au-delà de 15 minutes après son début** ; une absence suit le chemin de la **non-présentation** | Sinon un cycliste absent annulait après coup et se faisait rembourser en entier, ce qui vidait le barème de non-présentation (frais plafonnés, contacts tracés) |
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
Elle ne peut pas être déduite du remboursement du consommateur. **Base** (Lot I) : le
montant **encore payé** au moment de l'annulation — après un remboursement partiel (geste,
litige), le reste, jamais le montant initial : l'hôte n'est pas pénalisé sur une somme
déjà rendue au cycliste.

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
> **Décidé le 4 décembre 2026 : voir § 7.2 et § 7.3.**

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

> **État (4 décembre 2026)** : étapes 1, 2, 4 et 5 livrées. Les tentatives de contact
> (point 2) se tracent depuis l'agenda de l'hôte (`POST /reservations/:id/contact-attempts`,
> table `no_show_contacts`) : deux au moins, depuis l'heure de début, sinon le constat est
> refusé ; par email, la plateforme prévient elle-même le cycliste. Le constat (point 3)
> repose sur l'horodatage et la note de l'hôte ; la photo de la place vide n'est pas exigée
> (voir § 2.6).
> Place relouée (§ 2.2) : si une réservation payée, prise **après** le constat, occupe le
> reste du créneau alors que le site est complet, les frais sont réduits de ce qu'elle
> rapporte sur ce créneau (au prorata du temps), dans la limite des frais retenus ; le
> remboursement est automatique (`server/src/noShow.ts`, CGU § 7, version 2026-12-04.2).

### 2.4 Commission sur le no-show

Recommandation : **commission uniquement sur le montant effectivement retenu**, pas sur
le montant remboursé. Une commission sur un service non rendu serait difficile à
justifier. Pour un no-show à 0 € de frais, la plateforme ne prend rien (ou des frais
fixes de dossier explicitement prévus).

### 2.5 Clause type

> « En cas de non-présentation, et après un délai de grâce de X heures et deux tentatives
> de contact, des frais de non-présentation de Y € (plafonnés à Z) sont retenus ; le solde
> vous est remboursé. Ces frais ne s'appliquent pas si l'accès au site était impossible. »

### 2.6 Photo du constat (décidé le 5 décembre 2026)

- **Facultative**, jamais bloquante : le constat reste possible sans elle.
- **Effet sur les frais** : sans photo, les frais sont plafonnés à la **première heure**
  (réservation ≤ 24 h) ou au **premier jour** (> 24 h) ; avec photo et attestation, le barème
  du § 2.2 s'applique. La photo **ne décide rien** : elle sert seulement à l'arbitrage d'une
  contestation (§ 2.3, point 5).
- **Contenu** : l'emplacement vide seulement — ni personne, ni plaque d'immatriculation, ni vélo
  d'un tiers ; l'hôte l'atteste à l'envoi. JPEG ou PNG, 5 Mo au plus, **ré-encodée** (EXIF,
  position GPS et modèle d'appareil retirés).
- **Accès** : stockage privé (jamais `/uploads` ni URL publique), lu par l'hôte du site et
  l'équipe de la plateforme seulement.
- **Conservation** : 30 jours après le constat ; un litige ouvert la retient, puis 30 jours
  après sa clôture. Supprimée à l'effacement du compte du cycliste.
- **Code** : `server/src/evidence.ts`, `routes/reservations.ts` (`noShowFee`, `/no-show`,
  `/no-show-photo`), `retention.ts` (`purgeNoShowPhotos`) ; `server/test/no-show-photo.test.ts` ;
  CGU § 7 et politique de confidentialité, version 2026-12-05.1.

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
> **Décidé le 4 décembre 2026 : voir § 7.1.**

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

---

## 7. Recouvrement et sanctions (décidé le 4 décembre 2026)

Décisions validées par le porteur du projet, sur l'analyse ci-dessous. Les clauses restent à
faire relire par un avocat avant la mise en production.

### 7.0 Préalable : opposabilité

Aucune des mesures ci-dessous n'est appliquée à un utilisateur qui n'a pas accepté la version
des CGU qui la prévoit (`SANCTIONS_TERMS_VERSION`). Les CGU sont mises à jour (§ 6 et § 7) et
leur nouvelle version est présentée à l'acceptation à la connexion suivante ; l'acceptation est
horodatée avec sa version (`users.terms_accepted_at`, `users.terms_version`). Un utilisateur
qui n'a pas accepté reste soumis à l'ancienne version : pas de blocage, pas de suspension, la
dette reste due et se recouvre par les voies ordinaires.

### 7.1 Dépassement impayé après le dernier rappel

- **Cadre** : créance de consommation, prescription de 2 ans (C. conso. L218-2) ; mise en
  demeure (C. civ. 1344) ; frais de recouvrement amiable non refacturables au débiteur
  (CPCE L111-8) ; pas d'indemnité forfaitaire de 40 € envers un consommateur ; procédures
  judiciaires disproportionnées pour ces montants ; rétention du vélo exclue.
- **Décision** :
  1. la relance de J+10 vaut **mise en demeure** : montant, délai de 8 jours, conséquence ;
  2. passé ce délai, **aucune nouvelle réservation ni nouveau pass** depuis le compte tant que
     le montant reste dû (refus de vente fondé sur un motif légitime, C. conso. L121-11) ; le
     paiement lève la restriction aussitôt ; les réservations payées ne sont pas affectées ;
  3. à partir de **50 €**, suivi manuel par un admin (relance, proposition de paiement), sans
     procédure judiciaire ;
  4. à **2 ans** (prescription), le dépassement est abandonné automatiquement et la
     restriction levée.
- **Données** : la restriction est un traitement interne fondé sur l'intérêt légitime (RGPD
  art. 6.1.f), jamais partagé, effacé au paiement ou à la prescription ; un recours humain
  reste ouvert par une réclamation.
- **Clause (CGU § 7)** : « Tant qu'un montant dû au titre d'un dépassement reste impayé après
  mise en demeure, aucune nouvelle réservation ne peut être effectuée depuis votre compte. Le
  paiement du montant dû lève immédiatement cette restriction. Les réservations déjà payées ne
  sont pas affectées. »

### 7.2 Pénalité qu'aucun versement ne couvre

- **Cadre** : clause pénale (C. civ. 1231-5), opposable si acceptée ; compensation
  (C. civ. 1347) ; prescription de 5 ans (C. civ. 2224, C. com. L110-4) ; injonction de payer
  (CPC 1405) ; conservation des données utiles à la créance malgré une demande d'effacement
  (RGPD art. 17.3.e).
- **Décision** :
  1. un reste dû qu'aucun versement n'a couvert depuis **60 jours** est **facturé** à l'hôte,
     payable en ligne sous **30 jours** ;
  2. à l'échéance, **mise en demeure** et **blocage de la création de nouveaux sites** tant
     que le reste dû n'est pas payé (sites existants et réservations en cours inchangés) ;
  3. au-delà de **150 €** cumulés impayés : injonction de payer (décision d'un admin, hors
     application) ; en deçà : abandon motivé possible par un admin (remise existante), le
     blocage restant actif jusqu'à la remise.
- **Clause (CGU § 6)** : « La pénalité est compensée sur les versements dus à l'hôte. Si aucun
  versement ne la couvre dans un délai de 60 jours, ou en cas de fermeture du compte, le solde
  est facturé et payable sous 30 jours. À défaut, la plateforme peut refuser la mise en ligne
  de nouveaux sites jusqu'à complet paiement, sans préjudice de toute action en
  recouvrement. »

### 7.3 Annulations répétées par l'hôte

- **Cadre** : règlement P2B (UE) 2019/1150 pour les hôtes professionnels — motifs dans les
  conditions (art. 3), décision motivée sur support durable (art. 4), préavis de 30 jours avant
  résiliation ; bonne foi et proportionnalité (C. civ. 1104) pour les particuliers ; pas de
  décision entièrement automatisée (RGPD art. 22).
- **Ce qui compte** : annulations par l'hôte de réservations payées (une pénalité est née),
  par site, sur **90 jours glissants** ; une pénalité remise (force majeure) ne compte pas.
- **Barème** :

| Annulations (90 j, par site) | Mesure | Forme |
|---|---|---|
| 1 | Pénalité | Automatique |
| 2 | Avertissement | Email automatique |
| 3 et plus | Procédure : l'hôte est invité à présenter ses observations sous **7 jours**, puis un admin peut **suspendre les nouvelles réservations du site 30 jours** | Décision humaine, motivée par écrit ; réservations payées maintenues |
| Récidive dans les 12 mois | Résiliation avec préavis de 30 jours | Décision humaine, hors application |
| Manquement grave | Suspension immédiate | Décision humaine motivée |

- **Clause (CGU § 6)** : « Les annulations par l'hôte de réservations payées, hors force
  majeure reconnue, sont comptabilisées sur 90 jours glissants. À partir de deux annulations,
  l'hôte reçoit un avertissement. À partir de trois, la plateforme peut, après avoir invité
  l'hôte à présenter ses observations sous 7 jours, suspendre les nouvelles réservations du site
  pour 30 jours par décision motivée. En cas de récidive dans les 12 mois, le contrat peut être
  résilié moyennant un préavis de 30 jours. »

---

## 8. Suppression du compte d'un hôte (décidé le 5 décembre 2026)

- **Cadre** : droit à l'effacement (RGPD art. 17) ; conservation des pièces comptables
  10 ans (C. com. L123-22) et exception de l'art. 17.3.b ; identification des professionnels
  par la place de marché, conservée 6 mois après la fin de la relation (DSA art. 30).
- **Décision** :
  1. chaque fiche de l'hôte est **fermée et anonymisée** : nom « Site fermé », description,
     adresse, ville, code postal, coordonnées et équipements vidés, **photos supprimées du
     stockage** ; la fiche répond 410 et ne se rouvre pas ;
  2. un site rattaché à une **organisation** dont un autre membre `owner` a un compte actif lui
     est **transféré** et reste en ligne (lien d'agenda révoqué) ; sans autre owner, il est fermé ;
  3. réservations, avis (sous « Site fermé »), commissions, versements, factures, grand-livre et
     journal d'audit sont **conservés** ;
  4. l'identité légale de l'hôte (nom, email, téléphone, compte Stripe) est gardée **hors de la
     fiche**, en accès admin tracé : téléphone et compte Stripe 6 mois, nom et email 10 ans ;
  5. l'effacement est refusé tant qu'un cycliste a un **pass en cours** sur une fiche à fermer.
- **Code** : `server/src/gdpr.ts` (`anonymizeUser`), `storage.ts` (`deleteImage`),
  `erased_account_archives`, `retention.ts` ; `server/test/host-erasure.test.ts`.

---

## 9. Connexion par SMS (décidé le 5 décembre 2026)

> **Login SMS différé ; le SMS ne servira qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique ; email + TOTP restent la référence.**

- **Contexte** : la connexion repose sur l'email et le mot de passe, avec une double
  authentification **TOTP** facultative (application d'authentification, codes de secours). Un
  code par SMS était inscrit au planning (R5, « inscription et connexion par SMS »).
- **Pourquoi différer** : un SMS peut être détourné (portabilité ou duplication frauduleuse de la
  ligne, interception) ; en faire le seul moyen de se connecter ou de récupérer un compte
  affaiblirait la sécurité au lieu de la renforcer. Il ajoute aussi un coût par message, un
  fournisseur à choisir et un numéro de téléphone à conserver et à protéger (RGPD art. 5.1.c,
  minimisation) pour un bénéfice qui n'est pas démontré.
- **Décision** :
  1. **aucun** code, dépendance, route ni champ de base pour un login SMS dans l'état actuel ;
  2. s'il est réintroduit, le SMS ne servira qu'à **vérifier un numéro** ou à **notifier**,
     jamais comme **facteur unique** de connexion ni de récupération de compte ;
  3. **email + TOTP** restent la référence (connexion, réinitialisation du mot de passe, 2FA) ;
  4. aucun parcours ne promet un code par SMS ; le canal « SMS » du constat de non-présentation
     reste une **déclaration de l'hôte** (il a écrit au cycliste par ses propres moyens), jamais
     un envoi de la plateforme.
- **Avant toute reprise** : pays cibles, valeur métier, coût par SMS, fournisseur, anti-fraude
  (limites d'envoi, numéros surtaxés), durée de conservation du numéro, mise à jour des CGU et
  de la politique de confidentialité (`TERMS_VERSION`).
- **Code** : rien à ajouter. Garde-fou : `src/lib/noSmsLogin.test.ts` (aucun texte de
  l'application ne promet un code par SMS).

## 10. Date de versement de l'hôte (décidé le 10 décembre 2026, M3)

> **L'hôte est payé une fois la prestation rendue ; une période de pass, dès son paiement.**

- **Contexte** : les lots de versement prenaient les commissions dès le paiement. Une réservation
  pour dans deux mois était versée à l'hôte la semaine suivante ; si le cycliste annulait ensuite,
  il fallait reprendre l'argent sur le virement de l'hôte, et quand son compte Stripe l'avait déjà
  viré à sa banque, la reprise était refusée : le cycliste ne pouvait plus être remboursé.
- **Décision** :
  1. une commission n'entre dans un lot qu'une fois la prestation rendue : fin du créneau passée,
     réservation terminée (sortie anticipée) ou annulée (frais d'annulation acquis) ;
  2. une **période de pass** (facture d'un abonnement, ni annulable ni remboursable par
     l'application) et un **dépassement** (constaté au check-out) sont versés dès leur paiement ;
  3. les CGU (« selon le calendrier de reversement en vigueur ») n'ont pas à changer ; la page
     Revenus de l'hôte annonce la règle.
- **Code** : `serviceRenderedWhere` (`server/src/payouts.ts`), Lot AC (`docs/PLAN_CORRECTION.md`).

## 11. Annulation par le cycliste après le début du créneau (décidé le 10 décembre 2026, M1)

> **Passé 15 minutes après l'heure de début, une réservation payée ne s'annule plus par le
> cycliste ; une absence est traitée comme une non-présentation.**

- **Contexte** : l'annulation ne vérifiait que le statut. Une réservation `confirmed` à laquelle
  personne ne s'était présenté restait annulable pendant et même après le créneau, au taux de la
  politique d'annulation (0 % par défaut) : le cycliste absent était remboursé en entier, le
  barème de non-présentation (§2) ne s'appliquait jamais, et une part déjà versée à l'hôte (§10)
  devait lui être reprise.
- **Décision** :
  1. la tolérance est celle de la création d'une réservation (15 minutes, « j'arrive ») ;
  2. au-delà, seul un admin peut encore annuler ; une réservation **impayée** reste annulable
     (rien n'est remboursé) ;
  3. l'hôte peut alors constater la non-présentation (§2 : délai de grâce, deux contacts tracés,
     frais plafonnés), et le cycliste garder la voie du litige ;
  4. **CGU §7** : à compléter à la relecture juridique (« une réservation commencée ne s'annule
     plus ; une absence relève de la non-présentation »).
- **Code** : `cyclistCancelClosed` (`server/src/routes/reservations.ts` ↔ `src/lib/reservationStatus.ts`),
  Lot AG (`docs/PLAN_CORRECTION.md`).

## 12. Conformité des textes : décisions D1 à D8 (décidé le 9 décembre 2026)

> Arbitrages de l'éditeur sur les points ouverts de `docs/RELECTURE_JURIDIQUE.md` § 2, **à valider
> par l'avocat**. Textes livrés au lot AN (CGU et politique de confidentialité `2026-12-09.1` ;
> correspondance décision → paragraphe : `RELECTURE_JURIDIQUE.md` § 2 ter).

- **D1 — Assurance et garde** : la garde matérielle du vélo relève de l'hôte (dépositaire). L'hôte
  doit justifier, chaque année, d'une responsabilité civile couvrant les biens confiés d'au moins
  **5 000 € par vélo et 50 000 € par sinistre** (un vol collectif touche plusieurs vélos), et d'une
  RC exploitation d'au moins **1 000 000 €** en dommages corporels. Ordres de grandeur : un vélo à
  assistance électrique coûte 1 500 à 4 000 €, un vélo cargo jusqu'à 8 000 € ; 5 000 € couvre
  l'essentiel du parc, 50 000 € une dizaine de vélos. La plateforme souscrit sa propre RC
  professionnelle d'intermédiaire. **Aucun plafond n'est opposé au cycliste consommateur** : une
  clause qui limiterait son droit à réparation est présumée abusive (art. R212-1 6° C. conso.) ;
  les montants sont un minimum exigé de l'hôte, jamais une limite d'indemnisation. Code (lot AL) :
  attestation déposée par l'hôte (fichier privé), vérifiée par un admin, exigée à l'approbation d'une
  fiche en production, rappels 30 jours avant l'échéance et à l'échéance.
- **D2 — Droit applicable** : droit français. Litiges entre professionnels : tribunaux de **Lyon**.
  Le consommateur garde le tribunal de son domicile (art. R631-3 C. conso.) et la protection de la
  loi de son pays de résidence (Rome I, art. 6 ; Bruxelles I bis, art. 18).
- **D3 — Intermédiaire** : place de marché. Obligations à livrer au lot AL : statut
  professionnel/particulier déclaré par l'hôte et affiché (L111-7 et D111-8 C. conso.), données de
  déclaration DAC7 (directive 2021/514, art. 1649 ter A CGI), critères de classement publiés
  (règlement P2B 2019/1150, art. 5 ; L111-7 II), signalement de contenus illicites (DSA, art. 16),
  préavis de 15 jours aux hôtes avant toute modification de leurs conditions (P2B, art. 3).
  Livré au lot AL : seule la qualité de l'hôte est publique (badge et mention sur la fiche) ;
  l'export DAC7 est annuel, par trimestre, tracé ; le classement par défaut est l'ordre des fiches
  les plus récentes, sans placement payant (`/classement`) ; un signalement reçoit une décision
  motivée ; une hausse de commission ou du barème de pénalité n'entre en vigueur que 15 jours après
  l'email aux hôtes, une baisse tout de suite. Reste à l'avocat : les mentions du contrat des hôtes
  (CGU, lot AN).
- **D4 — Rétractation** : le stationnement à date déterminée en est exclu (art. L221-28 12°
  C. conso.) et l'exclusion est énoncée avant la réservation. Les **pass en abonnement** gardent
  14 jours : case de demande d'exécution immédiate, paiement au prorata en cas de rétractation
  (L221-25), bouton de rétractation (directive 2023/2673), rappel avant reconduction d'un pass
  annuel (L215-1). Code : lot AM (`passWithdrawal.ts` : case horodatée `immediate_start_requested_at`,
  `POST /passes/:id/withdraw` au prorata des jours entamés, rien de dû sans la case ; bouton « Se
  rétracter du contrat ici » ; rappel par email entre 75 et 31 jours du terme, et à défaut résiliation
  à tout moment au prorata — `free_termination_since`). Point soumis à l'avocat : la case est une
  condition de la souscription (pas de démarrage différé proposé).
- **D5 — Conservation** : passages 90 jours ; IP et email du journal d'audit 1 an ; compte sans
  connexion effacé après 3 ans (référentiel CNIL « gestion commerciale »), averti 30 jours avant,
  toute connexion l'annule ; pièces comptables 10 ans (L123-22 C. com.). Code : lot AK
  (`env.ts`, `retention.ts`, `inactivity.ts`).
- **D6 — Âge** : 18 ans ou plus, sur déclaration (« Je certifie avoir 18 ans ou plus »), sans pièce
  d'identité (minimisation, art. 5 RGPD) ; un compte signalé mineur est clos par un admin. Code :
  lot AK (case d'inscription, message du serveur).
- **D7 — Médiation** : adhésion obligatoire à un médiateur de la consommation (L612-1 C. conso.).
  Choix sur devis parmi les médiateurs **généralistes des services / commerce en ligne référencés
  par la CECMC** (liste officielle sur economie.gouv.fr/mediation-conso) — par exemple CM2C,
  Medicys, AME Conso ou le CNPM : vérifier le référencement en vigueur, le coût d'adhésion et par
  dossier, la saisine en ligne. Le médiateur est un réglage admin (`mediator_name`, `mediator_url`,
  `mediator_address`), affiché en pied de page, sur la page Litiges du cycliste et dans l'email de
  décision d'un litige ; la liste « prêt pour la mise en ligne » l'exige. La plateforme européenne
  de règlement en ligne des litiges est fermée depuis le 20 juillet 2025 (règlement 2024/3228) :
  aucun lien vers elle. Code : lot AK.
- **D8 — Sous-traitants** : nommés dans la politique de confidentialité : IONOS (hébergement, UE,
  Allemagne), Stripe (paiement), Resend (emails), Mapbox (carte), services de notification push des
  navigateurs. Transferts hors UE de Stripe, Resend et Mapbox encadrés par le Data Privacy Framework
  et des clauses contractuelles types (art. 45 et 46 RGPD). Texte : lot AN.

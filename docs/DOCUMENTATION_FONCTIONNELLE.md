# Documentation fonctionnelle — BikeConciergerie

Version : 1.2 · Dernière mise à jour : 2026-12-07

## 1. Présentation

BikeConciergerie met en relation des **cyclistes** cherchant un stationnement
sécurisé pour leur vélo et des **propriétaires** (owners) exploitant des points de
conciergerie. La plateforme prélève une **commission** sur chaque réservation payée
et reverse le solde aux propriétaires. Des **administrateurs** valident les
conciergeries, supervisent l'activité et gèrent les reversements.

## 2. Rôles & permissions

| Rôle | Description | Peut |
|------|-------------|------|
| **Cyclist** (client) | Utilisateur cherchant à stationner son vélo | Chercher, réserver, payer, faire valider son check-in, noter |
| **Owner** (propriétaire) | Exploitant d'une conciergerie | Créer/gérer sa conciergerie, valider check-in/out, consulter ses revenus |
| **Admin** | Opérateur de la plateforme | Approuver les conciergeries, gérer utilisateurs/rôles, commissions et reversements |

L'inscription cyclist/owner est libre. Le rôle **admin** nécessite un code fourni
par la plateforme (validé côté serveur).

## 3. Fonctionnalités par rôle

### 3.1 Cyclist
- Création de compte, connexion, gestion de profil.
- Découverte des conciergeries sur **carte** (Mapbox) et en **liste**, avec avis et notes.
- **Recherche & filtres** : recherche texte (ville/adresse/nom), prix horaire max,
  capacité min, équipements ; **tri** par prix ou par **distance** ; bouton
  « Autour de moi » (géolocalisation) et autocomplétion d'adresse (si Mapbox configuré) :
  l'adresse choisie devient le point de référence des distances (« Autour de : … », effaçable),
  sans filtrer les fiches sur son texte.
- **Filtre disponibilité en temps réel** : en renseignant un créneau (début/fin), chaque
  conciergerie affiche le nombre de places libres sur ce créneau, mis à jour **en direct**
  (une réservation ou annulation ailleurs se reflète sans rechargement). Une option
  « Uniquement disponibles » masque les conciergeries complètes.
- **Réservation** d'un créneau (dates début/fin) — le prix est calculé automatiquement.
- **Paiement** de la réservation par carte (Stripe Elements / Payment Intents). Sans clé Stripe
  configurée en développement, le paiement est simulé ; en production la clé est obligatoire.
- Obtention d'un **QR code + code PIN** pour le check-in.
- **Rappel par email** avant le début d'une réservation à venir.
- **Notation** de la conciergerie après une réservation terminée.
- Consultation de ses réservations, paiements et **reçus**.
- **Préférences de notification** : activer/désactiver les emails non critiques (reçu de
  paiement, rappel de réservation) depuis son profil. Les emails de sécurité restent envoyés.

### 3.2 Owner
- Création et édition de sa **conciergerie** (adresse, coordonnées GPS, tarifs
  horaire/journalier et, en option, hebdomadaire/mensuel, **politique d'annulation**
  — délai gratuit et taux de frais —, capacité, équipements choisis dans une liste fixe (Lot X),
  **photos**).
- Ajout de **photos** de la conciergerie (jusqu'à 8, la première servant de vignette),
  affichées sur les listes et la fiche détaillée.
- Soumission à **validation** de la plateforme (statut en attente → approuvée/rejetée).
- Gestion de la **capacité disponible** (avec journal d'audit).
- **Check-in** des cyclistes par saisie du PIN ou scan du QR (à la caméra du téléphone avec Chrome/Edge — `BarcodeDetector` natif —, sinon code collé ou saisi).
- **Contrôle des pass** (`/controle`) : le QR de « Mon accès » est un lien ; scanné avec l'**appareil photo** de n'importe quel téléphone (iPhone compris), il ouvre la page de contrôle et vérifie le pass aussitôt. Personnel non connecté : connexion, puis retour automatique au contrôle. Le code PIN reste toujours possible.
  indisponibles sur une période.
- **Check-in** des cyclistes par saisie du PIN ou scan du QR.
- **Check-out** des cyclistes ; un **dépassement** d'horaire est calculé et dû par le
  cycliste, qui le règle en ligne ; l'hôte rend le vélo dans tous les cas et peut y renoncer
  depuis son agenda.
- Consultation de ses **revenus** (commissions déduites) et de l'historique des paiements.
- Configuration de son **compte de versement** (Stripe Connect) pour recevoir ses
  reversements.
- Réception d'une **alerte email à chaque nouvelle réservation** de sa conciergerie.

### 3.3 Admin
- **Approbation / rejet** des nouvelles conciergeries (avec motif).
- **Tableau de bord** : nombre d'utilisateurs, de conciergeries, réservations, volume
  payé, commissions.
- **Gestion des utilisateurs** et de leurs rôles, avec **suspension / réactivation** de
  compte : un compte suspendu ne peut plus se connecter ni utiliser une session ouverte
  (effet immédiat), ses données sont conservées et l'action est tracée au journal d'audit.
  Un administrateur ne peut pas suspendre son propre compte.
- Configuration du **barème de commission** : taux (%) + **frais fixe** par réservation ;
  chaque modification crée une **nouvelle version** (l'historique des taux est conservé).
- **Reversements** aux propriétaires : par lots uniquement (§4.7) ; une commission ne passe « payée » qu'au versement effectif de son lot.
- **Remboursements** : rembourser une réservation payée (refund Stripe si configuré) ;
  la commission associée est annulée.
- **Journal d'audit** : consultation de l'historique horodaté des actions sensibles —
  côté **admin** (approbation/rejet de conciergerie, changement de rôle, résolution/rejet
  de litige, opérations de reversement) et côté **owner** (création/modification/suppression
  de conciergerie, changement de capacité, blocages de créneaux) — avec l'acteur à
  l'origine, la cible et les détails.

## 4. Parcours utilisateur (workflows)

### 4.1 Inscription & connexion
1. Le visiteur choisit un type de compte (Cycliste / Propriétaire) et s'inscrit. Le mot
   de passe doit respecter une **politique** (≥ 8 caractères, avec minuscule, majuscule
   et chiffre). L'inscription exige l'**acceptation explicite des CGU et de la politique
   de confidentialité** (case à cocher, non pré-cochée) : le serveur refuse toute
   inscription sans ce consentement et en conserve la **date** et la **version** acceptée
   (preuve RGPD). Les deux textes sont consultables sans compte sur `/cgu` et
   `/confidentialite`.
2. À l'inscription, un profil est créé et le rôle attribué. Une session (JWT) est ouverte.
   Un **email de confirmation** est envoyé ; l'utilisateur peut confirmer son adresse via
   le lien (statut visible dans son profil, avec possibilité de **renvoyer** le lien). Tant
   que l'email n'est pas confirmé, une **bannière** non-bloquante le rappelle en haut de l'app.
3. Depuis son profil, tout utilisateur peut **exporter ses données** (fichier JSON : profil,
   réservations, paiements, pass, organisations et leur facturation pour un owner ou billing,
   sessions ouvertes sans leur jeton, actions du journal d'audit faites par la personne) et
   **supprimer son compte** : la suppression exige le mot de passe (un mauvais mot de passe
   compte dans le verrouillage), est refusée tant qu'une réservation, un pass ou un litige
   est en cours ou que des revenus restent à verser, efface les informations personnelles
   (textes libres et motifs compris) et conserve les pièces comptables obligatoires sous
   forme anonymisée (les fiches d'un propriétaire supprimé sont fermées et leurs photos
   effacées).
4. L'accès administrateur passe par une page dédiée nécessitant un code.
5. Après plusieurs échecs de connexion, le compte est **temporairement verrouillé** pour
   contrer les attaques par force brute. Une adresse sans compte se verrouille au même seuil
   et répond au même rythme : on ne peut pas deviner qui est inscrit en se connectant.
5. Depuis son profil, l'utilisateur peut **changer son mot de passe** ; cela déconnecte
   ses autres appareils. La déconnexion révoque la session côté serveur.
   Il peut aussi activer la **double authentification (2FA)** via une application
   d'authentification (QR code) : un **code** est alors demandé à chaque connexion, avec
   des **codes de secours** à usage unique en cas de perte de l'appareil. Activer ou
   désactiver la 2FA demande le mot de passe et déconnecte les autres appareils ; un code
   ne sert qu'une fois, et des codes faux répétés verrouillent le compte. La 2FA ne s'active
   qu'avec une adresse email **vérifiée** (sinon quelqu'un qui s'inscrirait avec l'adresse
   d'autrui pourrait verrouiller le compte derrière son propre code).
6. En cas d'oubli, le lien **« Mot de passe oublié ? »** envoie par email un lien de
   réinitialisation à usage unique (valable 1 h) permettant de définir un nouveau mot
   de passe sans être connecté ; toutes les sessions existantes sont alors révoquées.
   Réinitialiser prouve aussi la possession de l'adresse : elle est marquée vérifiée, et
   une 2FA activée avant cette preuve est retirée.

### 4.2 Réservation (cyclist)
1. Le cycliste sélectionne une conciergerie approuvée et une **formule** : **pass mensuel**
   (proposé par défaut si le site publie un tarif mensuel) ou **pass annuel** (10 × le tarif
   mensuel, « 2 mois offerts »), **pass journée** (24 h) ou **sur mesure** (début/fin libres).
   Les pass mensuel et annuel sont des **abonnements** : ils démarrent au paiement (carte,
   via Stripe), se renouvellent à chaque échéance et se résilient à tout moment depuis
   **« Mes pass »** (`/passes`) — ils restent valables jusqu'à la fin de la période payée.
   Le pass journée ne demande que la date de début et enchaîne sur le paiement (`/payments`).
   L'accueil met le pass en avant (« Prendre un pass » → `/pass`, comparatif des formules et
   FAQ). Flags admin : sans `passes_enabled`, seul le sur-mesure reste (le serveur refuse toute nouvelle souscription, les pass en cours continuent) ; sans
   `hourly_enabled`, le sur-mesure exige au moins 24 h.
2. Le **prix est calculé par le serveur** selon les tarifs et la durée.
3. La réservation est créée au statut **pending** ; un **QR/PIN** est généré. Le
   **propriétaire est alerté par email** de la nouvelle réservation.
4. Le cycliste **paie** → la réservation passe **confirmed**, une **commission** est
   enregistrée.
5. Le cycliste peut **annuler** avant le check-in ; le remboursement (total ou partiel) suit
   la politique d'annulation de la conciergerie. Une réservation **payée** ne s'annule plus
   au-delà de 15 minutes après son heure de début (Lot AG) : une absence est alors traitée comme
   une non-présentation (frais plafonnés, constatés par l'hôte).
6. À l'approche du début, le cycliste reçoit un **rappel par email** (une seule fois).

### 4.3 Check-in / Check-out (owner)
1. À l'arrivée, le propriétaire valide le **PIN** ou le **QR** → réservation **in_progress**.
2. Au départ, le propriétaire effectue le **check-out** → réservation **completed** ;
   si l'heure de fin est dépassée de plus de 15 minutes, le **dépassement** (heures entamées
   × tarif horaire, plafonné) devient une somme à part : le cycliste est prévenu par email
   et la règle depuis « Paiements » ; elle ne s'ajoute jamais au montant de la réservation.

### 4.4 Notation (cyclist)
1. Après une réservation **completed**, le cycliste peut laisser **une** note (1–5) et
   un commentaire.
2. La note moyenne et le nombre d'avis sont affichés sur la conciergerie, dans la fiche comme
   dans la liste (tri « Mieux notés » possible).

### 4.5 Validation conciergerie (admin)
1. Un owner crée une conciergerie → statut **pending**.
2. L'admin l'**approuve** (elle devient visible publiquement) ou la **rejette** (motif).

### 4.6 Commissions & reversements
1. Chaque paiement crée une écriture de commission (part plateforme + net owner).
2. Les commissions dues sont reversées **par lots** (§4.7) : une commission ne passe **payée** qu'au versement effectif du lot, jamais par marquage manuel.
3. L'owner suit ses montants en attente et payés.

### 4.7 Reversements automatiques (lots)
1. L'admin **génère les reversements** : les commissions dues sont regroupées par
   propriétaire en **lots** (un lot = un versement, avec référence, montant et nombre de
   commissions). La génération est répétable (aucune commission n'est regroupée deux fois)
   et peut aussi être **périodique** (planificateur configurable ou cron externe).
   **Une commission n'entre dans un lot qu'une fois la prestation rendue** (Lot AC) : fin du
   créneau passée, réservation terminée ou annulée. Une période de pass et un dépassement sont
   versés dès leur paiement. Ainsi, une annulation avant la prestation n'a jamais à reprendre
   l'argent de l'hôte.
2. Chaque lot suit un cycle de vie : **en attente → en cours → versé**, ou **échec**
   (avec motif) si une commission n'est plus due entre-temps (remboursement).
3. Un lot en échec peut être **relancé** ; un lot en attente ou en échec peut être
   **annulé**, ce qui libère ses commissions pour un futur regroupement. Un lot **en cours**
   ne s'annule pas (un virement est peut-être parti). Si Stripe ne dit pas si le virement a
   abouti (coupure réseau, panne), le lot reste **en cours** avec un motif ; il est revérifié
   automatiquement après 10 minutes, ou par le bouton **« Vérifier le virement »** : le virement
   déjà fait est retrouvé, jamais refait. Avant chaque essai, et avant toute annulation, le
   virement du lot est cherché chez Stripe : un lot déjà payé n'est ni reviré ni annulé.
   **Versements suspendus** : si Stripe connaît un virement d'un lot que la base ignore (base
   restaurée d'une sauvegarde plus ancienne), aucun nouveau lot n'est créé — ses commissions
   seraient payées une seconde fois. La page Reversements le signale ; l'admin fait le
   rapprochement, puis **reconnaît** chaque virement avec une note.
4. Le propriétaire consulte ses propres lots et leur statut. Il **configure son compte
   de versement** (Stripe Connect) depuis sa page Revenus ; le versement échoue tant que
   ce compte n'est pas prêt (en mode Stripe réel).
5. **Exports comptables** : l'admin exporte les reversements et le grand-livre des
   commissions en **CSV** (ouvrable dans Excel), et télécharge un **bordereau PDF** par
   lot (détail des commissions et total à reverser). Le propriétaire peut télécharger le
   bordereau de ses propres lots.

### 4.8 Litiges
1. Un cycliste **déclare un litige** sur une réservation qu'il a payée (motif + suivi de
   l'historique). Un seul litige ouvert à la fois par réservation.
2. L'admin **arbitre** : **rembourser** (montant total ou partiel, émis via Stripe) ou
   **rejeter**. Un remboursement réduit d'abord la part du propriétaire, puis, si besoin,
   la commission de la plateforme ; un remboursement total annule et libère la réservation.
   Si la part du propriétaire a déjà été versée, elle est reprise sur son virement Stripe
   avant le remboursement ; si Stripe refuse (solde insuffisant), rien n'est remboursé et le
   cas se traite à la main.
4. Un remboursement fait directement dans Stripe, ou une **contestation bancaire**
   (chargeback), est repris automatiquement : le remboursement est écrit comme les autres ;
   une contestation gèle la commission et alerte les administrateurs par email, puis la
   dégèle (gagnée) ou l'écrit comme remboursement (perdue).
3. Le cycliste voit le litige passer à **Résolu** (avec le montant remboursé) ou **Rejeté**
   (avec la décision).

### 4.9 Reporting (admin)
1. L'admin dispose d'un tableau de bord **Reporting** (`/admin/reports`) : indicateurs
   clés (volume transigé, commission plateforme, net propriétaires, montants reversés,
   nombre de remboursements), **graphiques** d'évolution mensuelle (volume/commission,
   reversements), répartition des réservations par statut et **top conciergeries** par
   revenu.
2. La période d'analyse est ajustable (3, 6 ou 12 derniers mois).

### 4.10 Grand-livre comptable (admin)
1. L'admin consulte le **grand-livre** (`/admin/ledger`) : un **journal** de toutes les
   écritures financières (paiement, versement, remboursement, annulation), filtrable par
   type et exportable en CSV.
2. Des **soldes par compte** (volume, commission, dû/versé aux propriétaires, remboursé,
   frais d'annulation) et un **indicateur de réconciliation** confirment que les comptes
   sont équilibrés.

### 4.11 Prospects employeurs (landing + admin)
1. Un employeur visite `/employeurs` : il **estime son budget** (salariés × prix par salarié,
   minimum facturé, part des pass prise en charge — tarifs issus des réglages admin) et laisse
   ses coordonnées. Un accusé de réception lui est envoyé.
2. L'admin suit les demandes dans `/admin/leads` (statut nouveau → contacté → qualifié / perdu,
   tracé à l'audit) et les exporte en CSV.
3. Les prospects sans contact depuis **3 ans** sont supprimés automatiquement.
4. **Canal d'arrivée (lot H2)** : les paramètres UTM de la première page visitée dans la session
   (`utm_source`, `utm_medium`, `utm_campaign`, et `utm_content` s'il tient) sont gardés le temps
   de la session (`sessionStorage`, `src/lib/attribution.ts`) et envoyés comme **source** de la
   demande, au format `source/medium/campaign` tronqué à 50 caractères (ex.
   `linkedin/social/2027q1-employeur-lyon`). Sans UTM, la source reste `landing`. Une valeur hors
   convention (majuscules mises à part : autre chose que lettres, chiffres, `.`, `_`, `-` — un email
   par exemple) est écartée : aucune donnée personnelle n'est retenue. La source s'affiche sur
   chaque prospect dans `/admin/leads` et figure à l'export CSV.

### 4.12 Organisations (opérateurs et employeurs)
1. Tout compte peut créer une **organisation** (opérateur multi-sites ou employeur) : il en
   devient **owner**. Elle reste **en attente** jusqu'à sa validation par un administrateur
   (`/admin/organizations`), qui peut aussi la **suspendre** (accès coupé pour ses membres).
2. Rôles dans l'organisation : **owner** (tout), **manager** (membres et sites, sans nommer
   d'owner), **staff** et **billing** (consultation). Un membre ne change jamais son propre
   rôle ; une organisation garde toujours au moins un owner.
3. Un owner ou un manager **invite** une personne par son email (organisation validée,
   50 invitations ouvertes au plus, valables 14 jours) : personne n'est jamais ajouté
   directement. La réponse est la même que l'adresse ait un compte ou non. L'invité·e accepte
   ou refuse depuis son **profil**, avec un compte dont l'adresse **vérifiée** est celle
   invitée ; tant qu'elle ne l'est pas, le nom de l'organisation reste masqué et les boutons
   inactifs. Une invitation ne sert qu'une fois, et seulement tant que la personne qui l'a
   envoyée en a encore le droit : membre retiré, rôle abaissé ou compte suspendu ⇒ ses
   invitations ne valent plus. L'owner ou le manager rattache aussi les
   **sites** dont il est lui-même propriétaire.
4. Un membre retiré perd l'accès immédiatement ; une organisation dont on n'est pas membre
   est introuvable. Un membre qui part emporte les sites dont il est l'hôte (ils quittent
   l'organisation) et la clé PIN de chaque site concerné est renouvelée. Le dernier owner
   d'une organisation qui a d'autres membres ne peut pas supprimer son compte. La suspension
   d'un compte ou d'une organisation renouvelle aussi la clé PIN des sites concernés ; un
   appareil de contrôle refusé par le serveur oublie le paquet hors ligne du site.

### 4.13 Console opérateur
1. Un membre d'une organisation **opérateur** ouvre `/operator` (« Console opérateur » dans le
   menu hôte) : occupation actuelle sur l'ensemble des sites, pass actifs, revenu net des 30
   derniers jours, montant restant à verser aux hôtes, litiges ouverts. Les chiffres se
   rafraîchissent toutes les 30 secondes.
2. La liste des sites (paginée) donne, pour chacun, l'occupation, les pass actifs et le revenu ;
   la fiche d'un site détaille tarifs, conditions d'annulation et activité. L'équipe n'est
   visible que des owners et managers.
3. Une organisation en attente de validation est signalée ; un site d'une autre organisation
   est introuvable.

### 4.14 Accès aux sites avec un pass
1. Le titulaire d'un pass actif présente un **QR code** dont le code à 6 chiffres change toutes les
   30 secondes ; le même code peut être donné à voix haute ou tapé (**PIN**) quand le scan est
   impossible. Son téléphone le génère même sans réseau, jusqu'à la fin de la période payée.
2. Le personnel du site (hôte, ou owner/manager/staff de l'organisation du site) contrôle l'entrée :
   en ligne, le serveur décide ; hors ligne, l'appareil vérifie avec un paquet téléchargé (valable
   24 h) puis **renvoie les entrées au serveur**, qui les revalide et trace celles qu'il refuse.
3. Un code ne sert qu'une fois. Sont refusés : un QR falsifié ou expiré, un pass d'un autre site,
   un pass résilié ou **révoqué**. L'hôte ou un manager peut couper l'accès d'un pass sur incident
   (motif obligatoire, journalisé) et le rétablir.
4. L'historique des passages figure dans l'export RGPD du cycliste et est effacé avec son compte.
5. **Côté cycliste** : « Mon accès » (`/acces`, aussi depuis « Mes pass ») affiche le QR et le PIN
   de chaque pass en cours. Il suffit d'ouvrir la page **une fois avec du réseau** : ensuite elle
   fonctionne hors connexion. Ces identifiants sont effacés de l'appareil à la déconnexion.
6. **Côté personnel** : « Contrôle des pass » (`/controle`, menu de l'hôte, ou « Contrôler les
   entrées » sur la fiche d'un site de la console opérateur). On choisit le site, on scanne le QR
   (douchette ou application de scan) ou on tape le PIN. Sans réseau, l'appareil tranche seul et
   met l'entrée de côté ; au retour du réseau, il la fait confirmer et liste celles que le serveur
   refuse après coup. Après un contrôle, un gestionnaire peut couper l'accès du pass sur incident.

## 5. Règles métier

- **Tarification** : paliers dégressifs choisis par le serveur selon la durée —
  **horaire** (< 24 h), **journalier** (< 7 j), **hebdomadaire** (< 30 j) puis **mensuel**
  (≥ 30 j). Les tarifs hebdomadaire et mensuel sont optionnels : s'ils ne sont pas
  renseignés, le calcul retombe sur le palier inférieur. Le montant est toujours calculé
  côté serveur.
- **Commission** : `taux × montant + frais fixe` (taux et frais configurables, versionnés),
  prélevée sur le montant payé ; le solde est dû au propriétaire. Chaque commission
  conserve le barème appliqué au moment du paiement.
- **Dépassement** : 15 minutes de tolérance ; ensuite chaque heure entamée depuis l'heure
  de fin est due au tarif horaire, dans la limite du tarif journalier (sept fois pour une
  réservation de plus de 24 h). Paiement séparé, reçu distinct, commission au même taux ;
  la part de l'hôte rejoint ses versements une fois payée. Le vélo est toujours rendu.
  L'hôte ou un admin peut y renoncer (motif tracé). Aucun dépassement sur un pass.
  Impayé : rappel par email et notification 3 jours après le check-out ; à 10 jours, une
  **mise en demeure** (8 jours pour payer). Passé ce délai, plus de nouvelle réservation ni
  de nouveau pass depuis le compte jusqu'au paiement, qui lève aussitôt la restriction ; les
  réservations payées ne sont pas touchées, le vélo n'est jamais retenu, aucuns frais de
  recouvrement. Dès 50 €, un admin suit l'impayé à la main ; à 2 ans (prescription), il est
  abandonné automatiquement. Un admin peut
  rembourser un dépassement payé, en tout ou partie, avec un motif ; le cycliste est prévenu
  et la réservation elle-même n'est pas touchée.
- **Annulation par l'hôte** : avant le dépôt du vélo, l'hôte (ou un admin) peut annuler en
  donnant un motif. Le cycliste est remboursé de tout, commission comprise, et prévenu par
  email (remboursement sous 14 jours).
- **Non-présentation** : après 2 h de grâce (24 h pour une réservation de plus de 24 h),
  l'hôte peut clôturer une réservation payée dont le vélo n'a jamais été déposé. Frais
  retenus : jusqu'à 24 h, le plus élevé entre une heure, 50 % et 5 € ; au-delà, le plus élevé
  entre une journée et 25 %, dans la limite de 7 journées ; jamais plus que le montant payé.
  Le solde est remboursé ; les pass ne sont pas concernés. Avant de constater, l'hôte trace au
  moins **deux tentatives de joindre le cycliste** (« Tenter de joindre » : email envoyé par la
  plateforme, SMS ou appel déclarés, note facultative). Si la place libérée est **relouée** alors
  que le site est complet, les frais sont réduits de ce que la nouvelle location rapporte sur le
  créneau abandonné : le cycliste absent est remboursé de la différence, automatiquement, et
  prévenu par email.
- **Capacité / anti-surbooking** : une réservation est refusée si toutes les places
  ouvertes (`available_capacity`) sont déjà occupées par des réservations actives ou
  des **blocages** qui chevauchent le créneau demandé. La disponibilité s'affiche en
  direct (et se met à jour en temps réel) lors de la sélection des dates.
- **Un avis par réservation**, uniquement pour les réservations terminées.
- **Annulation** : le cycliste peut annuler une réservation en attente (`pending`, sans
  frais) comme une réservation confirmée (payée). Chaque conciergerie définit un **délai
  d'annulation gratuite** (heures avant le début) et un **taux de frais** appliqué en cas
  d'annulation tardive ; le remboursement (total ou partiel) est calculé côté serveur et
  émis via Stripe le cas échéant. Les **frais retenus se partagent au prorata** : le
  propriétaire garde sa part nette, la plateforme sa commission (comptée en frais
  d'annulation). Le reçu reste disponible et indique le montant remboursé.
- **Visibilité** : seules les conciergeries **approuvées et actives** sont publiques.

## 6. Cycles de vie (états)

**Réservation** : `pending` → `confirmed` (paiement) → `in_progress` (check-in) →
`completed` (check-out). `cancelled` possible depuis `pending` ou `confirmed`.

Une réservation `pending` qui n'est pas payée dans les 30 minutes est annulée
automatiquement et sa place libérée ; l'heure limite est affichée au cycliste.

**Paiement** : `pending` → `paid` → `partially_refunded` (annulation avec frais, litige
partiel) → `refunded` (plus rien n'est acquis : remboursement admin, litige ou annulation
sans frais).

**Conciergerie (approbation)** : `pending` → `approved` ou `rejected`. Une fiche approuvée
repasse `pending` — et sort de la recherche — quand son propriétaire en modifie le nom, la
description, l'adresse, les photos ou les tarifs ; le formulaire le prévient avant.

**Commission** : `pending` → `paid` (au reversement), `on_hold` (gelée pendant une
contestation bancaire, hors des reversements jusqu'à son issue), ou `refunded` (si la réservation
est remboursée — la commission est alors exclue des reversements). Un remboursement partiel
réduit ses montants (au prorata pour une annulation, part du propriétaire d'abord pour un
litige) ; elle reste due pour le reste.

**Lot de reversement (Payout)** : `pending` → `processing` → `paid`, ou `failed` (retry
possible), ou `cancelled` (depuis `pending`/`failed` seulement ; les commissions rattachées sont
libérées). Un lot `processing` dont le virement a un résultat inconnu y reste jusqu'à sa
vérification.

**Litige (Dispute)** : `open` → `resolved` (remboursement total/partiel) ou `rejected`.

## 7. Écrans / pages

| Route | Écran | Rôle |
|-------|-------|------|
| `/` | Accueil (carte + liste) | public/cyclist |
| `/pass` | Présentation des pass (mensuel, annuel, journée) | public |
| `/employeurs` | Offre employeurs (formulaire de contact) | public |
| `/auth`, `/auth/admin` | Connexion / inscription | public |
| `/forgot-password`, `/reset-password` | Mot de passe oublié / réinitialisation | public |
| `/verify-email` | Confirmation d'adresse email (Lot X : connexion au compte demandée d'abord) | public |
| `/cgu`, `/confidentialite` | Conditions générales / politique de confidentialité | public |
| `/reservations` | Mes réservations | cyclist |
| `/reservation/:id/qr` | QR / PIN de check-in | cyclist |
| `/reservation/:id/review` | Laisser un avis | cyclist |
| `/payments`, `/receipt/:id` | Paiements et reçus | cyclist |
| `/disputes` | Mes litiges (déclarer / suivre) | cyclist |
| `/passes` | Mes pass (abonnements, paiement, annulation) | cyclist |
| `/acces` | Présenter son pass (QR + PIN, aussi hors ligne) | cyclist |
| `/profile` | Profil | tous |
| `/owner` | Tableau de bord propriétaire | owner |
| `/owner/agenda` | Agenda (réservations + blocages, abonnement iCal, annulation et non-présentation) | owner |
| `/owner/concierges`, `/owner/concierge/new`, `/owner/concierge/:id`, `/owner/concierge/:id/edit` | Gestion conciergeries | owner |
| `/owner/validation` | Check-in / check-out | owner |
| `/owner/commissions` | Revenus et versements | owner |
| `/owner/stats` | Statistiques (KPI, séries, revenu par conciergerie) | owner |
| `/owner/disputes` | Litiges reçus sur ses conciergeries | owner |
| `/controle` | Contrôle des pass à l'entrée (caméra ou PIN, hors ligne) | owner, admin, personnel d'organisation |
| `/operator`, `/operator/:orgId/sites/:siteId` | Console opérateur (sites, occupation, équipe) | membre d'organisation |
| `/admin` | Tableau de bord admin | admin |
| `/admin/concierges` | Validation conciergeries | admin |
| `/admin/users` | Gestion utilisateurs | admin |
| `/admin/commissions`, `/admin/payouts` | Commissions & reversements | admin |
| `/admin/disputes` | Arbitrage des litiges | admin |
| `/admin/reports` | Reporting (KPI, graphiques, top conciergeries) | admin |
| `/admin/ledger` | Grand-livre comptable | admin |
| `/admin/audit` | Journal d'audit | admin |
| `/admin/settings` | Réglages plateforme (formules, tarifs proposés, pénalités) | admin |
| `/admin/integrations` | Intégrations : état des services externes, tests, liste « prêt pour la mise en ligne » (aucune clé affichée ni modifiable) | admin |
| `/admin/leads` | Prospects employeurs | admin |
| `/admin/organizations` | Organisations (opérateurs, employeurs) | admin |

## 8. Périmètre & limites actuelles

- **Paiement** : Stripe (Payment Intents + Elements + webhook + remboursements) ; le mode
  simulé n'existe qu'en dev/test. En production, `STRIPE_SECRET_KEY` est obligatoire
  (démarrage refusé sinon).
- **Disponibilité temps réel** : anti-surbooking, blocages owner et poussée SSE en place.
- **Dépassement** : encaissé par un paiement séparé (tolérance, plafond, reçu distinct).
  Relances automatiques (J+3, J+10) et remboursement par un admin livrés ; reste à décider
  ce qui suit un impayé après le dernier rappel.
- **Annulation par l'hôte et non-présentation** : livrées, depuis l'agenda de l'hôte (détail
  du jour) : « Annuler » tant que le vélo n'est pas déposé, « Non-présentation » une fois le
  délai de grâce passé et deux tentatives de contact tracées (« Tenter de joindre » dès l'heure
  de début) ; motif obligatoire, conséquences annoncées avant confirmation. L'hôte
  qui annule lui-même une réservation **payée** doit une **pénalité** à la plateforme (15 % du
  montant, 10 € au moins, 50 € au plus par défaut ; barème réglable par un admin), annoncée
  avant confirmation. Elle ne réduit jamais le remboursement du cycliste : elle est déduite
  des prochains versements, en plusieurs fois si un versement ne suffit pas (l'hôte reçoit
  toujours au moins 1 € par versement), visible dans « Mes revenus » avec ce qui est déjà
  déduit et ce qui reste ; un admin peut remettre le reste (force majeure). Aucune pénalité
  si c'est un admin qui annule ou si la réservation n'était pas payée. Une pénalité qu'aucun
  versement n'a entamée depuis 60 jours (ou à la fermeture du compte) est **facturée**,
  payable en ligne sous 30 jours (« Régler en ligne ») ; à l'échéance, **mise en demeure** et
  plus aucune nouvelle conciergerie publiable jusqu'au paiement. Au-delà de 150 € impayés,
  un admin peut engager une injonction de payer (hors application).
- **Annulations répétées** : on compte par site, sur 90 jours, les annulations de
  réservations payées par l'hôte (hors pénalité remise pour force majeure). À 2 :
  avertissement automatique par email. À 3 et plus : un admin peut ouvrir une procédure
  (l'hôte présente ses observations sous 7 jours), puis suspendre les nouvelles réservations
  du site 30 jours par décision motivée ; le site sort de la liste publique, les réservations
  payées restent dues. Récidive dans les 12 mois : résiliation avec préavis de 30 jours,
  décidée hors application. Aucune décision n'est automatique.
- **Nouvelles CGU** : ces mesures ne s'appliquent qu'à qui a accepté la version des CGU qui
  les prévoit, présentée à la connexion suivante (accepter, ou se déconnecter).
- **Réservations impayées** : annulées automatiquement 30 minutes après leur création si
  elles ne sont pas payées (la place est libérée) ; une demande de pass jamais payée est
  close après 23 h.
- **2FA** : disponible, avec anti-rejeu et verrouillage des échecs (P1-16 livré).
- **Reprise de compte (lot W)** : se déconnecter retire les notifications push de l'appareil ;
  changer ou réinitialiser son mot de passe les retire de tous les appareils (l'appareil courant
  se réinscrit). Une réinitialisation qui prouve l'adresse pour la première fois retire la 2FA
  et le compte de versement branchés avant. Dans une organisation, SIRET, TVA et email de
  facturation ne sont visibles que des rôles owner et billing.
- **RGPD** : export et effacement complets (textes libres, motifs, IP et email du journal
  d'audit, photos des fiches fermées compris — lots N et S ; motifs de capacité et de blocage
  saisis par la personne — lot W) ; durées de conservation des
  passages et du journal fixées par le déploiement (décision D5 en attente).
- **Exploitation** (lots R et V) : sauvegarde et restauration outillées, démarrage refusé
  sur une configuration dangereuse, mises à jour par version figée avec retour arrière ;
  l'API reste disponible si Redis tombe.
- **Login SMS** : différé (R5) ; le SMS ne servira qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique — email + TOTP restent la référence. **Mobile Money** : hors périmètre (post-MVP).

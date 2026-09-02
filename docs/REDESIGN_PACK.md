# BikeConciergerie — Pack de prompts de redesign

**Phase 1 : Claude Design** (direction artistique + maquettes de tous les écrans)
**Phase 2 : Claude Code** (réimplémentation dans `bike-safe-spot`, UI uniquement)

Source de vérité fonctionnelle : `DOCUMENTATION_FONCTIONNELLE.md` v1.0. Aucun prompt de ce pack n'invente de fonctionnalité : chaque écran est décrit avec ses données réelles, ses états et les règles métier qui doivent devenir **visibles** à l'écran.

> **Stack réelle** (corrigée le 21/08/2026 par lecture du code — voir `REDESIGN_MAP.md` §1.1) :
> React 18 + Vite + TypeScript + Tailwind 3.4 + shadcn/ui, **données servies par une API
> Express + Prisma + PostgreSQL sous `server/`** — il n'y a plus de Supabase dans ce projet —,
> routes React Router telles que déclarées dans `src/App.tsx` (le §7 de la doc en omet une).

> **Copie de travail versionnée.** Ce fichier est la copie du pack de prompts
> importée dans le dépôt le 21/08/2026, corrigée contre le code réel. Corrections
> apportées :
>
> - **21/08** — l'hypothèse de stack ci-dessus (Supabase n'existe plus) ; **C0**,
>   qui redemandait un `REDESIGN_MAP.md` déjà écrit et s'appuyait sur deux
>   sections périmées de la documentation fonctionnelle ; **C1**, qui ne voyait le
>   dégradé et l'orange admin que comme des variables CSS alors qu'ils sont
>   écrits en dur dans le JSX.
> - **25/08** — le **garde-fou §4.3**, qui reprenait le §8 périmé de la
>   documentation et faisait implémenter en « état dégradé assumé » six parcours
>   qui sont complets (Stripe, uploads, PDF, emails, tri par distance, litiges) ;
>   le prompt de paiement **P3B**, qui décrivait le paiement comme « simulé » pour
>   la même raison ; et le lot **P5**, auquel manquait l'écran `/owner/stats`.
> - **02/09** — les deux derniers sujets absents du pack : la **PWA installable**
>   (jeu d'icônes et couleurs du manifeste en **P0.6**, invite d'installation en
>   **P7E**, `theme_color` de `vite.config.ts` ajouté aux endroits où vit
>   l'ancienne charte en **C1.4**) et les **notifications push Web Push**
>   (**P4D**, la carte du profil avec ses deux niveaux et ses six états).
>
> Les trois écarts relevés au §1 de `REDESIGN_MAP.md` sont désormais tous
> reportés. Le pack reste à relire contre le code si celui-ci évolue.


---

## 0. Mode d'emploi

| Ordre | Où | Prompt | Sortie attendue |
|---|---|---|---|
| 1 | Claude Design | **P0** — Design system | Page « fondations » : tokens, type, composants, états |
| 2 | Claude Design | **P1 → P7** | Un lot d'écrans maquettés par prompt |
| 3 | Claude Code | **C0** — Ancrage | Vérification et complément de `REDESIGN_MAP.md`, aucun code modifié |
| 4 | Claude Code | **C1** — Socle thème | Tokens Tailwind + polices + overrides shadcn |
| 5 | Claude Code | **C2** — Primitives | Composants partagés (bande réfléchissante, statut, code mono, etc.) |
| 6 | Claude Code | **C3 → C8** | Migration route par route, un lot par session |
| 7 | Claude Code | **C9** — Recette | a11y, responsive, non-régression |

Règle de travail : **un lot = une session**. Coller à chaque fois le bloc « Socle DA » (§1) en tête du prompt, sinon la direction dérive d'un écran à l'autre.

---

## 1. Socle DA — bloc à coller en tête de CHAQUE prompt

```
DIRECTION ARTISTIQUE — BIKECONCIERGERIE (à respecter à la lettre)

Sujet : stationnement vélo sécurisé en ville. Audience : cyclistes urbains,
commerçants/gardiens de local, opérateurs de la plateforme. Le produit vend une
seule chose : la certitude que le vélo sera là au retour.

PALETTE (rôles, jamais décoratifs) — dérivée de l'illustration héro existante :
  --nuit-atelier      #16302A  surfaces sombres : header, héro, zones sécurisées
  --vert-conciergerie #0E6B48  action principale, confiance, « place libre »
  --ocre-facade       #E3A63C  accent secondaire, graphes, badges de capacité
  --brique-velo       #B8402C  alerte, litige, rejet, retard, dépassement
  --haute-visibilite  #D9F24B  SIGNAL DE SÉCURITÉ UNIQUEMENT
  --bitume            #14181A  texte principal
  --trottoir          #F3F1EA  fond d'application
  --craie             #FFFFFF  cartes
  --filet             #E3DFD3  séparateurs 1px
Le jaune haute-visibilité ne sert jamais de décor : il n'apparaît que sur ce qui
engage la sécurité ou l'argent (QR/PIN, check-in validé, bordereau de
reversement, bandeau de zone admin). Interdit : le dégradé vert→bleu actuel,
l'orange de l'écran admin, les palettes shadcn par défaut.

TYPOGRAPHIE (3 rôles) :
  Display  Archivo Expanded 700/800, casse phrase, letter-spacing -0.02em
  UI/corps Instrument Sans 400/500/600
  Données  JetBrains Mono 500 → codes PIN, références de lot, montants, n° de
           réservation, numéro de série vélo. Tout ce qui se lit chiffre par
           chiffre est en mono, comme un numéro gravé sur un cadre.

SIGNATURE — « la bande réfléchissante » : une bande hachurée à 45°, pas de 6px,
en haute-visibilité sur nuit-atelier. C'est le seul élément décoratif autorisé,
et il n'est jamais décoratif : il marque exclusivement les moments de sécurité
(carte QR/PIN, confirmation de check-in, en-tête des écrans admin, bordereau
PDF). Un seul par écran, jamais deux.

MISE EN PAGE : grille 12 colonnes, largeur max 1200px, gouttière 24px. Rayons :
10px cartes, 6px champs, pastilles de statut seules en rounded-full. Ombres
quasi nulles — la hiérarchie passe par les filets 1px et les aplats. Densité
élevée sur les écrans owner/admin (outils de travail), aérée sur le public.

MOUVEMENT : une seule orchestration par écran. Accueil = révélation au scroll en
cascade 60ms. Cartes conciergerie = élévation 2px au survol + allumage de la
bande réfléchissante sur le bord gauche. Check-in validé = flash
haute-visibilité 300ms. `prefers-reduced-motion` respecté partout.

ILLUSTRATION : conserver la famille de l'illustration de la page d'accueil
actuelle — vecteur plat, crépuscule urbain, cyclistes divers en action, aucun
dégradé sur les personnages, aucune ombre portée réaliste, façades ocre et
feuillages profonds. Nouvelles illustrations à produire dans cette même famille :
local de conciergerie avec racks et rideau métallique, cadenas en U associé à un
QR, cycliste présentant son téléphone au comptoir, vélo cargo et VAE.

ÉCRITURE : verbes actifs, casse phrase, vocabulaire de l'utilisateur et jamais du
système (« places libres », pas « available_capacity »). Une action garde le même
mot du bouton jusqu'au toast : « Réserver » → « Réservation créée ». Les erreurs
disent ce qui s'est passé et quoi faire, elles ne s'excusent pas. Un écran vide
est une invitation à agir, pas un message d'absence.
```

---

## 2. Prompts Claude Design

### P0 — Fondations & bibliothèque de composants

```
[coller le Socle DA]

Produis la page « Fondations » du design system BikeConciergerie, en une seule
maquette scrollable, prête à servir de référence à tous les écrans suivants.

1. Nuancier : chaque couleur avec son nom, son hex, son rôle écrit, et un
   exemple d'usage réel du produit (pas de carré vide).
2. Échelle typographique complète : display 48/36/28, titres 22/18, corps 16/14,
   légende 12, mono 16/14. Montre chaque niveau avec une vraie phrase du produit.
3. La bande réfléchissante : sa construction, ses 3 usages autorisés, un
   contre-exemple explicitement barré.
4. Composants, chacun dans TOUS ses états (repos, survol, focus clavier visible,
   actif, désactivé, chargement) :
   - boutons primaire / secondaire / discret / danger
   - champ texte, champ mot de passe avec œil, sélecteur de dates de créneau,
     case à cocher de consentement, sélecteur de rôle en segments
   - carte « conciergerie » : photo, nom, ville, note + nombre d'avis, tarif
     horaire, places libres sur le créneau, équipements en pictos
   - pastilles de statut, avec un code couleur unique et documenté :
     réservation pending / confirmed / in_progress / completed / cancelled ;
     conciergerie pending / approved / rejected ;
     paiement pending / paid / refunded ;
     lot de reversement pending / processing / paid / failed / cancelled ;
     litige open / resolved / rejected
   - carte de code : QR + PIN en mono, avec bande réfléchissante
   - tableau dense (en-têtes collants, tri, ligne sélectionnée, pagination)
   - bandeau de rappel « email non confirmé » (non bloquant, avec action)
   - états vide / chargement / erreur, en version publique et version outil
5. Pictogrammes d'équipements dessinés dans la même famille : couvert, vidéo-
   surveillance, gardien, borne de recharge VAE, accès 24/7, atelier, casiers.
6. Identité de l'application installée (PWA). Le produit est installable :
   `vite.config.ts` déclare un manifeste et un service worker Workbox. Il faut
   donc redessiner **le jeu d'icônes complet**, présent dans `public/` :
   `pwa-192x192.png`, `pwa-512x512.png`, `maskable-icon-512x512.png` (zone de
   sécurité de la découpe circulaire respectée), `apple-touch-icon-180x180.png`,
   `favicon.svg` + `favicon.ico`, et les deux icônes de raccourci du manifeste
   `shortcut-reservations-96.png` et `shortcut-search-96.png`. Ajoute l'écran de
   démarrage : le manifeste porte `theme_color` et `background_color`, aujourd'hui
   `#16a34a` (le vert de l'ancienne charte) et `#ffffff` — ils devront suivre la
   nouvelle DA, sinon l'application installée gardera l'ancienne marque dans la
   barre système et au lancement.

Contrainte : chaque décision doit être justifiable par le sujet. Si un élément
pourrait apparaître tel quel dans n'importe quel SaaS, redessine-le.
```

### P1 — Public : accueil, fiche conciergerie, pages légales

```
[coller le Socle DA]

Écrans à maquetter (desktop 1440 + mobile 390) :

A. ACCUEIL « / » — refonte complète.
   Le héro actuel (illustration urbaine + deux boutons) est conservé comme
   matériau mais sa thèse change : la chose la plus caractéristique du produit
   n'est pas un slogan, c'est « combien de places libres, sur mon créneau, près
   de moi, maintenant ». Le héro doit donc porter la barre de recherche de
   créneau, posée sur l'illustration : lieu (avec « Autour de moi »), début, fin,
   et un compteur de places libres qui se met à jour en direct (la dispo est
   poussée en SSE — montre l'état « mis à jour à l'instant »).
   Sous le héro, dans cet ordre : résultats carte + liste côte à côte (carte
   Mapbox à gauche 40%, liste à droite, survol synchronisé) ; filtres en barre
   collante (prix horaire max, capacité min, équipements, tri prix/distance,
   bascule « Uniquement disponibles ») ; section « Comment ça marche » en 3 temps
   réels — réserver, payer, déposer avec son QR — illustrée ; section confiance
   (validation des conciergeries par la plateforme, paiement sécurisé, avis
   vérifiés) ; pied de page avec CGU et confidentialité.

B. FICHE CONCIERGERIE — galerie photo (jusqu'à 8, la première en vignette),
   adresse + mini-carte, tarifs par palier (horaire < 24h, journalier < 7j,
   hebdo < 30j, mensuel ≥ 30j — les paliers optionnels absents ne s'affichent
   pas), politique d'annulation en clair (« gratuit jusqu'à X h avant, puis Y% de
   frais »), équipements, note moyenne et avis, capacité et places libres sur le
   créneau sélectionné, encart de réservation collant avec prix calculé côté
   serveur et bouton « Réserver ».

C. CGU et POLITIQUE DE CONFIDENTIALITÉ — pages de lecture longue, consultables
   sans compte : sommaire ancré, numérotation d'articles, version et date
   d'entrée en vigueur affichées en évidence (elles servent de preuve RGPD).

Livre aussi l'état vide de la recherche (aucun résultat sur le créneau) et
l'état « aucune place libre » d'une conciergerie complète.
```

### P2 — Authentification & sécurité du compte

```
[coller le Socle DA]

Refonds les écrans d'authentification. Les captures actuelles montrent une carte
shadcn générique posée sur un dégradé vert→bleu, et un écran admin en orange :
tout cela disparaît.

A. « /auth » — connexion et inscription en deux onglets. Composition en deux
   volets : à gauche, un volet nuit-atelier portant l'illustration (local de
   conciergerie, rideau ouvert, racks) et une preuve chiffrée simple ; à droite,
   le formulaire sur trottoir/craie.
   Inscription : sélecteur de rôle Cycliste / Propriétaire en segments, avec une
   ligne expliquant ce que chaque rôle permet ; nom, email, mot de passe avec
   jauge de conformité à la politique (≥ 8 caractères, minuscule, majuscule,
   chiffre — la règle s'affiche et se coche en direct, elle ne reste pas en
   texte gris) ; confirmation ; case de consentement CGU + confidentialité NON
   pré-cochée, avec liens sortants et mention de la version acceptée.
   Connexion : email, mot de passe, « Mot de passe oublié ? », lien discret
   « Accès administrateur ».

B. « /auth/admin » — même ossature, mais la zone est visiblement sensible :
   en-tête nuit-atelier + bande réfléchissante, champ « Code administrateur » en
   mono placé en premier, et un message qui explique la restriction sans
   dramatiser. Aucun orange.

C. États de sécurité à maquetter : identifiants invalides ; compte
   temporairement verrouillé après plusieurs échecs (affiche le temps restant) ;
   compte suspendu ; email non confirmé (bannière non bloquante avec « Renvoyer
   le lien »).

D. Mot de passe oublié : demande d'email → email envoyé (lien valable 1 h) →
   définition d'un nouveau mot de passe → confirmation avec mention que toutes
   les sessions ont été révoquées.

E. 2FA : activation (QR d'appairage + saisie du code de vérification + liste des
   codes de secours à usage unique, téléchargeables), et saisie du code à la
   connexion avec repli « utiliser un code de secours ».
```

### P3 — Parcours cycliste : réserver, payer, déposer

```
[coller le Socle DA]

A. TUNNEL DE RÉSERVATION — dates début/fin, récapitulatif de prix calculé côté
   serveur avec le palier appliqué rendu explicite (« 3 j × tarif journalier »),
   rappel de la politique d'annulation, blocage propre si toutes les places
   ouvertes sont prises sur le créneau (message qui propose un créneau voisin ou
   une conciergerie proche, jamais une erreur nue).
B. PAIEMENT — écran de paiement Stripe (le SDK est réellement branché, cf.
   `StripePaymentDialog` ; le mode simulé n'est qu'un repli de développement sans
   clé — ne maquette pas un écran « paiement fictif »), puis confirmation qui
   enchaîne directement sur le code de dépôt.
C. « /reservation/:id/qr » — l'écran signature du produit. Carte de code plein
   écran sur mobile : QR grand, PIN en mono espacé chiffre par chiffre, bande
   réfléchissante, nom et adresse de la conciergerie, créneau, bouton d'itinéraire,
   et rappel « à présenter au comptoir ». Prévoir la version luminosité forcée /
   plein écran.
D. « /reservations » — liste segmentée à venir / en cours / passées / annulées.
   Chaque ligne porte son statut, son créneau, son montant, et l'action juste :
   payer (pending), voir le code (confirmed), annuler avec estimation du
   remboursement selon la politique, laisser un avis (completed), suivre un
   litige. Version tableau desktop / cartes mobile.
E. ANNULATION — feuille de confirmation qui montre le calcul : montant payé,
   frais appliqués selon le délai, montant remboursé. Deux variantes : dans le
   délai gratuit, hors délai.
F. « /reservation/:id/review » — note 1 à 5 et commentaire, une seule fois, après
   check-out uniquement ; rappel du séjour noté.
```

### P4 — Compte cycliste : paiements, reçus, profil, litiges

```
[coller le Socle DA]

A. « /payments » — historique des paiements : date, conciergerie, montant,
   statut (pending/paid/refunded), lien reçu. Filtres par période et par statut,
   total sur la période.
B. « /receipt/:id » — reçu lisible et imprimable : émetteur, cycliste, séjour,
   détail du calcul (palier, durée, surcoût de dépassement le cas échéant),
   montant payé, remboursements éventuels, référence en mono. Pensé pour un
   export PDF fidèle.
C. « /profile » — colonne de navigation interne et sections :
   identité ; statut de confirmation d'email avec renvoi ; changement de mot de
   passe (avertit que les autres appareils seront déconnectés) ; 2FA ; sessions ;
   préférences de notification, **email et push séparément** (voir plus bas) ;
   zone RGPD : export des
   données en JSON, puis suppression du compte en dialogue à friction assumée
   (mot de passe requis, refus explicite tant qu'une réservation est en cours,
   explication de ce qui est effacé et de ce qui est conservé anonymisé).
D. NOTIFICATIONS — carte dédiée dans « /profile »
   (`PushNotificationsCard.tsx`), à maquetter, pas à inventer. Deux niveaux
   imbriqués :
   1. un interrupteur « Notifications sur cet appareil », qui active le Web Push
      **pour ce navigateur-là** — le dire, c'est la source de confusion
      principale : désactiver ici ne désabonne pas les autres appareils ;
   2. une fois activé seulement, les bascules par type : rappels de réservation,
      confirmations de paiement, et — pour les propriétaires uniquement —
      nouvelles réservations. Elles sont indépendantes des préférences d'email.
   Le hook expose six états qui doivent chacun avoir leur formulation, sans
   jamais laisser un interrupteur mort sans explication : `loading`,
   `unsupported` (navigateur sans Web Push), `unavailable` (push non configuré
   côté serveur), `blocked` (permission refusée dans le navigateur — l'action
   n'est plus dans l'application, dire où la rétablir), `off`, `on`.
   Rappel à faire figurer : les emails de sécurité partent quoi qu'il arrive.
E. LITIGES côté cycliste — ouverture d'un litige sur une réservation payée
   (motif + description, un seul litige ouvert par réservation), puis fil de
   suivi horodaté avec l'issue : Résolu (montant remboursé) ou Rejeté (décision).
```

### P5 — Espace propriétaire

```
[coller le Socle DA]

Écrans denses, pensés pour un usage debout au comptoir autant qu'assis au
bureau. Cible mobile prioritaire pour le check-in.

A. « /owner » — tableau de bord : réservations du jour, arrivées et départs
   attendus, taux d'occupation, revenus du mois nets de commission, montants en
   attente de reversement, alertes (conciergerie en attente de validation,
   compte de versement non configuré).
B. « /owner/agenda » — vue calendrier des réservations et des blocages de
   créneaux (maintenance, fermeture), création d'un blocage daté, et
   abonnement iCal. Les blocages doivent se distinguer visuellement des
   réservations sans devenir des erreurs.
C. « /owner/concierges » — liste avec statut d'approbation et motif de rejet
   affiché quand il existe.
D. « /owner/concierge/new » et « /:id » — formulaire long, découpé en étapes
   lisibles : identité et adresse (avec placement du point GPS sur la carte),
   tarifs par palier (hebdo et mensuel optionnels, et le dire), politique
   d'annulation (délai gratuit en heures + taux de frais, avec un exemple chiffré
   qui se recalcule), capacité, équipements, photos (jusqu'à 8, glisser-déposer,
   réordonnancement, la première sert de vignette). Prévoir l'état « soumise à
   validation » et la modification d'une conciergerie déjà approuvée.
E. « /owner/validation » — l'écran de comptoir. Deux entrées : scan du QR
   (viseur plein écran) ou saisie du PIN en mono, gros chiffres, utilisable d'une
   main. Résultat : fiche du cycliste et du séjour, bouton check-in, puis
   check-out avec calcul automatique du surcoût de dépassement rendu explicite
   (« fin prévue 18:00, départ 20:15 → 3 h entamées au tarif horaire »).
   Confirmation avec flash haute-visibilité. États d'erreur : code inconnu,
   réservation non payée, déjà utilisée, hors créneau.
F. « /owner/commissions » — revenus : montant brut, commission plateforme, net
   propriétaire, en attente / versé, historique des lots de reversement avec
   statut et bordereau PDF téléchargeable, et configuration du compte de
   versement Stripe Connect avec état de préparation (le versement échoue tant
   que le compte n'est pas prêt — le message doit le dire avant, pas après).
G. « /owner/stats » — statistiques. Écran existant (`src/pages/OwnerStats.tsx`),
   à maquetter, pas à inventer. Sélecteur de période en tête (3, 6 ou 12 derniers
   mois) qui recalcule tout l'écran, puis six indicateurs — revenu net, volume
   (GMV), versé, reste à verser, nombre de conciergeries, réservations à venir —,
   une courbe de revenu net par mois (commission déduite), une courbe de
   réservations par mois, une répartition des réservations par statut, la liste
   des cinq prochaines arrivées, et le revenu par conciergerie sur la période.
   Contrainte de lecture : le revenu affiché est le **net propriétaire**, jamais
   le brut — la commission plateforme est déjà déduite et l'écran doit le dire,
   sans quoi le chiffre sera lu de travers. Les séries viennent du serveur : ne
   recalcule rien côté client.
H. Gestion de la capacité disponible, avec journal des modifications.
```

### P6 — Back-office admin

```
[coller le Socle DA]

Zone visiblement distincte : en-tête nuit-atelier permanent portant la bande
réfléchissante et le rôle de l'opérateur connecté. Densité maximale, mono partout
sur les montants et références.

A. « /admin » — indicateurs : utilisateurs, conciergeries, réservations, volume
   payé, commissions, plus les files d'attente actionnables (conciergeries à
   valider, litiges ouverts, lots en échec).
B. « /admin/concierges » — file de validation : fiche complète à gauche, décision
   à droite (approuver / rejeter avec motif obligatoire). Historique des
   décisions.
C. « /admin/users » — table des utilisateurs : rôle modifiable, suspension et
   réactivation avec effet immédiat sur les sessions, mention que les données
   sont conservées, garde-fou visuel empêchant l'auto-suspension.
D. « /admin/commissions » — barème : taux (%) + frais fixe, chaque modification
   crée une version. Afficher l'historique des versions comme une table
   chronologique, avec le barème actif clairement isolé, et un simulateur
   « sur une réservation de X €, la plateforme perçoit Y ».
E. « /admin/payouts » — génération des lots (regroupement par propriétaire,
   répétable), cycle de vie pending → processing → paid, ou failed avec motif et
   relance, ou cancelled qui libère les commissions. Détail d'un lot : référence,
   montant, nombre de commissions, bordereau PDF. Exports CSV.
F. « /admin/reports » — indicateurs clés et graphiques : volume et commission par
   mois, reversements, répartition des réservations par statut, top conciergeries
   par revenu, sélecteur de période 3 / 6 / 12 mois. Graphes en ocre-facade et
   vert-conciergerie, jamais en arc-en-ciel.
G. « /admin/ledger » — grand-livre : journal des écritures (paiement, versement,
   remboursement, annulation) filtrable et exportable, soldes par compte, et
   indicateur de réconciliation qui annonce clairement « comptes équilibrés » ou
   l'écart constaté.
H. LITIGES admin — arbitrage : remboursement total ou partiel, ou rejet, avec
   l'explication de l'imputation (la part propriétaire d'abord, puis la
   commission plateforme).
I. JOURNAL D'AUDIT — flux horodaté acteur / action / cible / détails, filtrable
   par type d'action et par acteur, côté admin et côté owner.
```

### P7 — Transverses, mobile et emails

```
[coller le Socle DA]

A. Navigation : en-tête public, en-tête connecté par rôle, menu mobile,
   bannière email non confirmé, fil d'Ariane sur les écrans profonds.
B. Système d'états : squelettes de chargement par type d'écran, états vides
   rédigés (aucune réservation, aucune conciergerie, aucun litige, aucun
   résultat), erreurs réseau, hors ligne, page 404 et 403 dans le ton du produit.
C. Déclinaison mobile 390px de tous les écrans critiques : recherche, fiche,
   tunnel, QR/PIN, check-in comptoir, réservations.
D. Emails transactionnels maquettés dans la même DA (largeur 600px, images
   dégradables) : confirmation d'inscription, réinitialisation de mot de passe,
   reçu de paiement, rappel avant début de réservation, alerte nouvelle
   réservation pour le propriétaire, décision de litige.
E. INSTALLATION DE L'APPLICATION (PWA) — l'invite existe
   (`InstallAppPrompt.tsx`), à maquetter. Bandeau discret ancré en bas d'écran,
   au-dessus du contenu, avec l'icône, le nom, une phrase de bénéfice, un bouton
   « Installer l'app » et une croix de rejet. Deux chemins, parce que le
   navigateur ne laisse pas le choix :
   - Chromium (Android, bureau) : le bouton déclenche l'invite native du système
     — ne maquette pas de fausse boîte de dialogue d'installation ;
   - iOS Safari, qui n'a pas cette invite : le bouton ouvre une boîte
     d'instructions manuelles « Partager → Sur l'écran d'accueil », à illustrer
     avec les vraies icônes de la barre Safari.
   Le bandeau ne s'affiche jamais si l'application est déjà installée (mode
   standalone), s'il n'existe aucun chemin d'installation, ou si l'utilisateur
   l'a rejeté une fois — le rejet est mémorisé. Prévoir aussi l'application en
   mode standalone : plus de barre d'adresse, donc la navigation de retour doit
   exister dans l'interface elle-même.
F. Vérification finale d'accessibilité : contraste AA sur tous les couples de
   couleurs utilisés, focus clavier visible partout, cibles tactiles ≥ 44px,
   information jamais portée par la seule couleur (les statuts portent aussi un
   libellé).
```

---

## 3. Prompts Claude Code

### C0 — Ancrage : vérifier avant de toucher

```
Dépôt : bike-safe-spot (BikeConciergerie). Tu ne modifies AUCUN fichier de code
dans cette session.

CE QUI EST DÉJÀ FAIT : `docs/REDESIGN_MAP.md` existe sur `main` et répond à
l'essentiel de ce prompt — stack réelle, les 33 écrans avec leurs données, ce
qui est couvert par des tests, les corrections à apporter à ce pack, et un plan
de migration en 8 lots. Lis-le d'abord. Ta tâche n'est pas de le réécrire mais
de le VÉRIFIER contre le code, et de le compléter sur les trois points qu'il ne
traite pas : composants réutilisés, emplacement des couleurs et des polices,
logique métier mêlée au rendu.

STACK RÉELLE, à ne pas redécouvrir (confirmée dans `CLAUDE.md`) :
- Front : React 18 + Vite 7 + TypeScript + Tailwind 3.4 + shadcn/ui
  (49 primitives dans `src/components/ui/`) + React Router 7.
- Données : PAS de Supabase. API Express + Prisma + PostgreSQL sous `server/`,
  auth JWT maison, contrat d'API en `snake_case` (`server/src/serializers.ts`).
  Un seul point d'entrée réseau côté front : `src/lib/api.ts`. N'ajoute jamais
  `@supabase/supabase-js` ni d'appel `supabase.*` : `supabase/migrations/` n'est
  plus qu'un historique, la source de vérité du schéma est
  `server/prisma/schema.prisma`.
- État : pas de store global. `@tanstack/react-query` ne couvre qu'UNE requête
  (`useConcierges`) ; tous les autres hooks de `src/hooks/` sont en
  `useState` + `useEffect`. Le temps réel passe par un bus SSE
  (`server/src/events.ts`), plus par Supabase Realtime.
- Autorisation : middlewares `authenticate` + `requireRole` côté serveur. Il n'y
  a plus de RLS.

CE QUE TU PRODUIS — un complément à `REDESIGN_MAP.md`, en trois sections :

1. Inventaire des composants réutilisés sur plus de deux écrans, avec pour
   chacun les écrans qui le consomment. C'est la liste d'entrée du lot C2 :
   tout ce qui y figure doit devenir une primitive ou disparaître.

2. Où vivent aujourd'hui les couleurs et les polices. Trois emplacements, à
   documenter séparément car ils se corrigent différemment :
   - `src/index.css` : variables CSS (`--bike-green`, `--bike-blue`, tokens
     shadcn `--background`/`--primary`/…, plus `--gradient-primary`,
     `--gradient-hero`, `--shadow-primary`) ;
   - `tailwind.config.ts` : les tokens `bike.*` qui exposent ces variables en
     classes utilitaires ; aucune `fontFamily` n'y est déclarée, l'application
     tourne sur la pile sans-serif par défaut ;
   - le JSX : 146 occurrences de `bike-green` / `bike-blue` / `bike-orange`
     réparties sur 35 fichiers, et `bg-gradient-*` en dur dans 15 fichiers.
     Donne le décompte par fichier : c'est lui qui dimensionne chaque lot.

3. Les endroits où la logique métier est mélangée au rendu — calcul ou
   reformatage de prix, dérivation de statut, contrôle de permission dans le
   JSX. Signale en particulier tout composant qui recalcule côté client un
   montant que le serveur a déjà calculé : ce sont les zones à risque du
   redesign. Note à l'inverse ce qui est déjà extrait et doit être réutilisé
   plutôt que réécrit : `src/lib/reservationStatus.ts`,
   `src/lib/commissionStatus.ts`, `src/lib/conciergeStatus.ts`,
   `src/lib/money.ts` (`formatMoney`), `src/lib/roles.ts`,
   `src/lib/discovery.ts`, `src/lib/geo.ts`.

CE QUE TU NE FAIS PAS :
- Ne construis pas la table route → fichier à partir du §7 de
  `DOCUMENTATION_FONCTIONNELLE.md` : ce §7 est incomplet (il omet
  `/owner/stats`). La liste faisant foi est `src/App.tsx`, et elle est déjà
  retranscrite au §2 de `REDESIGN_MAP.md`.
- Ne te fie pas au §8 « Périmètre & limites » de la même doc : il est périmé sur
  six points (Stripe réel, uploads photo, reçus PDF et bordereaux, emails, tri
  par distance, litiges complets). Détail au §1.2 de `REDESIGN_MAP.md`.
- Ne reproduis pas le plan de migration : il est au §5 de `REDESIGN_MAP.md`, en
  8 lots (C1 socle, C2 primitives, puis C3→C8 pour les six lots de design), pas
  en 6. Si ta lecture du code contredit l'ordre proposé, dis-le et justifie.

Termine par la liste des points de `REDESIGN_MAP.md` que ta relecture infirme,
avec le fichier et la ligne qui le prouvent. Un désaccord non sourcé ne compte
pas.
```

### C1 — Socle de thème

```
[coller le Socle DA]

Objectif : installer les fondations visuelles sans changer un seul comportement.

1. Polices Archivo Expanded, Instrument Sans, JetBrains Mono : auto-hébergées
   (woff2, subset latin), `font-display: swap`, préchargement des graisses
   réellement utilisées, puis déclarées en `fontFamily` dans `tailwind.config.ts`
   (aucune n'y est déclarée aujourd'hui : l'application tourne sur la pile
   sans-serif par défaut).
   L'auto-hébergement n'est pas une préférence, c'est une contrainte : la CSP de
   `index.html` fixe `font-src 'self' data:` et `style-src 'self'
   'unsafe-inline'`. Un `<link>` vers Google Fonts serait bloqué au chargement.
   Ne desserre pas la CSP pour contourner ça.

2. Déclare les couleurs du Socle DA en variables CSS dans `src/index.css`, aux
   côtés des tokens shadcn existants (`--background`, `--foreground`,
   `--primary`, `--destructive`, `--muted`, `--border`, `--ring`), puis rebranche
   ces tokens sur les nouvelles valeurs pour que les 49 primitives de
   `src/components/ui/` héritent du thème sans réécriture. Le bloc `.dark` du
   même fichier doit suivre. N'invente pas un second système parallèle.

3. Échelle typographique, rayons, épaisseur des filets et échelle d'espacement
   dans `tailwind.config.ts`.

4. Élimination de l'ancienne charte. Elle vit à quatre endroits, et ne traiter
   que le premier laisserait l'application inchangée à l'écran :
   - Variables : `--bike-green`, `--bike-green-light`, `--bike-blue`,
     `--bike-blue-dark` dans `src/index.css`, et les tokens `bike.*` de
     `tailwind.config.ts` qui les exposent. `--gradient-primary`,
     `--gradient-hero` et `--shadow-primary` y sont déclarées mais plus
     référencées nulle part : supprime-les au lieu de les rethémer.
   - Le dégradé vert→bleu en dur dans le JSX des CINQ écrans d'authentification
     — `Auth.tsx`, `AuthAdmin.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`,
     `VerifyEmail.tsx` — sous la forme
     `bg-gradient-to-br from-bike-green via-background to-bike-blue`. `bg-gradient`
     apparaît par ailleurs dans 15 fichiers au total : traite ici les cinq écrans
     d'auth, et laisse les autres à leur lot de migration plutôt que de réécrire
     des écrans hors socle.
   - L'orange admin : `bike-orange` apparaît 8 fois dans
     `src/pages/AuthAdmin.tsx` (dont `from-bike-orange to-destructive` sur le
     logo). Il doit disparaître entièrement de cet écran, remplacé par
     nuit-atelier + bande réfléchissante.
   - Le **manifeste PWA**, que l'on oublie parce qu'il n'est pas dans le CSS :
     `vite.config.ts` fixe `theme_color: "#16a34a"` — le vert de l'ancienne
     charte — et `background_color: "#ffffff"`. Ils colorent la barre système et
     l'écran de lancement de l'application installée. Mets-les à la nouvelle DA
     dans le même lot que les tokens, sinon le thème sera juste dans l'onglet et
     faux sur l'écran d'accueil. C'est le seul fichier de configuration que ce
     lot a le droit de toucher, et uniquement pour ces deux valeurs.
   Remplacer un token par un autre suffit tant que le nom de classe reste
   valide : ne renomme pas `bike-green` en cours de route sans reprendre les 146
   occurrences, sous peine de casser silencieusement des écrans hors lot.

5. Ajoute l'utilitaire de bande réfléchissante (une classe, un composant, pas
   dix variantes) et respecte `prefers-reduced-motion` globalement.

Contraintes : aucune modification de route, de hook, de requête ou de logique.
Ne desserre pas la CSP de `index.html`.
À la fin, tout doit passer : `npm run lint`, `npm run typecheck`, `npm test`
(suite de tests unitaires front, dont 24 tests sur les écrans d'auth qui
assertent sur des libellés et des rôles ARIA — s'ils cassent, c'est que tu as
touché au contenu et pas seulement à la présentation), `npm run build`, et
`npm run test:e2e` si l'API et le preview sont lancés. L'application doit rester
fonctionnellement identique. Liste les fichiers touchés et pourquoi.
```

### C2 — Primitives partagées

```
[coller le Socle DA]

Crée les composants partagés issus de la maquette « Fondations », typés, testés
sur leurs états, et documentés par un exemple d'usage :

- `<StatusPill>` : une seule source de vérité pour TOUS les statuts du produit
  (réservation, conciergerie, paiement, commission, lot, litige). Le mapping
  statut → libellé français → couleur → icône vit dans un seul fichier.
- `<CodeBlock mono>` : PIN, référence de lot, numéro de réservation.
- `<CheckCode>` : carte QR + PIN avec bande réfléchissante.
- `<ConciergeCard>` : vignette, note, tarif, places libres, équipements.
- `<AmenityIcon>` : jeu de pictogrammes d'équipements.
- `<EmptyState>` / `<ErrorState>` / squelettes de chargement.
- `<DataTable>` : en-têtes collants, tri, sélection, pagination, version cartes
  en dessous de 768px.
- `<SlotPicker>` : créneau début/fin avec affichage des places libres, branché
  sur le flux temps réel existant — tu réutilises le hook existant, tu n'en
  écris pas un nouveau.

Règle : ces composants sont purement présentationnels. Ils reçoivent des props,
ils ne vont pas chercher de données eux-mêmes.
```

### C3 → C8 — Migration écran par écran

Un prompt par lot. Remplacer le bloc `LOT` par le lot traité.

```
[coller le Socle DA]

LOT : <P1 Public | P2 Auth | P3 Réservation cycliste | P4 Compte cycliste |
       P5 Espace propriétaire | P6 Back-office admin>
Maquettes de référence : <lien ou export Claude Design>
Fichiers concernés : voir REDESIGN_MAP.md, section du lot.

Méthode, dans cet ordre, écran par écran :
1. Relis le composant existant et énonce en trois lignes ce qu'il fait,
   d'où viennent ses données et quels états il gère. Ne commence pas avant.
2. Réécris UNIQUEMENT le rendu, à partir des primitives de C2 et des tokens
   de C1. Conserve à l'identique : les noms de routes, les props, les appels de
   données, les hooks, les schémas de validation, les messages d'erreur
   serveur, les permissions et le calcul de prix côté serveur.
3. Si la maquette impose une donnée qui n'existe pas encore côté client,
   NE l'invente pas : signale-le dans ta réponse et rends l'état dégradé.
4. Couvre tous les états de l'écran : chargement, vide, erreur, sans
   permission, et les états métier propres à l'écran.
5. Accessibilité : hiérarchie de titres correcte, labels liés aux champs, focus
   visible, contraste AA, information jamais portée par la seule couleur.
6. Responsive 390 / 768 / 1440.

À la fin du lot : `npm run build`, puis liste des écrans migrés, des écarts
assumés avec la maquette et de tout ce que tu as dû laisser en l'état.

INTERDIT dans ce lot : toucher au schéma de base, aux politiques d'accès, aux
règles de tarification, de commission, d'annulation ou de surcoût ; renommer une
route ; « améliorer » une fonctionnalité au passage ; migrer un écran d'un autre
lot.
```

### C9 — Recette

```
Recette du redesign, sans modification fonctionnelle.

1. Parcours de bout en bout à vérifier écran par écran :
   inscription cycliste avec consentement → recherche sur créneau → réservation →
   paiement → QR/PIN → check-in par PIN côté owner → check-out avec dépassement →
   avis → reçu ; création de conciergerie owner → validation admin → réservation
   → commission → génération de lot → bordereau ; ouverture de litige →
   arbitrage admin → remboursement partiel.
2. Vérifie que chaque statut du §6 de la documentation s'affiche avec le bon
   libellé et la bonne couleur, via `<StatusPill>` uniquement.
3. Audit d'accessibilité : contraste AA, navigation clavier complète, focus
   visible, labels, cibles ≥ 44px, `prefers-reduced-motion`.
4. Responsive 390 / 768 / 1440 sur toutes les routes.
5. Recherche des reliquats : classes de couleur en dur, anciens dégradés,
   orange admin, polices par défaut, composants shadcn non thémés.
6. Poids des polices et des images, chargement différé des illustrations.

Rends un rapport avec ce qui passe, ce qui casse, et les correctifs proposés
classés par gravité. Ne corrige rien sans validation.
```

---

## 4. Garde-fous à ne jamais retirer des prompts Claude Code

1. **Le rendu change, la logique ne change pas.** Prix, commission, annulation, surcoût, capacité : calculés côté serveur, jamais reproduits côté client pour « faire joli ».
2. **Un lot par session**, avec `npm run build` en fin de lot.
3. **Aucune fonctionnalité inventée** — mais ne dégrade pas ce qui existe. Ne te
   sers pas du §8 « Périmètre & limites » de la documentation fonctionnelle pour
   décider de ce qui est implémenté : il est périmé sur six points, et les six
   parcours qu'il annonce « à venir » sont complets dans le code (corrigé le
   25/08/2026 — preuves fichier par fichier au §1.2 de `REDESIGN_MAP.md`) :

   | Le §8 annonce | Réalité |
   |---|---|
   | Paiement simulé | Stripe réel (`server/src/stripe.ts`, `src/components/StripePaymentDialog.tsx`) ; le mode simulé n'est que le repli quand aucune clé n'est configurée |
   | Recherche géographique à implémenter | Faite (`useGeocode`, `src/lib/geo.ts`, tri `distance` dans `src/lib/discovery.ts`) |
   | Uploads de photos à venir | Faits (`server/src/routes/uploads.ts` + `storage.ts`, driver local ou S3/MinIO) |
   | Reçus PDF à venir | Faits (`server/src/pdf.ts` : reçu de paiement **et** bordereau de reversement) |
   | Emails à venir | Faits (`server/src/email.ts`, plus rappels de réservation et notifications Web Push) |
   | Litiges non finalisés | Cycle complet (`server/src/routes/disputes.ts` : ouverture, liste, détail, arbitrage avec remboursement total ou partiel) |

   Ces six écrans se maquettent et s'implémentent **en parcours complets**, pas en
   état dégradé. La règle qui subsiste est l'autre moitié du garde-fou : si une
   maquette réclame une donnée ou une action qui n'existe vraiment pas côté code,
   ne l'invente pas — signale-le et rends l'état dégradé (voir C3 §3).
4. **Une seule source de vérité par concept** : un fichier de statuts, un fichier de tokens, un composant de code mono.
5. **Le jaune haute-visibilité reste rare.** S'il apparaît sur plus d'un élément par écran, il ne signale plus rien.

## 5. Checklist de recette rapide

- [ ] Plus aucun dégradé vert→bleu ni orange admin
- [ ] Les trois polices chargent en woff2 sous-ensemblées
- [ ] Chaque statut du §6 a un libellé, une couleur et une icône uniques
- [ ] PIN, références et montants sont en mono partout
- [ ] La bande réfléchissante n'apparaît que sur QR/PIN, check-in validé, en-tête admin, bordereau
- [ ] La dispo temps réel s'affiche et se met à jour sans rechargement
- [ ] La case de consentement CGU n'est jamais pré-cochée
- [ ] Verrouillage, suspension et email non confirmé ont chacun leur écran
- [ ] Le check-in est utilisable d'une main sur mobile
- [ ] Les icônes PWA sont redessinées et `theme_color` suit la nouvelle DA
- [ ] L'invite d'installation a ses deux chemins (natif Chromium, manuel iOS)
- [ ] La carte de notifications distingue l'appareil et les types, et couvre ses
      six états (dont navigateur non compatible et permission refusée)
- [ ] Contraste AA et focus clavier visible sur tous les écrans

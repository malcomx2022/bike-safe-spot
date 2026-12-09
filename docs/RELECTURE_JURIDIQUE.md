# Dossier de relecture juridique — CGU & politique de confidentialité

Dernière mise à jour : 2026-12-09 (décisions D1 à D8, lots AK, AL et AM ; textes réécrits au lot AN)

Ce document prépare l'intervention d'un conseil juridique sur les deux textes
publiés par l'application :

- `src/pages/Terms.tsx` → route publique `/cgu`
- `src/pages/Privacy.tsx` → route publique `/confidentialite`

**Ces textes ne sont pas validés.** Ils ont été rédigés comme socle technique, à
partir du comportement réel du logiciel. Ils décrivent correctement *ce que fait
la plateforme* ; ils n'engagent aucune garantie sur *ce que la loi exige*. Le
présent document sert à ce que le juriste arrive avec les questions déjà posées
et les faits techniques déjà établis.

---

## 1. Mentions à compléter (information à fournir par l'éditeur)

Aucune ne demande d'arbitrage : ce sont des données factuelles manquantes.

| Fichier | Mention | Où |
|---------|---------|-----|
| Terms | `[raison sociale]`, `[forme juridique]`, `[montant]` (capital), `[SIRET/RCS]`, `[adresse]`, `[numéro]` (TVA) | § 2 Éditeur et hébergeur |
| Terms | `[nom]` — directeur de la publication | § 2 |
| Terms | `[email de contact]` | § 2, § 11 (réclamations des hôtes), § 16 |
| Terms | `[adresse électronique]`, `[adresse postale]` — où envoyer une rétractation | § 8, et `WITHDRAWAL_FORM_LINES` (`src/lib/legalTexts.ts`) |
| Privacy | `[Raison sociale]`, `[adresse]` | § 1 Responsable du traitement |
| Privacy | `[email de contact / DPO]`, `[email de contact]` | § 1, § 6 |

**Lot AN** : l'hébergeur est nommé (IONOS SE, Elgendorfer Straße 57, 56410 Montabaur, Allemagne —
**à confirmer** : l'entité qui signe le contrat d'hébergement peut être une filiale, IONOS SARL en
France) ; le médiateur s'affiche depuis le réglage admin (`mediator_*`, D7), sans mention à compléter.

---

## 2. Points demandant une décision (juridique ou produit)

Numéros de paragraphe de l'ancienne version (`2026-12-05.1`) ; ceux de la version en vigueur sont au § 2 ter.

| # | Sujet | Où | Ce qu'il faut trancher |
|---|-------|-----|------------------------|
| D1 | **Régime d'assurance et garde des vélos** | Terms § 9 | Le texte dit que la garde matérielle relève de la conciergerie. Qui assure quoi ? La plateforme impose-t-elle une assurance aux propriétaires ? Y a-t-il un plafond d'indemnisation ? C'est le point le plus lourd : il détermine l'exposition en cas de vol ou de dégradation. |
| D2 | **Droit applicable et juridiction** | Terms § 12 | `[pays applicable]` et `[ville]`. Dépend du siège de l'éditeur et de la localisation des utilisateurs. |
| D3 | **Statut de l'éditeur vis-à-vis des propriétaires** | Terms § 1, § 4, § 6 | Le texte qualifie la plateforme d'intermédiaire prélevant une commission. Selon le pays, cela peut entraîner des obligations d'information sur le classement des offres, le statut des vendeurs, et la médiation de la consommation. |
| D4 | **Droit de rétractation** | absent | Les CGU n'en parlent pas. Un service de réservation à date déterminée en est souvent exclu, mais l'exclusion doit être énoncée pour être opposable. |
| D5 | **Durées de conservation** | Privacy § 5 | `[durée]` pour le compte après fermeture et pour les journaux de sécurité. Voir § 3 ci-dessous : le code impose déjà certaines valeurs. |
| D6 | **Âge minimum** | Terms § 3 | Le texte réserve l'inscription aux majeurs, mais **rien ne le vérifie techniquement**. Soit on ajoute un contrôle, soit on assume la déclaration. |
| D7 | **Médiation de la consommation** | absent | Obligatoire dans plusieurs juridictions pour un service aux consommateurs : nom et coordonnées du médiateur à insérer. |
| D8 | **Sous-traitants nommés** | Privacy § 4 | Le texte désigne les prestataires par leur rôle (« prestataire de paiement », « prestataire d'envoi d'emails »). Faut-il les nommer et indiquer les transferts hors UE ? Stripe et Resend impliquent des transferts à documenter. |

### 2 bis. Décisions prises par l'éditeur (2026-12-09)

Arbitrages de l'éditeur, à **valider par l'avocat**. Le détail et les sources sont dans
`docs/business/DECISIONS_JURIDIQUES.md` § 12. **Lot AN** : les textes les portent désormais (CGU et
politique de confidentialité, version `2026-12-09.1`) ; correspondance au § 2 ter.

| # | Décision | Où c'est porté |
|---|----------|----------------|
| D1 | La garde matérielle relève de l'hôte. Assurance **exigée de l'hôte** : responsabilité civile couvrant les biens confiés d'au moins **5 000 € par vélo** et **50 000 € par sinistre** (vol collectif), RC exploitation d'au moins **1 000 000 €** en dommages corporels ; attestation annuelle déposée par l'hôte. La plateforme souscrit sa propre RC professionnelle d'intermédiaire. **Aucun plafond n'est opposé au cycliste** consommateur (clause limitative présumée abusive, art. R212-1 6° C. conso.) : les montants sont un minimum d'assurance de l'hôte, pas une limite d'indemnisation | Code : lot AL (dépôt et vérification de l'attestation, exigée à l'approbation d'une fiche ; rappels à J-30). Texte : CGU § 11 et § 13 (lot AN) |
| D2 | Droit français. Entre professionnels (hôtes, organisations) : tribunaux de **Lyon**. Le consommateur garde le tribunal de son domicile (art. R631-3 C. conso.) et la protection de la loi de sa résidence habituelle (Rome I, art. 6) | CGU § 16 (lot AN) |
| D3 | La plateforme est un **intermédiaire** (place de marché). Statut professionnel/particulier de chaque hôte déclaré et affiché (L111-7 C. conso.), données DAC7 collectées, critères de classement publiés, signalement de contenus (DSA), préavis de 15 jours pour toute modification des conditions faites aux hôtes (P2B) | Code : lot AL (`host_status` et badge, `GET /compliance/dac7`, page `/classement`, `POST /reports`, hausses de commission et de pénalité programmées à 15 jours). Texte : CGU (statut de l'hôte, classement, signalement, conditions des hôtes) au lot AN |
| D4 | Le stationnement à date déterminée est exclu du droit de rétractation (art. L221-28 12°) : exclusion énoncée. Les **pass en abonnement** gardent 14 jours, avec demande d'exécution immédiate et paiement au prorata en cas de rétractation ; bouton de rétractation ; rappel avant reconduction d'un pass annuel (L215-1) | Code : lot AM (case de démarrage immédiat exigée et horodatée, `POST /passes/:id/withdraw`, bouton « Se rétracter du contrat ici », accusé par email, rappel L215-1 entre 75 et 31 jours du terme ; à défaut, résiliation à tout moment au prorata). Texte : lot AN. **À valider** : la case est une condition de la souscription, sans démarrage différé proposé |
| D5 | Passages sur les sites : **90 jours**. IP et email du journal d'audit : **1 an**. Compte inactif : effacé après **3 ans** sans connexion, averti 30 jours avant. Pièces comptables : 10 ans (L123-22 C. com.) | Code : lot AK (défauts dans `env.ts`, `inactivity.ts`) |
| D6 | Inscription réservée aux **18 ans ou plus**, sur **déclaration** (case « Je certifie avoir 18 ans ou plus »), sans pièce d'identité (minimisation) ; un compte signalé mineur est clos | Code : lot AK. Texte : CGU § 3 (lot AN) |
| D7 | Adhésion à un **médiateur de la consommation** référencé par la CECMC (choix sur devis : voir § 12 des décisions). Nom, site et adresse sont un réglage admin, affichés en pied de page, sur la page Litiges et dans l'email de décision d'un litige. Plus de lien vers la plateforme européenne RLL (fermée le 20 juillet 2025) | Code : lot AK. Texte : CGU § 16 (lot AN) |
| D8 | Sous-traitants nommés dans la politique de confidentialité : **IONOS** (hébergement, UE), **Stripe** (paiement ; transferts encadrés par le Data Privacy Framework et des clauses contractuelles types), **Resend** (emails ; DPF + CCT), **Mapbox** (carte ; DPF + CCT), services de notification push des navigateurs (Google, Apple, Mozilla) | Privacy § 4 (lot AN) |

### 2 ter. Où chaque décision figure dans les textes (lot AN, version `2026-12-09.1`)

| # | CGU (`/cgu`) | Politique de confidentialité (`/confidentialite`) |
|---|--------------|------------------------------|
| D1 | § 11 « Assurance » (minimums de l'hôte, attestation annuelle, fiches non publiées sans elle) ; § 13 (garde par l'hôte, RC professionnelle de la plateforme, « aucune clause ne limite votre droit à réparation ») | § 2, § 5, § 8 (attestations en stockage privé) |
| D2 | § 16 : droit français ; consommateur : loi impérative de sa résidence, tribunal de son domicile ; entre professionnels : tribunaux de Lyon | — |
| D3 | § 1 (intermédiaire, contrat conclu avec l'hôte) ; § 4 (qualité professionnel/particulier affichée, effet sur le droit de la consommation) ; § 5 (lien `/classement`, avis, bouton « Signaler », décision motivée) ; § 11 (DAC7, préavis de 15 jours, réclamations des hôtes) | § 3, § 4 (transmission DAC7 à l'administration fiscale) |
| D4 | § 7 (pass, case de démarrage immédiat, rappel L215-1 et résiliation à tout moment à défaut) ; § 8 (exclusion L221-28 12°, délai de 14 jours, bouton, déclaration libre, remboursement sous 14 jours au prorata des jours entamés, formulaire type R221-1) | § 2 (données de la rétractation) |
| D5 | § 3 (suppression après 3 ans sans connexion, avertissement 30 jours avant) | § 5 (toutes les durées du code) |
| D6 | § 3 (18 ans ou plus, déclaratif, compte d'un mineur clos) | § 2 |
| D7 | § 16 (réclamation préalable, saisine gratuite dans l'année, médiateur affiché depuis le réglage admin) | § 4 (dossier transmis au médiateur saisi) |
| D8 | § 2 (hébergeur) | § 4 (IONOS, Stripe, Resend, Mapbox, services push ; DPF et clauses contractuelles types) |

Ajouts du lot AN hors D1–D8, **à valider** : annulation impossible 15 minutes après le début
(M1, CGU § 10) ; versement de l'hôte une fois la prestation rendue (M3, CGU § 9 et § 11) ;
conditions figées à la réservation (CGU § 6) ; droit de définir des directives post-mortem et
réclamation CNIL (Privacy § 6). Le formulaire type est repris de l'annexe à l'article R221-1 ;
seule la description de la prestation (« pass [mensuel/annuel] du site [nom du site] ») est
adaptée.

---

## 3. Ce que le code fait réellement (à confronter au texte)

Faits vérifiables dans le dépôt, à confirmer par le juriste comme suffisants ou non.

### Consentement
- L'inscription **exige** une acceptation explicite : `acceptTerms: true` est requis par
  l'API, case non pré-cochée dans l'UI (`server/src/routes/auth.ts`, `src/pages/Auth.tsx`).
- La **date** et la **version** acceptées sont horodatées par le serveur
  (`users.terms_accepted_at`, `users.terms_version`). La version courante est la
  constante `TERMS_VERSION` — actuellement `2026-12-09.1` (pages datées du 9 décembre
  2026, lot AN ; la version et la date affichées viennent de `src/lib/legalTexts.ts`, comparé au
  serveur par `src/lib/legalTexts.test.tsx`). Les comptes inscrits avant acceptent la nouvelle
  version à leur prochaine connexion. Les sanctions exigent au moins `SANCTIONS_TERMS_VERSION` = `2026-12-04.1`
  (`server/src/terms.ts`). Un test (`server/test/docs-sync.test.ts`) échoue si ces valeurs
  changent sans que ce document suive.
- **Nouvelle version des textes** : à la connexion, un compte qui a accepté une version
  antérieure se voit présenter la nouvelle (`TermsUpdateDialog`), et son acceptation est
  horodatée par `POST /auth/accept-terms`. Les sanctions (§ 7 des décisions juridiques) ne
  visent que les comptes qui ont accepté les CGU qui les prévoient (`server/src/terms.ts`).
  La fenêtre ne se referme pas : accepter ou se déconnecter. **À valider** : ce blocage
  convient-il, ou faut-il un délai pendant lequel l'ancienne version reste applicable ?

### Annulation par le cycliste (Lot AG, décision M1)
- Passé 15 minutes après l'heure de début, une réservation **payée** ne s'annule plus par le
  cycliste (`POST /reservations/:id/cancel` ⇒ 409) ; une absence relève de la non-présentation
  (Terms § 7). Une réservation impayée reste annulable ; un admin garde la main.
- **Repris au lot AN** (CGU § 10) : « Passé 15 minutes après l'heure de début, une réservation
  payée ne peut plus être annulée : une absence relève alors de la non-présentation ».

### Rétractation des pass et reconduction (Lot AM, décision D4)
- Réservation à date déterminée et pass journée : **exclus** du droit de rétractation (L221-28
  12°), mention affichée sous le formulaire avant la réservation et dans la FAQ de `/pass`.
- Pass mensuel ou annuel : case **non pré-cochée** « Je demande que mon pass commence dès le
  paiement, avant la fin du délai de rétractation de 14 jours. Si je me rétracte, je paierai la
  part de la période déjà écoulée. » — exigée par l'API, horodatée par le serveur. **À valider** :
  la case conditionne la souscription (aucun démarrage différé de 14 jours n'est proposé).
- Rétractation pendant 14 jours depuis « Mes pass », bouton « Se rétracter du contrat ici » puis
  « Confirmer la rétractation » : effet immédiat, remboursement de la période payée moins les jours
  **entamés** (prorata à la journée), sur le moyen de paiement, avec accusé de réception par email.
  Un pass souscrit sans la case (avant le lot) est remboursé en entier.
- Pass annuel : rappel par email **entre 75 et 31 jours** avant le terme (L215-1 : entre trois
  mois et un mois). Si le rappel n'a pas pu partir, la reconduction rend le pass résiliable à tout
  moment, la part non écoulée étant remboursée.
- **Repris au lot AN** (CGU § 7 et § 8) : délai, modalités, formulaire type de rétractation
  (annexe à l'article R221-1), exclusion du stationnement daté, effet de la demande d'exécution
  immédiate, remboursement sous 14 jours par le même moyen de paiement.

### Droits d'accès et d'effacement
- `GET /profiles/me/export` : export JSON de toutes les données du compte, sans
  aucun secret.
- `DELETE /profiles/me` : exige le mot de passe, **refuse** tant qu'une réservation,
  un pass ou un **litige** est en cours, puis **anonymise** — les pièces comptables sont
  conservées car référencées par les écritures financières (`server/src/gdpr.ts`).
- Ce que l'effacement retire (P1-15) : email, nom, téléphone, identifiants Stripe du
  profil ; avis ; appartenances aux organisations ; passages sur les sites ; abonnements
  push et préférences ; **demandes particulières** des réservations ; **motif et décision
  des litiges** (remplacés par « [contenu supprimé] ») ; dans le **journal d'audit**,
  l'adresse IP et l'email des lignes dont la personne est l'auteur ou la cible, et le texte
  libre des décisions prises sur ses litiges.
- Ce que l'effacement conserve : la ligne du compte (neutralisée), les réservations, pass,
  litiges, commissions, reversements et écritures comptables — dates et montants seulement ;
  les lignes du journal d'audit (action, date, auteur).
- **Décidé (5 décembre 2026)** : la fiche d'une conciergerie dont l'hôte supprime son compte
  est **fermée et anonymisée** — nom remplacé par « Site fermé », description, adresse,
  coordonnées, équipements vidés, photos **supprimées du stockage** ; elle répond 410 sur les
  routes publiques. La ligne reste (réservations, avis, commissions, grand-livre y renvoient).
  Un site d'une organisation dont un autre membre `owner` existe lui est **transféré** au lieu
  d'être fermé. L'identité légale de l'hôte (nom, email ; téléphone et compte Stripe) est gardée
  à part (`erased_account_archives`), en accès admin tracé : 6 mois pour l'identification
  (DSA art. 30), 10 ans pour la comptabilité, puis purgée par `retention.ts`.
- **À valider** : l'anonymisation (plutôt que l'effacement) est-elle correctement
  justifiée par l'obligation comptable ? Le texte l'annonce en Privacy § 5.
- **Non couvert** : rectification et limitation ne passent que par le formulaire de
  profil et un email au support ; il n'y a pas de procédure formalisée.

### Sécurité
- Mots de passe hachés (bcrypt), politique de complexité, verrouillage après
  échecs répétés, 2FA TOTP optionnelle, refresh tokens à rotation en cookie
  `httpOnly`, journal d'audit des actions sensibles, suspension de compte côté admin.
- Les paiements par carte ne transitent **jamais** par les serveurs de la plateforme
  (Stripe Elements) — l'affirmation de Privacy § 2 est exacte.

### Cookies et traceurs
- Un seul cookie : `bsc_refresh`, strictement nécessaire à l'authentification.
- Aucun traceur publicitaire, aucun analytics tiers.
- **À valider** : cette absence dispense-t-elle de bandeau de consentement dans la
  juridiction retenue ? C'est ce que le texte suppose implicitement.

### Durées de conservation effectivement implémentées
| Donnée | Durée dans le code |
|--------|--------------------|
| Jeton de réinitialisation de mot de passe | 1 h |
| Jeton de vérification d'email | 24 h |
| Refresh token | selon `JWT_REFRESH_TTL` (config déploiement) |
| Jetons expirés (refresh, réinitialisation, vérification d'email) | lignes supprimées 30 jours après expiration (`retention.ts`) |
| Réservation jamais payée | annulée après 30 min (`PENDING_RESERVATION_TTL_MINUTES`) ; la ligne annulée est conservée |
| Demande de pass jamais payée | close après 23 h ; la ligne est conservée |
| Prospect employeur | purgé après 3 ans sans contact |
| Passages sur les sites (`access_entries`) | 90 jours (`ACCESS_ENTRY_RETENTION_DAYS`, 8 jours minimum ; D5) |
| Compte sans connexion | averti par email après 2 ans et 11 mois, effacé (anonymisé) après 3 ans sans connexion (`INACTIVE_ACCOUNT_RETENTION_DAYS`, D5) ; refusé sous réservation, pass, litige, revenus à verser ou dette — relu au passage suivant |
| Avis | jusqu'à la suppression du compte |
| Demandes particulières, motif et décision des litiges | jusqu'à la suppression du compte |
| Compte après suppression | anonymisé immédiatement, ligne conservée |
| Réservations, pass, commissions, reversements, écritures comptables | conservés sans limite technique (dates et montants) |
| Journal d'audit | lignes conservées sans limite ; IP et email retirés à la suppression du compte concerné, ou après 1 an (`AUDIT_PERSONAL_DATA_RETENTION_DAYS`, D5) |
| Fiche de conciergerie d'un compte supprimé | fermée et anonymisée immédiatement (photos supprimées), ligne conservée ; transférée si un autre owner de l'organisation existe |
| Identité légale d'un hôte supprimé (`erased_account_archives`) | téléphone et compte Stripe : 6 mois (DSA) ; nom et email : 10 ans (comptabilité) ; accès admin tracé |

**Durées fixées (D5, lot AK)** : la purge quotidienne (`server/src/retention.ts`,
`server/src/inactivity.ts`) applique désormais les durées ci-dessus par défaut. Écritures
comptables, réservations et lignes d'audit restent sans limite (obligation comptable, journal en
ajout seul). **Lot AN** : la politique de confidentialité (§ 5) reprend ces valeurs.

---

## 4. Après la relecture

1. Reporter les corrections dans `src/pages/Terms.tsx` et `src/pages/Privacy.tsx`, et compléter
   les mentions du § 1.
2. Retirer l'encart « reste soumis à la validation d'un conseil juridique » en bas de chaque page.
3. **Incrémenter `TERMS_VERSION`** dans `server/src/routes/auth.ts` **et** dans
   `src/lib/legalTexts.ts` (avec `TERMS_VERSION_LABEL`) : le test `legalTexts.test.tsx` échoue
   sinon. Les consentements suivants sont horodatés contre la nouvelle version, et les comptes
   existants l'acceptent à leur prochaine connexion (`TermsUpdateDialog`).
4. Durées de conservation : implémentées (D5, lot AK) ; une durée modifiée par l'avocat se règle
   par variable d'environnement (`env.ts`) et se reporte dans Privacy § 5.

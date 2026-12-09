# Dossier de relecture juridique — CGU & politique de confidentialité

Dernière mise à jour : 2026-08-19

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
| Terms | `[raison sociale]`, `[forme juridique]`, `[montant]` (capital), `[SIRET/RCS]`, `[adresse]` | § 2 Éditeur |
| Terms | `[nom]` — directeur de la publication | § 2 Éditeur |
| Terms | `[email de contact]` | § 2 Éditeur |
| Terms | `[nom et adresse de l'hébergeur]` | § 2 Éditeur |
| Privacy | `[Raison sociale]`, `[adresse]` | § 1 Responsable du traitement |
| Privacy | `[email de contact / DPO]` | § 1, § 6 |
| Privacy | `[nom]` — hébergeur | § 4 Destinataires |

---

## 2. Points demandant une décision (juridique ou produit)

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

---

## 3. Ce que le code fait réellement (à confronter au texte)

Faits vérifiables dans le dépôt, à confirmer par le juriste comme suffisants ou non.

### Consentement
- L'inscription **exige** une acceptation explicite : `acceptTerms: true` est requis par
  l'API, case non pré-cochée dans l'UI (`server/src/routes/auth.ts`, `src/pages/Auth.tsx`).
- La **date** et la **version** acceptées sont horodatées par le serveur
  (`users.terms_accepted_at`, `users.terms_version`). La version courante est la
  constante `TERMS_VERSION` — actuellement `2026-12-05.1` (pages datées du 5 décembre
  2026). Les sanctions exigent au moins `SANCTIONS_TERMS_VERSION` = `2026-12-04.1`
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
- **À reprendre dans Terms § 7** : le texte décrit le délai d'annulation gratuite et les frais
  au-delà, mais ne dit pas qu'une réservation commencée ne s'annule plus
  (`docs/business/DECISIONS_JURIDIQUES.md` § 11).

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
| Passages sur les sites (`access_entries`) | `ACCESS_ENTRY_RETENTION_DAYS` si fixé (8 jours minimum), sinon jusqu'à la suppression du compte |
| Avis | jusqu'à la suppression du compte |
| Demandes particulières, motif et décision des litiges | jusqu'à la suppression du compte |
| Compte après suppression | anonymisé immédiatement, ligne conservée |
| Réservations, pass, commissions, reversements, écritures comptables | conservés sans limite technique (dates et montants) |
| Journal d'audit | lignes conservées sans limite ; IP et email retirés à la suppression du compte concerné, ou après `AUDIT_PERSONAL_DATA_RETENTION_DAYS` si fixé |
| Fiche de conciergerie d'un compte supprimé | fermée et anonymisée immédiatement (photos supprimées), ligne conservée ; transférée si un autre owner de l'organisation existe |
| Identité légale d'un hôte supprimé (`erased_account_archives`) | téléphone et compte Stripe : 6 mois (DSA) ; nom et email : 10 ans (comptabilité) ; accès admin tracé |

**Écart à traiter** : le mécanisme de purge existe (`server/src/retention.ts`, passage
quotidien), mais les durées des passages et des données personnelles du journal d'audit sont
**vides par défaut** : rien n'est purgé tant que le juriste ne les a pas fixées (D5). Il suffira
alors de renseigner `ACCESS_ENTRY_RETENTION_DAYS` et `AUDIT_PERSONAL_DATA_RETENTION_DAYS` dans
le déploiement. Écritures comptables, réservations et lignes d'audit restent sans limite
(obligation comptable, journal en ajout seul). Les mentions `[durée]` de la politique de
confidentialité restent à compléter en conséquence.

---

## 4. Après la relecture

1. Reporter les corrections dans `src/pages/Terms.tsx` et `src/pages/Privacy.tsx`.
2. Retirer l'encart « socle rédactionnel » en bas de chaque page.
3. **Incrémenter `TERMS_VERSION`** dans `server/src/routes/auth.ts` et la date
   affichée en tête des deux pages : les consentements suivants seront horodatés
   contre la nouvelle version.
4. Décider si les comptes existants doivent réaccepter (voir § 3).
5. Implémenter les durées de conservation retenues si elles impliquent une purge.

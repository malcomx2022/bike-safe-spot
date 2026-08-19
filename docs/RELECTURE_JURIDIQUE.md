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
  constante `TERMS_VERSION` — actuellement `2026-08-18`.
- **Conséquence à valider** : en cas de modification des textes, faut-il redemander
  le consentement aux comptes existants ? Le mécanisme le permet (la version reste
  celle acceptée), mais rien ne le déclenche aujourd'hui.

### Droits d'accès et d'effacement
- `GET /profiles/me/export` : export JSON de toutes les données du compte, sans
  aucun secret.
- `DELETE /profiles/me` : exige le mot de passe, **refuse** tant qu'une réservation
  est en cours, puis **anonymise** — les pièces comptables sont conservées car
  référencées par les écritures financières (`server/src/gdpr.ts`).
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
| Compte après suppression | anonymisé immédiatement, ligne conservée |
| Écritures comptables | conservées sans limite technique |
| Journaux d'audit | **aucune purge automatique** |

**Écart à traiter** : les journaux d'audit et les écritures comptables n'ont
aucune purge. Si le juriste fixe une durée (D5), il faudra l'implémenter — ce
n'est pas qu'une question de rédaction.

---

## 4. Après la relecture

1. Reporter les corrections dans `src/pages/Terms.tsx` et `src/pages/Privacy.tsx`.
2. Retirer l'encart « socle rédactionnel » en bas de chaque page.
3. **Incrémenter `TERMS_VERSION`** dans `server/src/routes/auth.ts` et la date
   affichée en tête des deux pages : les consentements suivants seront horodatés
   contre la nouvelle version.
4. Décider si les comptes existants doivent réaccepter (voir § 3).
5. Implémenter les durées de conservation retenues si elles impliquent une purge.

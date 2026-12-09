# Plan d'acquisition — communication et marketing

**Date** : 2026-12-09 · **Statut** : proposition, à valider · **Horizon** : décembre 2026 → décembre 2027 ·
**Sources internes** : [`one-pager-investisseur.html`](./one-pager-investisseur.html),
[`PLAN_MISE_EN_OEUVRE.md`](./PLAN_MISE_EN_OEUVRE.md), [`CONFIGURATION_APPLICATION.md`](./CONFIGURATION_APPLICATION.md),
[`../DOCUMENTATION_FONCTIONNELLE.md`](../DOCUMENTATION_FONCTIONNELLE.md).

Ce document répond à trois questions :

1. **Avec quels outils ?** Inventaire des plugins, skills, agents et connecteurs disponibles dans
   Claude pour bâtir et exécuter le plan (partie B).
2. **Avec quelle méthode ?** Une méthodologie d'acquisition propre à une place de marché à trois
   faces — hôtes, cyclistes, employeurs (partie C).
3. **Avec quel plan ?** Canaux, messages, calendrier, budget, indicateurs et conformité (parties D
   à J), plus le reste à faire dans le produit pour que le marketing soit mesurable (partie H).

> Les chiffres marqués **(H)** sont des hypothèses de travail, à remplacer par les mesures réelles
> dès les premières semaines. Les chiffres de marché viennent du one-pager ou d'une source citée en
> annexe ; ceux qui n'ont pas pu être revérifiés sont signalés.

---

## Sommaire

- [A. Diagnostic de départ](#a-diagnostic-de-départ)
- [B. Inventaire des outils Claude](#b-inventaire-des-outils-claude)
- [C. Méthodologie d'acquisition](#c-méthodologie-dacquisition)
- [D. Cibles, messages et positionnement](#d-cibles-messages-et-positionnement)
- [E. Canaux par cible](#e-canaux-par-cible)
- [F. Plan de communication 12 mois](#f-plan-de-communication-12-mois)
- [G. Budget, économie unitaire et pilotage](#g-budget-économie-unitaire-et-pilotage)
- [H. Prérequis produit (backlog marketing)](#h-prérequis-produit-backlog-marketing)
- [I. Conformité : RGPD, prospection, allégations](#i-conformité--rgpd-prospection-allégations)
- [J. Risques et garde-fous](#j-risques-et-garde-fous)
- [Annexes](#annexes) : convention UTM, fiche de test, prompts prêts à l'emploi, sources

---

## A. Diagnostic de départ

### A1. Ce que le produit apporte déjà au marketing

| Levier | Où dans le produit | Usage marketing |
|---|---|---|
| Accueil « pass-first » | `/` (`HeroHome`), `/pass` (comparatif, FAQ) | Page d'atterrissage des campagnes cyclistes |
| Landing employeur + estimation | `/employeurs` (prix/salarié et seuil lus dans `/api/config`) | Page d'atterrissage B2B, formulaire de contact |
| Mini-CRM des prospects | `/admin/leads` : statuts `new → contacted → qualified → lost`, export CSV | Suivi du pipeline B2B tant qu'il reste petit |
| Champ `source` des prospects | `employer_leads.source` (50 car., défaut `landing`) | Attribution des leads… **mais le front ne l'envoie pas** (voir A2) |
| Inscription hôte en libre-service | `/auth` (choix cycliste / hôte), fiche, modération | Recrutement d'hôtes sans intervention |
| PWA installable + notifications push | `InstallAppPrompt`, `PushNotificationsCard` | Rétention : rappels, reçus, nouvelles réservations |
| Avis publics notés | `GET /reviews`, `/reviews/stats` | Preuve sociale sur la carte et dans la communication |
| Accès QR / PIN hors ligne | `/acces`, `/controle` | Argument différenciant (« votre pass marche même sans réseau ») |
| Console opérateur, organisations B2B | `/operator`, `/admin/organizations` | Démo pour opérateurs de parkings et foncières |
| Agenda iCal, statistiques, reversements Stripe Connect | espace `/owner/*` | Argument de vente hôte : « zéro gestion » |
| Réglages publics (prix, flags) | `/admin/settings`, `GET /api/config` | Changer une offre de lancement sans déploiement |

### A2. Ce qui manque pour acquérir et mesurer

| Manque | Conséquence | Priorité |
|---|---|---|
| **Aucune mesure d'audience** (ni GA4, ni Matomo, ni PostHog) | Impossible de connaître le coût d'acquisition ou le taux de conversion d'un canal | **P0** |
| **UTM non capturés** ; `source` du lead toujours `landing` | Aucun lead B2B n'est attribué à son canal | **P0** |
| **Pas de page publique par site ni par ville** (la fiche est une fenêtre sur la carte) | SEO local quasi nul : rien à indexer sur « parking vélo sécurisé + quartier » | **P0** |
| Pas de `sitemap.xml`, pas de données structurées (JSON-LD) | Indexation lente, pas de résultats enrichis | P1 |
| **Pas de page « Devenir hôte »** ni de simulateur de revenus | L'acquisition hôte repose sur la prospection manuelle | P1 |
| Pas de parrainage | Pas de boucle virale cycliste ni hôte | P1 |
| Pas de consentement marketing (newsletter) | Les types de notification sont transactionnels (`reservation_reminder`, `new_reservation`, `payment_receipt`, `concierge_decision`) : pas de base email marketing légale | P1 |
| Portail employeur (B4 : import des salariés, facturation) non livré | L'offre B2B se vend en **pilote accompagné**, pas en libre-service | Contrainte de discours |
| Méta-description générique dans `index.html` | Partage social et résultats de recherche peu convaincants | P2 |
| Chiffre FMD du one-pager périmé (« jusqu'à 700 €/an ») | Discours employeur inexact | **À corriger** : 600 €/an, 900 € en cumul avec l'abonnement transport (Service-public, 2026) |

Le détail de ces travaux est en [partie H](#h-prérequis-produit-backlog-marketing).

### A3. Contraintes du modèle

- **Place de marché à trois faces** : sans places, un cycliste ne trouve rien ; sans cyclistes, un hôte
  n'encaisse rien. L'acquisition doit être **hyperlocale et séquencée** (offre d'abord, demande
  ensuite, sur le même périmètre).
- **Le micro-paiement horaire ne finance pas l'acquisition** (one-pager : < 1 € net par réservation
  horaire). L'effort payant vise **le pass mensuel/annuel et le B2B**.
- **Concurrence par le prix** : places publiques à ~10 €/mois en Île-de-France, parfois gratuites avec
  Navigo. Le pass par défaut est proposé à 24,90 €/mois (décision D1). Le discours ne peut pas être
  « moins cher » : il doit être **« plus proche, garanti, réservable, avec services »**.
- **Équipe réduite** (CEO, CTO, growth d'après le one-pager) : peu de canaux à la fois, beaucoup
  d'automatisation par les outils de la partie B.

---

## B. Inventaire des outils Claude

Inventaire réalisé le 2026-12-09 dans cet environnement. Quatre familles : skills déjà installés,
connecteurs déjà branchés, agents spécialisés, plugins du catalogue à installer.

**Statuts** : ✅ prêt à l'emploi · 🔑 installé, autorisation à donner (commande `/mcp`) ·
➕ à installer depuis le catalogue · 🤖 agent appelable par Claude.

### B1. Skills déjà installés

#### Plugin `small-business` (le plus complet pour une petite équipe)

| Skill | Statut | Usage dans ce plan |
|---|---|---|
| `small-business:content-strategy` | ✅ | Piliers éditoriaux, calendrier par cible (partie F) |
| `small-business:social-content-engine` | ✅ | Production des posts Instagram / LinkedIn / TikTok |
| `small-business:marketing-monday` | ✅ | Rituel hebdomadaire : bilan + priorités de la semaine |
| `small-business:growth-pulse` | ✅ | Tableau de bord de croissance (inscriptions, pass, leads) |
| `small-business:business-pulse` | ✅ | Vue d'ensemble mensuelle (revenus, pipeline) |
| `small-business:lead-finder` | ✅ | Listes d'hôtes potentiels (hôtels, commerces, parkings) et d'employeurs par ville |
| `small-business:lead-triage` / `speed-to-lead` | ✅ | Qualifier et répondre vite aux leads `/employeurs` |
| `small-business:grow-pipeline` / `call-list` | ✅ | Pipeline B2B et listes d'appels de la semaine |
| `small-business:outreach-composer` | ✅ | Séquences email / LinkedIn hôtes et employeurs |
| `small-business:proposal-builder` | ✅ | Propositions de pilote employeur / opérateur |
| `small-business:crm-autopilot` | ✅ (meilleur avec HubSpot 🔑) | Hygiène du CRM, relances |
| `small-business:seo-ai-visibility` | ✅ | SEO local et visibilité dans les moteurs IA |
| `small-business:review-reputation` | ✅ | Collecte et réponse aux avis (Google, plateforme) |
| `small-business:ad-manager` | ✅ | Campagnes Google / Meta géociblées |
| `small-business:canva-creator` / `brand-style` | ✅ (Canva 🔑 pour exporter) | Affiches QR, flyers vélocistes, visuels sociaux |
| `small-business:reactivate` | ✅ | Relance des cyclistes inactifs et des pass résiliés |
| `small-business:report-builder` | ✅ | Rapport mensuel d'acquisition |

#### Autres skills installés

| Skill | Statut | Usage |
|---|---|---|
| `brand-voice:discover-brand`, `generate-guidelines`, `enforce-voice` | ✅ | Écrire la charte de ton une fois, puis la faire respecter sur chaque contenu |
| `ecc:marketing-campaign` | ✅ | Plan de campagne de lancement d'une ville |
| `ecc:market-research`, `ecc:competitive-platform-analysis` | ✅ | Étude de marché par ville, veille concurrents |
| `ecc:seo` | ✅ | Audit technique SEO (pages ville/site, sitemap, JSON-LD) |
| `ecc:content-engine`, `ecc:article-writing` | ✅ | Articles de blog, guides (FMD, stationnement en entreprise) |
| `ecc:lead-intelligence` | ✅ | Enrichissement et notation de comptes B2B |
| `ecc:crosspost`, `ecc:social-publisher` | ✅ | Déclinaison et publication multi-réseaux |
| `ecc:email-ops` | ✅ | Séquences email, délivrabilité |
| `ecc:brand-discovery` | ✅ | Ateliers de positionnement |
| `ecc:investor-materials` | ✅ | Mise à jour du one-pager / deck investisseur |
| `design:ux-copy`, `design:user-research`, `design:research-synthesis` | ✅ | Textes des pages d'atterrissage, entretiens cyclistes/hôtes |
| `anthropic-skills:pptx`, `docx`, `pdf`, `xlsx` | ✅ | Deck employeur, plaquette hôte, modèle de budget |
| `anthropic-skills:deep-research` | ✅ | Recherche sourcée (réglementation, marché par ville) |
| `anthropic-skills:canvas-design`, `frontend-design` | ✅ | Affiches, pages d'atterrissage |

### B2. Connecteurs déjà branchés

| Connecteur | Statut | Usage |
|---|---|---|
| **Supermetrics** (MCP) | ✅ | Rapports Google Ads / Meta / GA4 / Search Console / LinkedIn ; **planificateur de mots-clés Google Ads**, **planificateur de budget Meta**, **vérificateur d'UTM**, audits de comptes publicitaires, benchmarks |
| **PostHog** (MCP) | ✅ | Analytique produit : entonnoirs, cohortes, sondages, tests A/B, feature flags — *à brancher sur l'app d'abord, voir H1* |
| **Canva** (MCP) | ✅ | Création et export des visuels (affiches, posts, flyers) |
| **Adobe Express** (MCP) | ✅ | Alternative à Canva pour visuels et vidéos courtes |
| **Figma** (MCP) | ✅ | Maquettes des pages d'atterrissage, kit de marque |
| **Google Drive** (MCP) | ✅ | Partage des supports et du calendrier éditorial |
| **Gmail** (MCP) | ✅ | Brouillons de relance prospects (envoi toujours validé par vous) |
| **Fiverr** (MCP) | ✅ | Trouver un photographe, un vidéaste ou un designer ponctuel |
| **Claude Docs / Artifacts** | ✅ | Partager un plan ou un tableau de bord avec l'équipe |

### B3. Connecteurs installés à autoriser (🔑, via `/mcp`)

| Connecteur | Pourquoi l'autoriser | Quand |
|---|---|---|
| `small-business:hubspot` | CRM gratuit pour le pipeline B2B (hôtes, employeurs, opérateurs) | Dès que `/admin/leads` dépasse ~50 prospects actifs |
| `small-business:intuit-mailchimp` | Newsletter et séquences (une fois le consentement en place, H5) | Phase 2 |
| `small-business:apollo-io`, `small-business:clay` | Recherche et enrichissement de contacts B2B (RH, office managers, gestionnaires d'immeubles) | Phase 1 B2B |
| `small-business:canva` | Export Canva depuis les skills `small-business` | Phase 0 |
| `small-business:google-calendar` | Prise de rendez-vous B2B | Phase 1 |
| `small-business:notion` / `monday-com` | Tableau des expérimentations et calendrier éditorial | Phase 0 (un seul des deux) |
| `small-business:slack` | Alertes de nouveaux leads | Optionnel |
| `small-business:docusign` | Signature des contrats de pilote | Phase 2 |

> Tant qu'un connecteur n'est pas autorisé, la capacité correspondante est indisponible : les
> skills fonctionnent alors sur fichiers (CSV exporté de `/admin/leads`, tableurs).

### B4. Agents spécialisés (🤖, appelables par Claude sans installation)

| Besoin | Agents |
|---|---|
| Stratégie de croissance, expérimentations | Growth Hacker, Experiment Tracker, Business Strategist |
| Offre et aimants à prospects | Offer & Lead Gen Strategist, Pricing Analyst |
| SEO et moteurs IA | SEO Specialist, AI Citation Strategist, AEO Foundations Architect |
| Contenu et réseaux | Content Creator, Social Media Strategist, Instagram Curator, TikTok Strategist, LinkedIn Content Creator, Visual Storyteller |
| Publicité | PPC Campaign Strategist, Paid Social Strategist, Ad Creative Strategist, Paid Media Auditor |
| Email | Email Marketing Strategist |
| Vente B2B | Outbound Strategist, Sales Outreach, Deal Strategist, Discovery Coach, Proposal Strategist |
| Mesure | Tracking & Measurement Specialist, Analytics Reporter |
| Relations presse, marque | PR & Communications Manager, Brand Guardian |
| Conversion | Persona Walkthrough Specialist, UX Researcher |
| Conformité | Legal Compliance Checker, Data Privacy Officer |

### B5. Plugins du catalogue à installer (➕)

| Plugin | Éditeur | Ce qu'il apporte | Recommandation |
|---|---|---|---|
| **Marketing** | Anthropic | Plans de campagne, briefs concurrents, contenus, séquences email, audit SEO, rapports de performance ; connecteurs Ahrefs, Amplitude, Canva, HubSpot, Similarweb, Supermetrics… | **Installer** — socle du plan |
| **Sales** | Anthropic | Recherche de comptes, classement des comptes, préparation d'appels, relances, revue de pipeline, gestion des objections ; Apollo, Clay, HubSpot, Calendly… | **Installer** — vente B2B |
| **HarborRank SEO** | Partenaire | SEO local : mots-clés, **classement Google Maps**, fiche Google Business Profile, audit, balisage `schema`, liens (essai gratuit 7 j puis payant) | **Installer** à l'ouverture des pages ville (H3) |
| **Supermetrics Ads & Marketing Analytics** | Partenaire | 46 skills par-dessus le connecteur déjà branché : audit de compte, rythme budgétaire, fatigue publicitaire, rapport hebdo, vérification du suivi | **Installer** dès la première campagne payante |
| **Blog Content Strategy, Content Calendar & Content Audit** | Catalogue | Carte des sujets, calendrier éditorial, briefs, **plan d'aimants à prospects** | Utile si le blog devient un canal (phase 2) |
| **PostEverywhere** | Catalogue | Écrire, programmer et publier sur Instagram, TikTok, LinkedIn, Facebook **et Google Business Profile** | Utile dès 3 réseaux actifs |
| Manifold | Catalogue | Connecteur gratuit (Search Console, GA, recherche IA) + skills : personas, plan GTM, plan influence, visibilité IA | Alternative gratuite à évaluer |
| HubSpot Sales | Catalogue | Flux HubSpot : import de contacts, préparation d'appels, synthèse du pipeline | Seulement si HubSpot est retenu |
| Windsor.ai | Partenaire | Équivalent de Supermetrics (dont Google Business Profile) | Doublon : n'en garder qu'un |
| Social Media Skills (106 skills) | Communauté | Couverture large des réseaux | Doublon partiel de `small-business` |
| Hyper Marketing, Adspirer | Communauté / partenaire | Pilotage publicitaire multi-réseaux | Plus tard, si le budget publicitaire dépasse ~2 k€/mois |
| Poptin | Partenaire | Pop-ups et formulaires email | **Non** : script tiers incompatible avec la CSP stricte et le consentement sans travail préalable |

**Pile minimale recommandée** : Marketing + Sales + Supermetrics (plugin) + HarborRank SEO à
l'ouverture des pages ville, avec `/admin/leads` comme CRM jusqu'à ~50 prospects actifs, puis HubSpot.
Tout le reste est optionnel ou en doublon.

### B6. Quel outil pour quelle étape

| Étape (partie C) | Outils principaux |
|---|---|
| 1. Cadrer (cibles, objectifs) | `ecc:market-research`, `design:user-research`, agent Business Strategist, `brand-voice:generate-guidelines` |
| 2. Instrumenter | PostHog (MCP), agent Tracking & Measurement Specialist, Supermetrics `marketing_utilities` (vérification UTM) |
| 3. Amorcer l'offre (hôtes) | `small-business:lead-finder`, `outreach-composer`, `call-list`, Sales ➕, `anthropic-skills:pdf` (plaquette) |
| 4. Allumer la demande (cyclistes) | HarborRank ➕, `small-business:seo-ai-visibility`, `social-content-engine`, `canva-creator`, `ad-manager`, Supermetrics (planificateurs) |
| 5. Vendre le B2B | Sales ➕, `small-business:proposal-builder`, `ecc:lead-intelligence`, agents Outbound Strategist / Deal Strategist, `anthropic-skills:pptx` |
| 6. Retenir et faire recommander | `small-business:review-reputation`, `reactivate`, `ecc:email-ops`, PostHog (cohortes) |
| Rituel hebdomadaire | `small-business:marketing-monday`, `growth-pulse`, agent Experiment Tracker |

---

## C. Méthodologie d'acquisition

### C1. Principes

1. **Densité avant étendue.** Une ville, puis un quartier, jusqu'à ce qu'un cycliste du périmètre
   trouve une place à moins de 5 minutes à pied **(H)**. On n'ouvre la ville suivante qu'une fois le
   seuil de la première atteint (C4).
2. **L'offre d'abord, sur le même périmètre que la demande.** Chaque euro dépensé en demande cycliste
   vise un quartier où des places sont déjà publiées.
3. **Le B2B finance la croissance.** Un employeur ou un opérateur apporte d'un coup des places *et*
   des utilisateurs ; il justifie un coût d'acquisition élevé.
4. **Mesurer avant de dépenser.** Aucun budget payant avant la mesure d'audience et la capture des
   UTM (H1, H2).
5. **Une boucle d'expérimentation courte** : chaque semaine, 1 à 3 tests, une décision.
6. **Réutiliser le produit comme média** : la signalétique QR sur site, les reçus, les rappels et les
   avis font partie du plan.

### C2. Le cadre : six étapes en boucle

```
 1. CADRER ──► 2. INSTRUMENTER ──► 3. AMORCER L'OFFRE ──► 4. ALLUMER LA DEMANDE
      ▲                                    │                        │
      │                                    ▼                        ▼
      └──── 6. RETENIR ET RECOMMANDER ◄── 5. VENDRE LE B2B ◄────────┘
                 (boucle hebdomadaire d'expérimentation sur tout le cycle)
```

| Étape | Question | Livrables | Critère de sortie |
|---|---|---|---|
| **1. Cadrer** | Qui vise-t-on, où, avec quel objectif ? | Fiches cibles (D2), ville pilote choisie (C3), objectifs (C4), charte de ton | Ville et quartiers pilotes validés |
| **2. Instrumenter** | Saura-t-on d'où vient chaque utilisateur ? | Mesure d'audience conforme, UTM capturés, événements de conversion, tableau de bord | Un parcours test est attribué de bout en bout à son UTM |
| **3. Amorcer l'offre** | Y a-t-il assez de places réservables ? | 5 à 10 sites publiés et approuvés dans les quartiers pilotes | Seuil d'offre (C4) atteint |
| **4. Allumer la demande** | Les cyclistes du quartier trouvent-ils et achètent-ils ? | Pages site/quartier, fiches Google, affichage QR, partenaires, campagnes locales | Occupation ≥ 30 % **(H)** sur les sites ouverts depuis 4 semaines |
| **5. Vendre le B2B** | Qui paie pour des places en volume ? | Pipeline employeurs et opérateurs, pilotes signés | 1 pilote signé par ville ouverte |
| **6. Retenir et recommander** | Les clients restent-ils et en amènent-ils d'autres ? | Avis, parrainage, relances, NPS | Résiliation mensuelle des pass < 8 % **(H)** |

### C3. Choisir la ville et les quartiers pilotes

Grille de notation (1 à 5 par critère, pondérée). À remplir avec `ecc:market-research` et
`anthropic-skills:deep-research` :

| Critère | Poids | Source de la donnée |
|---|---|---|
| Part modale vélo et croissance du trafic cyclable | 3 | Compteurs vélo publics de la ville, baromètre des villes cyclables (FUB) |
| Vols de vélos signalés / ressenti d'insécurité | 3 | Données locales, baromètre FUB |
| Pénurie de stationnement sécurisé public (et son prix) | 3 | Offre de la collectivité, opérateurs de parkings |
| Densité d'hôtes potentiels (hôtels, parkings, commerces avec cour) | 2 | `small-business:lead-finder` |
| Densité d'employeurs ≥ 50 salariés | 2 | Annuaire d'entreprises, CCI |
| Réseau de l'équipe (vélocistes, associations, élus) | 2 | Interne |
| Concurrence locale (consignes, box, abris en libre-service) | −2 | Veille |

Dans la ville retenue, choisir **2 à 3 quartiers** : gares, pôles tertiaires, quartiers résidentiels
denses sans locaux vélo, campus.

### C4. Objectifs et seuils

Alignés sur la trajectoire du one-pager :

| Jalon | Ville(s) | Sites | Places | Abonnés (pass) | Employeurs |
|---|---|---|---|---|---|
| T1 2027 | 1 | 5 | 100 | 50 | 1 pilote |
| T2 2027 | 3 | ~50 | 1 000 | 500 | 10 |
| T3 2027 | 3+ | ~100 | 2 000 | 1 500 | 20 **(H)** |

**Métrique étoile du Nord** : nombre de **places payantes actives** (une place couverte par un pass
en cours ou réservée sur la période). C'est elle qui mène au seuil de rentabilité (1 500 à 1 800
places payantes selon le one-pager).

**Indicateurs d'entrée** (ceux qu'on actionne chaque semaine) :

| Face | Indicateur |
|---|---|
| Offre | Sites publiés et approuvés, places publiées, délai inscription hôte → fiche approuvée |
| Demande | Visiteurs qualifiés par quartier, taux inscription → 1re réservation, part des pass dans les achats |
| B2B | Comptes contactés → RDV → pilotes → signés (cible one-pager : 100 → 30 → 10 → 6) |
| Rétention | Résiliation mensuelle des pass, taux d'avis laissés, part des réservations répétées |

**Seuils de passage d'une ville à l'autre (H)** : ≥ 10 sites, occupation moyenne ≥ 40 %, coût
d'acquisition d'un abonné sous le plafond (G2), 1 employeur signé.

### C5. La boucle hebdomadaire d'expérimentation

Rituel du lundi (45 min), outillé par `small-business:marketing-monday` et `growth-pulse` :

1. **Lire** les chiffres de la semaine (tableau de bord G4).
2. **Décider** des tests terminés : on garde, on arrête, ou on itère.
3. **Choisir** 1 à 3 nouveaux tests dans le carnet d'idées, notés **ICE** (Impact, Confiance,
   Facilité, de 1 à 10 ; on lance les meilleures moyennes).
4. **Écrire** la fiche de test (modèle en annexe 2) avant de lancer.

Règle : un test a **une** hypothèse, **un** indicateur et une **date de fin**. Pas de résultat
lisible en 2 semaines ⇒ on décide sur le qualitatif (entretiens), pas sur le bruit.

---

## D. Cibles, messages et positionnement

### D1. Positionnement

> **Pour** les cyclistes urbains qui ont peur de se faire voler leur vélo, **BikeConciergerie** est
> le service qui leur garantit une place sécurisée, **réservable**, près de chez eux ou de leur
> travail, **à la différence** des parkings publics (complets, sans garantie) et des box en libre
> service (sans service ni accompagnement), **parce que** chaque place est vérifiée, payée en ligne et
> accessible par QR même sans réseau.

Deux autres propositions dérivées :

- **Hôte** : « Vos mètres carrés inoccupés deviennent un revenu, sans gestion : réservations,
  paiement, accès et reversements sont automatiques. »
- **Employeur** : « Un stationnement vélo sécurisé pour vos salariés, sans travaux, compatible avec
  votre forfait mobilités durables et vos objectifs RSE. »

### D2. Fiches cibles

| Cible | Qui | Problème | Ce qui le décide | Objection principale | Message clé |
|---|---|---|---|---|---|
| **Cycliste pendulaire** | 25-45 ans, VAE ou vélo de valeur, trajet domicile-travail | Pas de local vélo au travail ou à la maison ; peur du vol | Proximité, garantie de place, prix mensuel | « 10 €/mois au parking public » | « Votre place, garantie, à 2 minutes. » |
| **Propriétaire de vélo cargo / familial** | Parents en ville | Vélo encombrant et cher (2 000 € et plus), pas de cave | Sécurité, place adaptée | Prix | « Le cargo dort au sec et à l'abri. » |
| **Cycliste occasionnel / touriste** | Visite, rendez-vous, sortie | Pas de point d'attache fiable | Disponibilité immédiate | « Je n'en ai besoin qu'une fois » | Pass journée — canal secondaire, non financé par le payant |
| **Hôte commerçant / hôtel** | Hôtel, café, vélociste, garage avec cour | Espace sous-exploité | Revenu sans effort, image | « Responsabilité en cas de vol », « temps passé » | « Un revenu sans gestion, et des clients qui passent devant chez vous. » |
| **Opérateur de parking / foncière** | Opérateurs de parkings, bailleurs, gestionnaires de bureaux | Places vélo vides, obligations réglementaires | Remplissage, reporting, conformité | « On a déjà un outil » | Console opérateur, remplissage, reporting par site |
| **Employeur (RH / RSE / office manager)** | Entreprise ≥ 50 salariés | Salariés qui veulent venir à vélo, obligations de stationnement des bâtiments, objectifs RSE | Simplicité, budget, preuve RSE | « Budget », « on a un local » | « Stationnement sécurisé pour vos salariés, sans travaux. » |
| **Prescripteurs** | Vélocistes, assureurs vélo, associations, collectivités, applis d'itinéraires | Clients qui se font voler leur vélo | Service rendu à leur public, commission ou visibilité | « Quel intérêt pour nous ? » | « Un service de plus pour vos clients. » |

Les fiches se valident par **10 entretiens par cible** avant tout budget payant
(`design:user-research`, puis `design:research-synthesis`).

### D3. Preuves à mettre en avant (toutes vraies dans le produit)

- Paiement en ligne sécurisé, reçu immédiat, annulation selon conditions affichées.
- Accès par QR et code PIN **qui fonctionnent sans réseau**.
- Avis publics des cyclistes, notés.
- Hôtes vérifiés : chaque fiche est relue avant publication et repasse en relecture si elle change.
- Pour l'hôte : reversements automatiques (Stripe Connect), agenda iCal, statistiques.

### D4. Tonalité

Simple, concret, rassurant, urbain ; tutoiement ou vouvoiement à décider une fois pour toutes dans
la charte (`brand-voice:generate-guidelines`). Jamais de promesse absolue sur la sécurité (voir I4).

---

## E. Canaux par cible

### E1. Hôtes (offre) — priorité phases 0 et 1

| Canal | Mode opératoire | Outils | Indicateur |
|---|---|---|---|
| **Prospection terrain** | Tournée des quartiers pilotes avec plaquette et simulateur de revenus ; démonstration de l'espace hôte sur téléphone | `lead-finder` (liste), `call-list`, `anthropic-skills:pdf` (plaquette) | Visites → inscriptions hôte |
| **Email / LinkedIn sortant** | Hôtels, parkings, gestionnaires d'immeubles ; séquence de 3 messages sur 10 jours | `outreach-composer`, Sales ➕, Apollo/Clay 🔑 | Taux de réponse, RDV |
| **Page « Devenir hôte »** | Page dédiée + simulateur (H4) | `design:ux-copy`, `frontend-design` | Visiteurs → inscriptions hôte |
| **Partenariats réseaux** | Fédérations d'hôtellerie, unions commerciales, CCI | `proposal-builder` | Hôtes apportés par partenaire |
| **Parrainage hôte** (H6) | Un hôte qui recrute un hôte | Produit | Hôtes parrainés |

**Offre de lancement hôte (H)** : mise en service accompagnée gratuite, signalétique fournie.
Un geste commercial sur la commission se règle par une **nouvelle version de
`commission_settings`**, jamais à la main.

### E2. Cyclistes (demande) — à partir de la phase 1

| Canal | Mode opératoire | Outils | Indicateur |
|---|---|---|---|
| **SEO local** | Une page par site, par quartier et par ville (H3) ; mots-clés « parking vélo sécurisé + quartier », « garage vélo + ville », « stationnement vélo électrique » | HarborRank ➕, `seo-ai-visibility`, `ecc:seo`, Supermetrics (planificateur de mots-clés) | Positions, clics Search Console |
| **Google Business Profile** | Une fiche par site d'hôte (si l'hôte l'accepte) ou par ville ; photos, horaires, lien UTM | HarborRank ➕, PostEverywhere ➕ | Appels, itinéraires, clics |
| **Signalétique QR sur site** | Affiche « Place vélo sécurisée — réservez ici » avec QR vers la page du site (UTM `qr`) | `canva-creator`, Canva | Scans → réservations |
| **Vélocistes partenaires** | Flyer et QR en caisse et à l'atelier ; code partenaire (H6) | `proposal-builder`, `canva-creator` | Inscriptions par code |
| **Associations et événements** | Associations vélo locales, Mai à vélo, Fête du vélo, Semaine européenne de la mobilité | `small-business:content-strategy` | Inscriptions par événement |
| **Réseaux sociaux** | Instagram + TikTok locaux : coulisses des sites, témoignages, « où garer son cargo à [quartier] » | `social-content-engine`, agents Instagram Curator / TikTok Strategist, Canva | Abonnés locaux, clics |
| **Publicité géociblée** | Meta (rayon de 1 à 2 km autour des sites), Google Search sur les mots-clés locaux ; petit budget, **seulement après H1/H2** | `ad-manager`, Supermetrics (planificateur Meta, audits) | Coût par abonné vs plafond (G2) |
| **Applications d'itinéraires** | Démarche de partenariat (référencement des points de stationnement) | Agent Business Strategist | Inscriptions attribuées |
| **Presse locale** | Communiqué à l'ouverture de chaque ville ; sujet « vol de vélos » | Agent PR & Communications Manager | Retombées, pics de trafic |
| **Parrainage cycliste** (H6) | « Offrez un mois, gagnez un mois » **(H)** | Produit | Coefficient viral |

### E3. Employeurs (B2B) — à partir de la phase 1

| Canal | Mode opératoire | Outils | Indicateur |
|---|---|---|---|
| **Prospection ciblée (ABM)** | 100 comptes par ville : entreprises ≥ 50 salariés proches des sites ; RH, RSE, services généraux | `lead-finder`, `ecc:lead-intelligence`, Sales ➕, Apollo/Clay 🔑 | 100 → 30 → 10 → 6 |
| **Aimant à prospects** | Guide « Stationnement vélo et forfait mobilités durables 2026 » contre email professionnel | Blog Content Strategy ➕ (plan), `anthropic-skills:pdf`, `ecc:article-writing` | Téléchargements → RDV |
| **LinkedIn du fondateur** | 2 posts par semaine : chiffres vélo, cas clients, coulisses | agent LinkedIn Content Creator, `social-content-engine` | Visites `/employeurs` UTM `linkedin` |
| **Webinaire / petit-déjeuner** | Avec un partenaire (CCI, club d'entreprises) : « plan de mobilité employeur et vélo » | `proposal-builder`, `anthropic-skills:pptx` | Inscrits → RDV |
| **Landing `/employeurs`** | Estimation du coût, formulaire → `/admin/leads` (avec `source` réelle, H2) | Produit | Taux de conversion du formulaire |
| **Partenaires** | Conseils en mobilité, gestionnaires d'immeubles de bureaux | Sales ➕ | Leads apportés |

**Discours tant que le portail employeur (B4) n'est pas livré** : « pilote accompagné de 3 mois » —
inscription des salariés et facturation gérées avec l'équipe. Ne pas promettre l'import CSV ni la
facturation automatique avant leur livraison.

### E4. Opérateurs et foncières — à partir de la phase 2

Approche compte par compte (5 à 10 comptes par ville) : démonstration de la console opérateur
(`/operator`), proposition de pilote sur 1 à 3 sites, reporting mensuel. Outils : Sales ➕,
`proposal-builder`, agents Deal Strategist et Proposal Strategist.

---

## F. Plan de communication 12 mois

### F1. Phases

| Phase | Période | Objectif | Actions clés |
|---|---|---|---|
| **0 — Préparer** | déc. 2026 → janv. 2027 | Être mesurable et crédible | H1, H2, H3, H4 ; charte de ton ; plaquette hôte ; guide FMD ; choix ville pilote ; 10 entretiens par cible |
| **1 — Lancer la ville pilote** | févr. → avr. 2027 | 5 sites, 100 places, 50 abonnés, 1 employeur | Tournée hôtes, affichage QR, fiches Google, vélocistes, LinkedIn, 100 comptes B2B contactés |
| **2 — Prouver et étendre** | mai → août 2027 | 3 villes, 1 000 places, 500 abonnés, 10 employeurs | Mai à vélo, Fête du vélo, parrainage, publicité géociblée, presse locale par ville, opérateurs |
| **3 — Accélérer** | sept. → déc. 2027 | 2 000 places, 1 500 abonnés | Rentrée (pic de reprise du vélo), Semaine européenne de la mobilité, budgets employeurs de l'année suivante |

### F2. Temps forts saisonniers

| Moment | Cible | Angle |
|---|---|---|
| Janvier | Employeurs | Bonnes résolutions mobilité, budgets annuels, rappel FMD |
| Mars – avril | Cyclistes | Retour des beaux jours, révision du vélo chez les vélocistes partenaires |
| **Mai (Mai à vélo)** | Tous | Défis entreprises, événements locaux |
| **Début juin (Fête du vélo)** | Cyclistes | Présence terrain, offre découverte |
| **Septembre (rentrée)** | Cyclistes, employeurs | Pic de reprise du vélo pour aller travailler |
| **16 – 22 septembre (Semaine européenne de la mobilité)** | Employeurs, collectivités | Webinaire, communiqué |
| Novembre – décembre | Employeurs | Budgets de l'année suivante ; hiver = promesse « au sec » pour les cyclistes |

### F3. Calendrier éditorial type (par semaine, phase 1)

| Canal | Fréquence | Piliers |
|---|---|---|
| Instagram / TikTok | 3 posts | Coulisses d'un site, témoignage, astuce anti-vol |
| LinkedIn (fondateur) | 2 posts | Chiffres du vélo, cas client, coulisses produit |
| Blog / guides | 1 article tous les 15 jours | Guides locaux (« où garer son vélo à … »), FMD, obligations de stationnement |
| Email partenaires | 1 mensuel | Nouveaux sites, chiffres du mois |
| Presse | À chaque ouverture de ville | Communiqué + dossier de presse |

Le calendrier vit dans un tableur partagé (Google Drive ou Notion 🔑), généré puis tenu à jour avec
`small-business:content-strategy`.

### F4. Kit de communication à produire

| Support | Cible | Outil |
|---|---|---|
| Charte de ton et messages par cible | Interne | `brand-voice:generate-guidelines` |
| Plaquette hôte (2 pages) + simulateur de revenus | Hôtes | `anthropic-skills:pdf`, `design:ux-copy` |
| Deck employeur (10 diapositives) | Employeurs | `anthropic-skills:pptx` |
| Guide « Stationnement vélo et FMD 2026 » | Employeurs | `ecc:article-writing`, `anthropic-skills:pdf` |
| Affiche QR A4 / A3 par site | Cyclistes | `canva-creator` |
| Flyer vélociste + présentoir | Cyclistes | `canva-creator` |
| Dossier de presse | Presse | agent PR & Communications Manager |
| Signatures email, bannières réseaux | Tous | Canva / Figma |

### F5. Communication de crise

Scénarios prévus à l'avance : vol ou dégradation sur un site, panne d'accès, fuite de données,
avis négatif viral.

1. **Réponse d'attente** sous 2 heures, factuelle, sans admission de responsabilité, préparée à
   l'avance (agent PR & Communications Manager).
2. Contact direct avec la personne concernée ; renvoi vers le litige (`/disputes`) si c'est le cadre.
3. Pour une fuite de données : procédure RGPD (notification à la CNIL sous 72 h si requis).
4. Retour d'expérience écrit, correction annoncée publiquement si utile.

---

## G. Budget, économie unitaire et pilotage

### G1. Enveloppe

Le one-pager prévoit une levée de 750 k€ dont **45 % pour le go-to-market (~337 k€ sur 24 mois)**.
Répartition proposée pour les 12 premiers mois **(H)** :

| Poste | Part | Commentaire |
|---|---|---|
| Équipe growth / terrain | 45 % | Prospection hôtes et B2B : le canal le plus rentable au départ |
| Contenus et création (photo, vidéo, design) | 12 % | Fiverr pour les besoins ponctuels |
| Publicité payante | 15 % | **Bloquée jusqu'à H1/H2**, puis montée progressive |
| Signalétique, impressions, événements | 10 % | Affiches QR, flyers, présence Fête du vélo |
| Outils (CRM, SEO, emailing, mesure) | 5 % | Pile minimale de B5 |
| Relations presse, partenariats | 5 % | |
| Réserve d'expérimentation | 8 % | Pour doubler la mise sur un canal qui marche |

### G2. Plafond de coût d'acquisition

Formules (à recalculer chaque mois avec les vraies données) :

- **Marge nette mensuelle par abonné** `M` = prix du pass × taux de commission + part fixe.
  Exemple **(H)** : pass à 24,90 € avec 18 % + 0,50 € (taux retenu le 2026-12-09) ⇒ `M` ≈ 4,98 € ; le one-pager
  retient 8 €/abonné/mois en incluant les autres revenus. *Le taux de 18 % + 0,50 € remplace le
  15 % + 0,50 € du one-pager et le 18 % + 0,90 € de la décision D2.*
- **Durée de vie** `D` (mois) = 1 / résiliation mensuelle. Exemple **(H)** : 8 % ⇒ ~12 mois.
- **Valeur vie client** `LTV = M × D` ⇒ de 60 € à 96 € selon `M`.
- **Plafond de coût d'acquisition** = `LTV / 3` ⇒ **~20 à 30 € par abonné (H)**.
- **B2B** : ~240 € par site et par mois (one-pager) sur 24 mois ⇒ LTV ≈ 5 800 € ⇒ plafond ≈
  **1 900 € par site signé (H)**.
- **Hôte** : un site de 10 places à 50 % d'occupation **(H)** rapporte ~27 €/mois de commission
  (+ abonnement SaaS s'il est retenu) : l'acquisition d'un hôte se justifie par la demande qu'il
  ouvre, d'où la prospection terrain plutôt que la publicité.

Tant que la publicité dépasse le plafond deux semaines de suite, on la coupe et on revient aux
canaux organiques.

### G3. Entonnoirs et conversions à mesurer

| Face | Étapes | Événement produit (H1) |
|---|---|---|
| Cycliste | Visite → vue d'une fiche → inscription → 1re réservation ou pass payé → 2e achat / renouvellement | `site_viewed`, `signup_completed`, `checkout_started`, `payment_succeeded`, `pass_renewed` |
| Hôte | Visite « Devenir hôte » → inscription hôte → fiche soumise → fiche approuvée → 1re réservation reçue | `host_signup`, `site_submitted`, `site_approved`, `first_booking_received` |
| Employeur | Visite `/employeurs` → formulaire → qualifié → RDV → pilote → signé | `employer_lead_submitted` + statuts `/admin/leads` (puis CRM) |

### G4. Tableau de bord hebdomadaire

| Bloc | Indicateurs | Source |
|---|---|---|
| Étoile du Nord | Places payantes actives, évolution | Base (pass actifs + réservations) |
| Offre | Sites approuvés, places publiées, occupation par site | Base / `/admin/reports` |
| Demande | Visiteurs par canal, inscriptions, 1ers achats, coût par abonné | Mesure d'audience + Supermetrics |
| B2B | Leads par source, RDV, pilotes, signés | `/admin/leads` puis CRM |
| Rétention | Résiliations, avis, note moyenne | Base / `/reviews/stats` |

Rendu : rapport du lundi par `small-business:growth-pulse` ; rapport mensuel par
`small-business:report-builder` ; publicité par Supermetrics.

### G5. Gouvernance

| Rituel | Fréquence | Participants | Sortie |
|---|---|---|---|
| Revue de croissance (C5) | Hebdomadaire | CEO, growth | Tests lancés / arrêtés |
| Revue du pipeline B2B | Hebdomadaire | CEO, growth | Prochaines actions par compte |
| Revue des canaux | Mensuelle | Équipe | Réallocation du budget |
| Objectifs trimestriels | Trimestrielle | Équipe | Objectifs du trimestre (C4) |

---

## H. Prérequis produit (backlog marketing)

Travaux de code nécessaires pour que le plan soit mesurable. **Rien n'est livré** : chaque ligne est
un lot à ouvrir. Respecter les invariants de [`CLAUDE.md`](../../CLAUDE.md).

| # | Travail | Points d'attention (invariants) | Priorité |
|---|---|---|---|
| **H1** | **Mesure d'audience conforme** : PostHog (auto-hébergé ou région UE) ou Matomo, événements de G3 | CSP stricte (`connect-src` dans `index.html` / `vite.config.ts`) à élargir à l'hôte de mesure seulement ; consentement ou configuration exemptée selon la CNIL (I2) ; aucune donnée personnelle dans les propriétés d'événement ; mise à jour de `Privacy.tsx` et hausse de `TERMS_VERSION` | P0 |
| **H2** | **Capture des UTM** : lire `utm_*` à l'arrivée, les garder pour la session, les envoyer dans `source` du formulaire employeur et à l'inscription | `source` limité à 50 caractères (`routes/employerLeads.ts`) ; ne jamais mettre de donnée personnelle dans une URL | P0 |
| **H3** | **Pages publiques par site, quartier et ville** + `sitemap.xml` + JSON-LD (`ParkingFacility` / `LocalBusiness`) | Une fiche fermée répond 410 (`assertSiteNotClosed`) : la page doit le respecter et sortir du sitemap ; n'exposer que `serializeConcierge` (jamais `owner_id`, motifs de refus…) ; site suspendu exclu ; application monopage ⇒ prérendu ou rendu serveur des pages publiques à évaluer | P0 |
| **H4** | **Page « Devenir hôte »** + simulateur de revenus | Simulation **indicative** : le prix reste calculé côté serveur (`pricing.ts`) ; commission lue dans `commission_settings` active, jamais en dur | P1 |
| **H5** | **Consentement marketing** (newsletter) | Nouveau type de notification **désactivé par défaut** (aujourd'hui tout type est actif par défaut dans `notifications.ts`) ; case non pré-cochée ; couvert par `gdpr.ts` (export, effacement) ; lien de désinscription | P1 |
| **H6** | **Parrainage** (cycliste, hôte, vélociste) | Tout crédit ou remise touche l'argent : passer par les chemins uniques (`recordSale`, `recordRefund`, grand-livre dans la même transaction) ; nouveau compte du grand-livre ⇒ migration de la contrainte `CHECK` ; anti-fraude (auto-parrainage) | P1 |
| **H7** | **Kit QR de signalétique par site** (affiche imprimable) | Le QR d'affiche pointe vers la **page publique du site** avec UTM — jamais vers `/controle#qr=` (accès) | P2 |
| **H8** | **Méta-descriptions et partage social** par page | — | P2 |
| **H9** | **Demande d'avis après check-out** (email/push) | Respecter les préférences de notification ; ne jamais exposer l'email du cycliste (`serializePublicReview`) | P2 |
| **H10** | Corriger le chiffre FMD du one-pager | 600 €/an, 900 € en cumul (Service-public, 2026) | Immédiat |

Pour chaque lot, un prompt dédié peut être ajouté à [`PROMPTS_CLAUDE_CODE.md`](./PROMPTS_CLAUDE_CODE.md).

---

## I. Conformité : RGPD, prospection, allégations

> À faire relire par le juriste en même temps que [`RELECTURE_JURIDIQUE.md`](../RELECTURE_JURIDIQUE.md).

### I1. Prospection

| Cas | Règle (France) | Application |
|---|---|---|
| Email à un **particulier** (cycliste) | Consentement préalable (article L34-5 du Code des postes et des communications électroniques), sauf client existant pour des services analogues | Pas d'achat de fichiers ; newsletter seulement après H5 |
| Email à un **professionnel** (RH, hôtelier) | Information préalable et droit d'opposition, si le message concerne sa profession | Mention d'information et lien de désinscription dans chaque message ; liste d'opposition tenue |
| Appel téléphonique | Les particuliers inscrits sur Bloctel ne peuvent pas être démarchés | Prospection téléphonique réservée au B2B |
| Données des prospects employeurs | Conservation 3 ans sans contact (décision D4), purge déjà en place | Tout outil tiers (CRM, enrichissement) doit offrir un contrat de sous-traitance (DPA) et un hébergement conforme |

### I2. Mesure d'audience et cookies

- Traceurs publicitaires (pixel Meta, balise Google Ads) ⇒ **consentement préalable** obligatoire
  (bandeau avec refus aussi simple que l'acceptation).
- Mesure d'audience : exemption de consentement possible si l'outil est configuré selon les
  conditions de la CNIL (finalité strictement statistique, données non recoupées, durée limitée…) ;
  sinon, consentement.
- Tout nouveau traitement ⇒ mise à jour de la politique de confidentialité (`Privacy.tsx`) et hausse
  de `TERMS_VERSION`.

### I3. Données dans les outils Claude

- Ne pas coller de données personnelles de cyclistes dans un outil sans base légale : les analyses se
  font sur des **agrégats** ou des exports anonymisés.
- Les exports CSV de `/admin/leads` restent internes ; leur import dans un CRM tiers suppose le DPA
  du CRM.

### I4. Allégations

- Ne jamais promettre « zéro vol » ni « 100 % sécurisé » : la sécurité physique dépend du site de
  l'hôte. Dire ce qui est vrai : place réservée, accès contrôlé, hôte vérifié, avis publics.
- Ne pas laisser entendre une assurance incluse tant qu'aucun contrat ne la couvre.
- Allégations environnementales (« bon pour la planète », « neutre en carbone ») : encadrées par la
  loi ; rester factuel (« le vélo n'émet pas de CO₂ à l'usage »).
- Chiffres publics cités : toujours sourcés et datés (annexe 4).

---

## J. Risques et garde-fous

| Risque | Signal | Parade |
|---|---|---|
| Demande sans offre (budget dépensé sur un quartier vide) | Recherches sans site proche | Règle C1-2 : pas de dépense demande hors quartiers pilotes |
| Offre sans demande (hôtes déçus, désinscription) | Occupation < 20 % après 6 semaines **(H)** | Concentrer la communication sur ces sites ; offre découverte |
| Coût d'acquisition trop élevé | Coût par abonné > plafond 2 semaines de suite | Couper le canal (G2) |
| Promesse B2B en avance sur le produit | Demandes d'import CSV / facturation | Discours « pilote accompagné » tant que B4 n'est pas livré |
| Incident de sécurité sur un site | Avis négatif, presse | Procédure F5, litige, communication factuelle |
| Non-conformité RGPD de la prospection | Plainte, signalement | Partie I, relecture juridique avant la phase 1 |
| Dispersion de l'équipe | > 5 canaux actifs | Pas plus de 2 canaux nouveaux par trimestre |

---

## Annexes

### Annexe 1 — Convention UTM

| Paramètre | Valeurs | Exemple |
|---|---|---|
| `utm_source` | `google`, `meta`, `linkedin`, `instagram`, `tiktok`, `qr`, `velociste-<nom>`, `partenaire-<nom>`, `presse-<titre>`, `newsletter` | `qr` |
| `utm_medium` | `cpc`, `paid-social`, `social`, `email`, `print`, `partner`, `referral`, `pr` | `print` |
| `utm_campaign` | `<aaaa>q<n>-<cible>-<ville>-<thème>` (minuscules, tirets) | `2027q1-cycliste-lyon-lancement` |
| `utm_content` | Variante de création ou identifiant du site | `site-42-affiche-a3` |

Règles : minuscules, sans accent ni espace ; **jamais de donnée personnelle** dans une URL ; chaque
lien est vérifié avant diffusion (Supermetrics `marketing_utilities` — vérificateur d'UTM GA4).

### Annexe 2 — Fiche de test

```
Titre :
Hypothèse : Si [action], alors [indicateur] passera de [x] à [y], parce que [raison].
Cible / périmètre (ville, quartier) :
Canal :
Indicateur principal :           Indicateur de garde-fou :
Score ICE : Impact _/10 · Confiance _/10 · Facilité _/10
Coût prévu :                     Date de début :      Date de fin :
Résultat :                       Décision : garder / arrêter / itérer
Ce qu'on a appris :
```

### Annexe 3 — Prompts prêts à l'emploi

| But | Prompt à donner à Claude |
|---|---|
| Liste d'hôtes | « Avec `small-business:lead-finder`, liste 50 hôtels, cafés-vélos et parkings du quartier [X] à [ville] susceptibles d'accueillir 5 à 20 vélos ; colonnes : nom, adresse, type, site web, raison du choix. » |
| Séquence hôte | « Avec `small-business:outreach-composer`, écris une séquence de 3 emails pour des hôteliers de [ville] proposant de monétiser leur cour avec BikeConciergerie ; ton de la charte ; mention de désinscription. » |
| Comptes employeurs | « Avec le plugin Sales, classe ces 100 entreprises (CSV joint) par potentiel pour un pilote de stationnement vélo : effectif, distance au site le plus proche, engagement RSE visible. » |
| Mots-clés locaux | « Avec Supermetrics (planificateur de mots-clés Google Ads), donne le volume et le coût par clic de "parking vélo sécurisé", "garage vélo", "stationnement vélo électrique" à [ville]. » |
| Budget Meta | « Avec le planificateur de budget Meta de Supermetrics, estime la portée d'une campagne de 300 € sur 2 semaines dans un rayon de 1,5 km autour de [adresse]. » |
| Calendrier éditorial | « Avec `small-business:content-strategy`, construis le calendrier éditorial de février à avril 2027 pour Instagram, LinkedIn et le blog, selon la partie F de `docs/business/PLAN_ACQUISITION_MARKETING.md`. » |
| Affiche QR | « Avec `small-business:canva-creator`, crée une affiche A3 "Place vélo sécurisée — réservez ici" avec un emplacement pour le QR et le nom du site. » |
| Revue du lundi | « Lance `small-business:marketing-monday` avec les chiffres de la semaine (fichier joint) et propose 3 tests notés ICE. » |
| Charte de ton | « Avec `brand-voice:generate-guidelines`, rédige la charte de ton de BikeConciergerie à partir du one-pager et des pages `/pass` et `/employeurs`. » |

### Annexe 4 — Chiffres et sources

| Chiffre | Valeur | Source | État |
|---|---|---|---|
| Forfait mobilités durables | Exonéré jusqu'à **600 €/an** par salarié, **900 €** en cumul avec la prise en charge de l'abonnement de transport ; facultatif pour l'employeur, ouvert à tous les salariés s'il est mis en place | [Service-public Entreprendre](https://entreprendre.service-public.gouv.fr/actualites/A18926), [URSSAF via les-aides.fr](https://les-aides.fr/aide/V3VP3w/urssaf/forfait-mobilites-durables-prise-en-charge-des-frais-de-trajets.html) | Vérifié le 2026-12-09 — le one-pager (« 700 € ») est à corriger |
| Stationnement vélo obligatoire dans certains bâtiments | Articles L113-18 à L113-20 du Code de la construction et de l'habitation, décret n° 2022-930 du 25 juin 2022, arrêté du 30 juin 2022 ; bâtiments tertiaires, industriels, commerciaux ou de service public disposant d'au moins 10 places de stationnement automobile | [Légifrance](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000041563745), [Banque des territoires](https://www.banquedesterritoires.fr/securisation-des-velos-dans-les-parcs-de-stationnement-des-batiments-les-seuils-sont-fixes) | Cadre vérifié ; **nombre exact de places à lire dans l'arrêté** avant de le citer |
| Fichier national des cycles | Plus de 6,5 millions de vélos identifiés fin octobre 2024 ; 11,4 % des vélos volés identifiés retrouvés en 2024 | [Réponse ministérielle, Assemblée nationale](https://questions.assemblee-nationale.fr/dyn/17/questions/QANR5L17QE2452.pdf), [jechange.fr](https://www.jechange.fr/assurance/habitation/news/velo-marque-11-4-pourcent-retrouves-2024-6-5-millions-fichier-national) | Vérifié |
| Vols de vélos par an | 420 000 en 2024, +8 % (one-pager, « ministère de l'Intérieur 2024 ») | One-pager | **Non retrouvé** dans les publications du SSMSI consultées : sourcer précisément avant tout usage public |
| Cyclistes hebdomadaires | 16 M (24 % des Français) | One-pager (enquête pratique du vélo 2024) | À revérifier avant usage public |
| Vélos électriques vendus | 560 000 en 2024 | One-pager | À revérifier avant usage public |
| Prix public d'une place sécurisée | ~10 €/mois à Paris / Île-de-France | One-pager (tarifs Île-de-France Mobilités) | À revérifier avant usage public |

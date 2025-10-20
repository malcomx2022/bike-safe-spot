# État d'Implémentation des User Stories

## Vue d'ensemble

| Epic | Statut Global | Avancement |
|------|--------------|-----------|
| E1 - Auth & Onboarding | 🟡 Partiel | 60% |
| E2 - Découverte & Carte | 🟡 Partiel | 50% |
| E3 - Réservation | 🟡 Partiel | 70% |
| E4 - Paiement & Reçus | 🔴 Non commencé | 0% |
| E5 - Check-in/Check-out | 🟡 Partiel | 60% |
| E6 - Capacité & Dispo | 🔴 Non commencé | 10% |
| E7 - Reversements & Ledger | 🟢 Avancé | 75% |

---

## E1 — Auth & Onboarding (P0) 🟡 60%

### ✅ Implémenté

**Client - Inscription**
- ✅ Inscription via email/password
- ✅ Profil minimal (nom, email)
- ✅ Système de rôles (cyclist/owner/admin)
- ✅ Persistance de session
- ❌ Auth téléphone/OTP manquant
- ❌ Email-link manquant
- ❌ Acceptation RGPD/CGU formelle manquante

**Concierge - Création conciergerie**
- ✅ Formulaire complet (nom, adresse, coordonnées, photos, capacité)
- ✅ Horaires (tarif horaire/journalier)
- ✅ Validation des champs obligatoires
- ✅ Géolocalisation (latitude/longitude)
- ❌ Upload photos manquant
- ❌ Statut "En révision" manquant (actuellement directement actif)

**Admin - Validation**
- ❌ Interface d'approbation/rejet non implémentée
- ❌ Changement de statut manquant
- ❌ Logs d'audit manquants

### 🔧 À faire (P0)
1. Ajouter workflow de validation admin (statut: brouillon → en_révision → approuvé/rejeté)
2. Interface admin de gestion des conciergeries
3. Upload d'images (Supabase Storage)
4. Acceptation CGU/RGPD lors de l'inscription
5. Auth par téléphone (optionnel, après MVP)

---

## E2 — Découverte & Carte (P0) 🟡 50%

### ✅ Implémenté

**Visualisation**
- ✅ Carte Mapbox avec markers
- ✅ Vue liste des conciergeries
- ✅ Affichage tarifs
- ✅ Filtre par capacité (basique)

### ❌ Manquant

**Géolocalisation**
- ❌ Autorisation géolocalisation navigateur
- ❌ Centrage auto sur position utilisateur
- ❌ Fallback par ville si géoloc refusée

**Filtres avancés**
- ❌ Filtre par disponibilité temps réel
- ❌ Filtre par horaires d'ouverture
- ❌ Filtre sécurité (surveillance, casiers)
- ❌ Filtre couvert/extérieur

**Recherche**
- ❌ Recherche par adresse avec autocomplétion (Mapbox Geocoding)
- ❌ Tri par distance
- ❌ Tri par prix

### 🔧 À faire (P0)
1. Géolocalisation utilisateur + centrage carte
2. Recherche adresse avec autocomplete Mapbox
3. Filtres avancés (dispo, horaires, équipements)
4. Tri distance/prix

---

## E3 — Réservation (P0) 🟡 70%

### ✅ Implémenté

**Création réservation**
- ✅ Sélection dates début/fin
- ✅ Calcul prix automatique (horaire vs journalier)
- ✅ Demandes particulières
- ✅ Statut "pending"
- ✅ Validation créneaux

### ❌ Manquant

**Plans tarifaires**
- ❌ Plan horaire (actuellement implémenté)
- ❌ Plan hebdomadaire
- ❌ Plan mensuel

**Règles d'annulation**
- ❌ Configuration règles (24h gratuit, après → frais)
- ❌ Modal conditions avant paiement
- ❌ Horodatage consentement

**Validation capacité**
- ❌ Vérification capacité disponible en temps réel
- ❌ Refus si capacité dépassée

### 🔧 À faire (P0)
1. Système de plans tarifaires (hebdo/mensuel)
2. Configuration règles d'annulation
3. Vérification capacité disponible
4. Modal CGV avant paiement

---

## E4 — Paiement & Reçus (P0) 🔴 0%

### ❌ Tout à implémenter

**Paiement**
- ❌ Intégration Stripe Payment Intents
- ❌ Formulaire carte bancaire
- ❌ Gestion webhooks Stripe
- ❌ Changement statut après paiement réussi
- ❌ Mobile Money (hors scope Stripe standard)

**Reçus**
- ❌ Génération reçu PDF
- ❌ Envoi email automatique
- ❌ Détail TVA
- ❌ Affichage commission

**Configuration admin**
- ✅ Taux de commission configurable
- ❌ Frais fixes
- ❌ Versioning des commissions

### 🔧 À faire (P0)
1. **CRITIQUE**: Intégration Stripe complète
2. Génération factures PDF
3. Envoi emails automatiques (Resend)
4. Configuration frais fixes admin
5. Versioning configuration commissions

---

## E5 — Check-in / Check-out (P0) 🟡 60%

### ✅ Implémenté

**Check-in**
- ✅ Scan QR code propriétaire
- ✅ Saisie PIN propriétaire
- ✅ Génération QR/PIN automatique à la réservation
- ✅ Validation du code
- ✅ Changement statut "is_validated"
- ✅ Horodatage validation

### ❌ Manquant

**Check-out**
- ❌ Interface check-out
- ❌ Calcul surcoûts dépassement
- ❌ Nouvelle transaction si dû > 0
- ❌ Changement statut réservation "completed"

**Améliorations**
- ❌ Changement statut réservation "en_cours" au check-in
- ❌ Enregistrement concierge_id au check-in

### 🔧 À faire (P0)
1. Interface check-out (propriétaire + cycliste)
2. Calcul automatique surcoûts
3. Gestion paiement surcoûts
4. Workflow complet statuts (pending → confirmed → en_cours → completed)

---

## E6 — Capacité & Dispo (P0) 🔴 10%

### ✅ Implémenté

**Basique**
- ✅ Définition capacité maximale
- ✅ Toggle actif/inactif global

### ❌ Manquant

**Gestion temps réel**
- ❌ Calcul places disponibles par créneau
- ❌ Mise à jour en temps réel
- ❌ Blocage créneaux (maintenance, fermeture)

**Planning**
- ❌ Vue agenda pour propriétaires
- ❌ Export .ics
- ❌ Vue calendrier des réservations

**Audit**
- ❌ Trail des modifications
- ❌ Historique ouvertures/fermetures

### 🔧 À faire (P0)
1. Calcul places disponibles temps réel
2. Interface planning/agenda propriétaire
3. Système de blocage de créneaux
4. Export calendrier (.ics)

---

## E7 — Reversements & Ledger (P0) 🟢 75%

### ✅ Implémenté

**Ledger basique**
- ✅ Table `commissions` avec montants séparés
  - commission_amount (plateforme)
  - platform_amount (plateforme)
  - owner_payout_amount (net propriétaire)
- ✅ Calcul automatique selon taux
- ✅ Lien reservation_id

**Reversements admin**
- ✅ Tableau de bord des paiements en attente
- ✅ Marquage paiement effectué (unitaire)
- ✅ Paiement groupé
- ✅ Historique des reversements
- ✅ Filtres payé/en attente

**Consultation propriétaire**
- ✅ Vue solde total
- ✅ Vue montants en attente
- ✅ Vue montants payés
- ✅ Historique détaillé

### ❌ Manquant

**Ledger avancé**
- ❌ Écritures comptables détaillées par transaction
- ❌ Grand-livre exportable
- ❌ Réconciliation automatique

**Exports**
- ❌ Export CSV/Excel
- ❌ Bordereau de reversement PDF
- ❌ Justificatif PDF

**Automatisation**
- ❌ Déclenchement automatique (hebdo/mensuel)
- ❌ Statut "échoué" avec retry

### 🔧 À faire (P1)
1. Export CSV/Excel des reversements
2. Génération bordereaux PDF
3. Automatisation reversements périodiques
4. Gestion statuts échec/retry

---

## 📊 Priorisation Recommandée

### Phase 1 - MVP Fonctionnel (2-3 semaines)
1. **E4 - Paiement Stripe** (CRITIQUE)
   - Intégration Payment Intents
   - Webhooks
   - Changement statuts
2. **E1 - Workflow validation admin**
   - Statut en_révision
   - Interface approbation
3. **E5 - Check-out complet**
   - Interface
   - Surcoûts
   - Statuts
4. **E6 - Capacité temps réel**
   - Calcul disponibilité
   - Blocage réservations

### Phase 2 - Expérience Utilisateur (2 semaines)
1. **E2 - Géolocalisation & Filtres**
   - Géoloc navigateur
   - Recherche adresse
   - Filtres avancés
2. **E4 - Reçus**
   - PDF
   - Emails
3. **E3 - Plans tarifaires**
   - Hebdo/mensuel
   - Règles annulation

### Phase 3 - Outils Gestion (1-2 semaines)
1. **E6 - Planning**
   - Agenda propriétaire
   - Export .ics
2. **E7 - Exports**
   - CSV/Excel
   - Bordereaux PDF
3. **E1 - Upload photos**
   - Supabase Storage
   - Galerie photos

---

## 🚨 Bloqueurs Critiques

1. **Pas de paiement = pas de réservations confirmées**
   → E4 est BLOQUANT pour la mise en production

2. **Pas de validation admin = risque qualité**
   → E1 workflow est IMPORTANT pour le contrôle

3. **Pas de capacité temps réel = surréservation**
   → E6 calcul dispo est IMPORTANT

4. **Pas de check-out = revenus perdus sur surcoûts**
   → E5 est IMPORTANT pour monétisation

---

## 📈 Couverture Fonctionnelle Globale

| Catégorie | Couverture |
|-----------|-----------|
| Auth & Profils | 60% |
| Découverte | 50% |
| Réservation | 70% |
| Paiement | 0% |
| Opérations | 40% |
| Finance | 75% |
| **TOTAL** | **49%** |

---

## 🎯 Objectifs MVP

Pour un MVP déployable, il faut **AU MINIMUM** :
- ✅ Auth email ✓
- ✅ Création conciergeries ✓
- ✅ Carte & liste ✓
- ✅ Réservation basique ✓
- ❌ **Paiement Stripe** ← CRITIQUE
- ✅ Check-in QR/PIN ✓
- ❌ **Check-out avec surcoûts** ← IMPORTANT
- ❌ **Capacité temps réel** ← IMPORTANT
- ✅ Reversements admin ✓

**Statut MVP : 6/9 (67%)** - Manque 3 features critiques

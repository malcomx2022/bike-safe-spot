# Rôles & Permissions - État d'implémentation

## 🚴 Client (Cyclist)

### ✅ Fonctionnalités implémentées
- Créer un compte (email/password)
- Chercher des conciergeries sur la carte
- Filtrer par capacité
- Réserver une conciergerie
- Voir ses réservations
- Annuler une réservation (si statut = "pending")
- Obtenir un QR code et code PIN pour le check-in
- Voir le statut de paiement

### 🔄 Fonctionnalités à développer
- **Paiement** : Intégration Stripe complète
- **Check-out** : Système de validation de départ
- **Reçus** : Génération et téléchargement de factures
- **Notation** : Système d'évaluation des conciergeries (notes + commentaires)
- **Historique** : Consultation des réservations passées avec détails

---

## 🏪 Concierge (Owner)

### ✅ Fonctionnalités implémentées
- Validation check-in via code PIN
- Validation check-in via QR code
- Consulter ses revenus (commissions déduites)
- Voir l'historique des paiements (en attente / payés)

### 🔄 Fonctionnalités à développer
- **Gestion de profil** : 
  - Créer/modifier sa conciergerie
  - Définir capacité maximale
  - Configurer horaires d'ouverture/fermeture
  - Ajouter photos et descriptions
  - Gérer les équipements/amenities
- **Disponibilité** :
  - Voir les places disponibles en temps réel
  - Bloquer des créneaux horaires
- **Réservations** :
  - Tableau de bord des réservations (en cours, à venir, passées)
  - Filtrer par statut/date
- **Check-out** : Valider le départ des cyclistes
- **Litiges** : Interface pour signaler/gérer les problèmes basiques

---

## 👨‍💼 Administrateur (Admin)

### ✅ Fonctionnalités implémentées
- Gestion des commissions :
  - Configurer le taux de commission global
  - Voir toutes les commissions
  - Historique des transactions
- Reversements (Payouts) :
  - Tableau de bord des paiements en attente
  - Marquer les paiements comme effectués (unitaire ou groupé)
  - Historique des reversements
  - Statistiques des revenus plateforme

### 🔄 Fonctionnalités à développer
- **Gestion utilisateurs** :
  - Liste de tous les utilisateurs
  - Activer/désactiver des comptes
  - Modifier les rôles
  - Voir l'activité utilisateur
- **Gestion conciergeries** :
  - Approuver/rejeter les nouvelles conciergeries
  - Modifier/supprimer des conciergeries
  - Désactiver temporairement
  - Gestion des signalements
- **Gestion tarifs** :
  - Configurer tarifs horaires/journaliers par défaut
  - Promotions et réductions
  - Tarifs saisonniers
- **Litiges** :
  - Interface de gestion des litiges
  - Arbitrage entre cyclistes et propriétaires
  - Remboursements
- **Reporting** :
  - Statistiques d'utilisation (réservations, revenus)
  - Graphiques de performance
  - Export de données
  - KPIs de la plateforme
- **Configuration paiement** :
  - Paramètres Stripe
  - Gestion des méthodes de paiement acceptées
- **CMS** :
  - Gestion des CGU (Conditions Générales d'Utilisation)
  - Politique de confidentialité
  - Grille tarifaire publique
  - Pages d'aide/FAQ

---

## 📊 Tables de base de données existantes

| Table | Description | RLS activé |
|-------|-------------|-----------|
| `profiles` | Profils utilisateurs | ✅ |
| `user_roles` | Rôles des utilisateurs | ✅ |
| `concierge_services` | Conciergeries | ✅ |
| `reservations` | Réservations | ✅ |
| `validation_codes` | Codes QR/PIN | ✅ |
| `commissions` | Commissions/Revenus | ✅ |
| `commission_settings` | Configuration des taux | ✅ |

---

## 🔐 Sécurité

### Implémenté
- Row Level Security (RLS) sur toutes les tables
- Fonctions SECURITY DEFINER pour vérification de rôles
- Validation des entrées (zod) pour codes PIN
- Tokens d'authentification Supabase
- Politique d'accès par rôle

### À renforcer
- Validation des entrées sur tous les formulaires
- Rate limiting sur les APIs sensibles
- Logs d'audit pour actions admin
- 2FA optionnelle pour admins
- Gestion des sessions expirées

---

## 🚀 Routes implémentées

### Public
- `/` - Page d'accueil avec carte
- `/auth` - Connexion/Inscription
- `/auth/admin` - Connexion admin

### Cyclist
- `/reservations` - Liste des réservations
- `/reservation/:id/qr` - QR code et PIN

### Owner
- `/owner/validation` - Validation check-in
- `/owner/commissions` - Revenus et paiements

### Admin
- `/admin/commissions` - Gestion commissions
- `/admin/payouts` - Tableau de bord reversements

---

## 📝 Prochaines priorités suggérées

1. **Intégration Stripe** (paiements)
2. **Gestion de profil propriétaire** (CRUD conciergeries)
3. **Système de notation** (reviews)
4. **Dashboard admin utilisateurs**
5. **Système de litiges**
6. **Reporting & analytics**

// Response DTOs for the snake_case API contract (see server/src/serializers.ts).
// These replace the pervasive `any` at the network boundary with real shapes.

export interface ProfileDTO {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  stripe_account_id?: string | null;
  payouts_enabled?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConciergeDTO {
  id: string;
  /** Hôte et admin seulement (lot G) : absent de la fiche publique. */
  owner_id?: string;
  /** Lot AL (D3) : qualité de l'hôte (liste et détail publics) ; `null` tant qu'il ne l'a pas déclarée. */
  host_status?: HostStatus | null;
  name: string;
  description: string | null;
  address: string;
  city: string;
  postal_code: string;
  latitude: number | null;
  longitude: number | null;
  hourly_rate: number;
  daily_rate: number;
  weekly_rate: number | null;
  monthly_rate: number | null;
  cancellation_cutoff_hours: number;
  cancellation_fee_rate: number;
  capacity: number;
  available_capacity: number;
  amenities: string[];
  images: string[];
  is_active: boolean;
  approval_status: string;
  approved_at: string | null;
  /** Hôte et admin seulement (lot G). */
  approved_by?: string | null;
  rejection_reason?: string | null;
  /** Suspension des nouvelles réservations (annulations répétées, § 7.3). */
  suspended_until?: string | null;
  /** Hôte et admin seulement : procédure ouverte, motifs. */
  sanction_notice_at?: string | null;
  sanction_notice_reason?: string | null;
  suspension_reason?: string | null;
  created_at: string;
  updated_at: string;
  /** Liste publique seulement : note moyenne (1 décimale, null sans avis) et nombre d'avis. */
  average_rating?: number | null;
  review_count?: number;
}

/**
 * Une conciergerie vue par la file de validation admin : le DTO public plus son
 * propriétaire. La page lisait déjà `profiles.full_name` — via un `as unknown as`
 * qui masquait le fait qu'aucune route ne l'envoyait, d'où l'écran blanc.
 */
export interface AdminConciergeDTO extends ConciergeDTO {
  profiles: { id: string; email: string; full_name: string | null; phone: string | null } | null;
  /** Fiche fermée (hôte effacé, suppression avec historique) : plus aucune décision possible (410). */
  deleted_at?: string | null;
}

export interface AdminConciergesDTO {
  concierges: AdminConciergeDTO[];
  total: number;
  limit: number;
  offset: number;
  /** Compteurs par statut sur toute la table, indépendants du filtre affiché (Lot AI : fiches
   * fermées à part, dans `closed`). */
  counts: { pending: number; approved: number; rejected: number; closed?: number };
}

export interface ReservationDTO {
  id: string;
  cyclist_id: string;
  concierge_id: string;
  start_date: string;
  end_date: string;
  total_amount: number;
  /**
   * Lot I : ce qui reste payé après les remboursements (geste, litige) — base de la pénalité
   * de l'hôte qui annule. Absent des réponses qui ne joignent pas la vente.
   */
  acquired_amount?: number | null;
  /** Lot F : conditions figées à la réservation (tarifs, politique d'annulation). */
  booked_hourly_rate?: number;
  booked_daily_rate?: number;
  booked_cancellation_cutoff_hours?: number;
  booked_cancellation_fee_rate?: number;
  status: string;
  payment_status: string;
  payment_intent_id: string | null;
  special_requests: string | null;
  /** Renseigné quand la réservation est une période de pass. */
  pass_id?: string | null;
  /** `owner` : annulée par l'hôte, ou clôturée en non-présentation. */
  cancelled_by?: string | null;
  /** Motif saisi par l'hôte, ou `no_show`. */
  cancellation_reason?: string | null;
  no_show_at?: string | null;
  /** Une photo du constat est conservée (privée, purgée après 30 jours). */
  no_show_photo?: boolean;
  no_show_photo_at?: string | null;
  /** Tentatives de contact tracées par l'hôte avant un constat de non-présentation (P1-11). */
  no_show_contacts?: number;
  /** Dépassement constaté au check-out : information, non inclus dans `total_amount`. */
  overstay_amount?: number | null;
  overstay_hours?: number | null;
  /**
   * `pending` : dû par le cycliste ; `paid` : encaissé ; `partially_refunded` / `refunded` :
   * encaissé puis remboursé (en partie / en totalité) ; `waived` : abandonné ; absent : rien à régler.
   */
  overstay_status?: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'waived' | null;
  overstay_paid_at?: string | null;
  /** Moment où le dépassement est devenu dû (check-out) : point de départ des relances. */
  overstay_due_at?: string | null;
  /** Relances automatiques déjà envoyées (0, 1 ou 2). */
  overstay_reminders?: number;
  /** Mise en demeure annonçant la restriction des nouvelles réservations (8 jours après). */
  overstay_formal_notice_at?: string | null;
  /** Admin : restriction active, suivi manuel (≥ 50 €). */
  overstay_restricted?: boolean;
  manual_follow_up?: boolean;
  created_at: string;
  updated_at: string;
  /**
   * Heure limite de paiement d'une réservation en attente : passé ce délai, le serveur
   * l'annule et libère la place. Absent une fois payée ou annulée ; null si l'expiration
   * est désactivée.
   */
  expires_at?: string | null;
  concierge_services?: ConciergeDTO;
  profiles?: ProfileDTO;
  /**
   * Un avis a-t-il déjà été déposé ? Joint aux réservations pour éviter un appel
   * `/reviews/can-review` par ligne. Absent des réponses qui ne joignent pas la
   * relation (annulation, paiement…).
   */
  has_review?: boolean;
  // Present on cancel responses.
  refund_amount?: number;
  cancellation_fee?: number;
}

export interface CommissionDTO {
  id: string;
  reservation_id: string;
  /** `overstay` : vente du dépassement de cette réservation (paiement séparé). */
  kind?: 'booking' | 'overstay';
  owner_id: string;
  commission_amount: number;
  platform_amount: number;
  owner_payout_amount: number;
  commission_rate: number;
  fixed_fee: number;
  status: string;
  paid_at: string | null;
  payout_id: string | null;
  created_at: string;
  reservations?: ReservationDTO;
  /** Renseigné pour le scope `admin` : évite un appel profil par commission. */
  owner_profile?: { id: string; full_name: string | null; email: string | null };
  /** Référence du lot de reversement qui porte cette commission, le cas échéant. */
  payout_reference?: string;
}

/**
 * Les commissions du propriétaire connecté, bornées et totalisées côté serveur.
 * L'écran totalisait côté client sur la liste complète, remboursements compris.
 */
export interface OwnerCommissionsDTO {
  commissions: CommissionDTO[];
  total: number;
  limit: number;
  offset: number;
  /** Sur la période affichée, indépendamment du filtre de statut. */
  /**
   * Lot AI : `pending` = `payable` (prestation rendue, versée au prochain lot) + `upcoming`
   * (versée après la fin du créneau, lot AC) ; `on_hold` = gelée par une contestation bancaire,
   * comptée dans `earned`. Optionnels : un serveur plus ancien ne les sert pas.
   */
  totals: {
    earned: number;
    pending: number;
    payable?: number;
    upcoming?: number;
    on_hold?: number;
    paid: number;
    refunded: number;
  };
  counts: {
    all: number;
    pending: number;
    payable?: number;
    upcoming?: number;
    on_hold?: number;
    paid: number;
    refunded: number;
  };
}

/** Lot C — commissions de toute la plateforme (admin), paginées et totalisées en base. */
export interface AdminCommissionsDTO extends OwnerCommissionsDTO {
  totals: OwnerCommissionsDTO['totals'] & {
    /** Recette plateforme, commissions remboursées exclues (même règle que /admin/stats). */
    platform_revenue: number;
  };
}

export interface PayoutDTO {
  id: string;
  reference: string;
  owner_id: string;
  amount: number;
  commission_count: number;
  status: string;
  period_start: string | null;
  period_end: string | null;
  attempts: number;
  failure_reason: string | null;
  /** Pénalités d'annulation compensées sur ce lot : `amount` est le net viré. */
  penalty_amount?: number;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
  owner_profile?: ProfileDTO;
  commissions?: CommissionDTO[];
}

export interface CommissionSettingsDTO {
  id: string;
  commission_rate: number;
  fixed_fee: number;
  description: string | null;
  is_active: boolean;
  /** Lot AL (P2B) : une hausse prend effet 15 jours au moins après son annonce aux hôtes. */
  effective_from?: string;
  cancelled_at?: string | null;
  status?: 'in_force' | 'scheduled' | 'cancelled' | 'superseded';
  /** `GET /commission-settings` : hausse programmée à venir, ou `null`. */
  scheduled?: CommissionSettingsDTO | null;
  /** `POST /commission-settings` : hôtes prévenus par email d'une hausse. */
  hosts_notified?: number;
  created_at: string;
}

/** Lot AL : hausse programmée du barème de pénalité de l'hôte. */
export interface ScheduledHostPenaltyDTO {
  host_cancel_penalty_rate: number;
  host_cancel_penalty_min: number;
  host_cancel_penalty_max: number;
  effective_from: string;
}

/** Lot AL (D3) : qualité de l'hôte ; seule donnée de l'hôte servie au public. */
export type HostStatus = 'professional' | 'individual';

/** Lot AL : déclaration de l'hôte (DAC7), jamais publique. */
export interface HostInfoDTO {
  host_status: HostStatus | null;
  legal_name: string | null;
  siret: string | null;
  vat_number: string | null;
  birth_date: string | null;
  tax_address: string | null;
  tax_id: string | null;
  updated_at: string | null;
  complete: boolean;
}

export type HostInfoInput =
  | { host_status: 'professional'; legal_name: string; siret: string; vat_number?: string; tax_address: string }
  | { host_status: 'individual'; birth_date: string; tax_address: string; tax_id: string };

/** Lot AL (D1) : attestation d'assurance de l'hôte (le fichier n'a jamais d'URL). */
export interface InsuranceCertificateDTO {
  id: string;
  insurer: string;
  policy_number: string;
  valid_until: string;
  status: 'pending' | 'accepted' | 'rejected';
  rejection_reason: string | null;
  reviewed_at: string | null;
  has_file: boolean;
  created_at: string;
  /** File admin seulement. */
  owner_id?: string;
  owner_email?: string;
  owner_name?: string | null;
  host_info?: HostInfoDTO;
}

export interface InsuranceQueueDTO {
  certificates: InsuranceCertificateDTO[];
  total: number;
  limit: number;
  offset: number;
  counts: Partial<Record<InsuranceCertificateDTO['status'], number>>;
}

/** Lot AL (DSA art. 16) : signalement d'une fiche ou d'un avis. */
export type ReportTargetType = 'concierge' | 'review';
export type ReportCategory = 'illegal' | 'fraud' | 'misleading' | 'offensive' | 'personal_data' | 'other';
export type ReportStatus = 'open' | 'actioned' | 'dismissed';

export interface ContentReportDTO {
  id: string;
  target_type: ReportTargetType;
  target_id: string;
  category: ReportCategory;
  description: string;
  status: ReportStatus;
  decision: string | null;
  decided_at: string | null;
  created_at: string;
  /** File admin : signalé depuis un compte (jamais l'adresse) et résumé de la cible. */
  from_account?: boolean;
  target?: { name?: string; closed?: boolean; comment?: string | null; rating?: number; concierge_id?: string } | null;
}

export interface ContentReportsPageDTO {
  reports: ContentReportDTO[];
  total: number;
  limit: number;
  offset: number;
  counts: Partial<Record<ReportStatus, number>>;
}

/** Réglages plateforme publics (GET /api/config). */
export interface PlatformSettingsDTO {
  passes_enabled: boolean;
  hourly_enabled: boolean;
  suggested_monthly_rate: number;
  suggested_daily_rate: number;
  employer_per_employee_price: number;
  employer_min_employees: number;
  /** Pénalité de l'hôte qui annule une réservation payée : taux (0 à 1), minimum et plafond en euros. */
  host_cancel_penalty_rate: number;
  host_cancel_penalty_min: number;
  host_cancel_penalty_max: number;
  /** Lot AK (D7) : médiateur de la consommation ; chaînes vides tant qu'il n'est pas choisi. */
  mediator_name: string;
  mediator_url: string;
  mediator_address: string;
  /** Lot AL (P2B) : hausse du barème annoncée aux hôtes, à venir ; `null` sinon. */
  host_cancel_penalty_scheduled?: ScheduledHostPenaltyDTO | null;
}

/** `GET /penalties` (Lot H) : une page, et le reste dû de tout le périmètre. */
export interface HostPenaltiesPageDTO {
  penalties: HostPenaltyDTO[];
  total: number;
  limit: number;
  offset: number;
  due_total: number;
}

/** Pénalité d'un hôte qui a annulé une réservation payée, compensée sur un versement. */
export interface HostPenaltyDTO {
  id: string;
  owner_id: string;
  reservation_id: string;
  amount: number;
  status: 'pending' | 'settled' | 'waived';
  payout_id: string | null;
  payout_reference?: string;
  /** Part rattachée au lot en attente `payout_id` (0 hors lot). */
  offset_amount?: number;
  /** Déjà compensé sur des versements effectués, et reste à recouvrer (0 si soldée ou remise). */
  recovered_amount?: number;
  remaining_amount?: number;
  /** Parts compensées, une par versement effectué. */
  offsets?: { amount: number; payout_reference: string | null; created_at: string }[];
  settled_at: string | null;
  waived_at: string | null;
  waive_reason: string | null;
  /** Recouvrement (§ 7.2) : facture, échéance, mise en demeure, paiement direct. */
  invoiced_at?: string | null;
  due_at?: string | null;
  formal_notice_at?: string | null;
  paid_at?: string | null;
  paid_amount?: number | null;
  /** Admin : plus de 150 € impayés après mise en demeure. */
  injunction_eligible?: boolean;
  created_at: string;
  reservation_start?: string;
  reservation_amount?: number;
  concierge_name?: string;
  owner_profile?: ProfileDTO;
}

export type EmployerLeadStatus = 'new' | 'contacted' | 'qualified' | 'lost';

/** Pass en abonnement (lot B3) du cycliste connecté. */
export type PassStatus = 'pending' | 'active' | 'past_due' | 'cancelled' | 'expired';
export interface PassDTO {
  id: string;
  status: PassStatus;
  auto_renew: boolean;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string | null;
  /** Lot Z : accès coupé sur incident (le pass ne sert plus à entrer). */
  access_revoked?: boolean;
  plan: { code: string; name: string; duration_days: number };
  concierge_services: { id: string; name: string; address: string; city: string } | null;
  /** Lot AM : rétractation (14 jours) et résiliation L215-1. */
  withdrawal?: PassWithdrawalDTO;
}
export interface PassWithdrawalDTO {
  /** Fin du délai de rétractation (souscription + 14 jours). */
  ends_at: string | null;
  /** Démarrage immédiat demandé à la souscription (la part écoulée est alors due). */
  immediate_start: boolean;
  withdrawn_at: string | null;
  kind: 'withdrawal' | 'termination' | null;
  /** Ce que le bouton propose maintenant ; null : rien. */
  available: 'withdrawal' | 'termination' | null;
}
export interface PassWithdrawalResult {
  pass: PassDTO;
  kind: 'withdrawal' | 'termination';
  refunded: number;
  retained: number;
}
/** Réponse de souscription : `client_secret` nul en mode mock (pass déjà actif). */
export interface PassSubscription {
  pass: PassDTO;
  client_secret: string | null;
  publishable_key: string | null;
  amount: number;
}

/** Accès par pass (lot C2) : jeton signé à présenter suivi du code TOTP, et secret de ce code. */
export interface PassCredentialDTO {
  pass_id: string;
  site_id: string;
  token: string;
  /** Secret TOTP du pass (base64url) : reste sur l'appareil du cycliste. */
  pin_secret: string;
  expires_at: string;
  step_seconds: number;
  digits: number;
}
/** Paquet de l'appareil de contrôle pour vérifier sans réseau (à rafraîchir avant `refresh_before`). */
export interface OfflineBundleDTO {
  site_id: string;
  kid: string;
  public_key: string;
  site_pin_key: string;
  /** Lot K : version de la clé PIN (renouvelée à chaque départ du personnel du site). */
  pin_key_version?: number;
  step_seconds: number;
  digits: number;
  passes: { id: string; starts_at: string | null; ends_at: string | null }[];
  revoked: string[];
  generated_at: string;
  refresh_before: string;
}
export interface AccessVerifyResult {
  granted: true;
  entry_id: string;
  pass_id: string;
  method: 'qr' | 'pin';
  offline: boolean;
  occurred_at: string;
  pass_ends_at: string | null;
}

/** Organisation B2B (lot B2) : opérateur multi-sites ou employeur. */
export type OrganizationType = 'operator' | 'employer';
export type OrganizationStatus = 'pending' | 'active' | 'suspended';
export interface OrganizationDTO {
  id: string;
  name: string;
  type: OrganizationType;
  siret: string | null;
  vat_number: string | null;
  billing_email: string | null;
  status: OrganizationStatus;
  created_at: string;
  updated_at: string;
}
/** Mon appartenance : l'organisation et mon rôle (owner | manager | staff | billing). */
export interface MyOrganizationDTO extends OrganizationDTO {
  role: string;
}

/** Lot B — invitation reçue à rejoindre une organisation (adressée à l'email du compte). */
export interface ReceivedInvitationDTO {
  id: string;
  /** Lot S : null tant que l'adresse du compte n'est pas vérifiée (organisation masquée). */
  org_name: string | null;
  org_type: 'operator' | 'employer';
  role: string;
  created_at: string;
  expires_at: string;
}

export interface MyInvitationsDTO {
  /** L'acceptation exige une adresse vérifiée (sinon 403). */
  email_verified: boolean;
  invitations: ReceivedInvitationDTO[];
}

/** Console opérateur (lot C1) : indicateurs consolidés, sur les 30 derniers jours pour l'argent. */
export interface OperatorOverviewDTO {
  organization: MyOrganizationDTO;
  site_count: number;
  capacity: number;
  occupied: number;
  active_passes: number;
  open_disputes: number;
  revenue_days: number;
  revenue_net: number;
  revenue_gross: number;
  payout_due: number;
}
export interface OperatorSiteRowDTO {
  id: string;
  name: string;
  address: string;
  city: string;
  capacity: number;
  is_active: boolean;
  approval_status: string;
  occupied: number;
  active_passes: number;
  revenue_net: number;
}
export interface OperatorSitesPageDTO {
  total: number;
  limit: number;
  offset: number;
  sites: OperatorSiteRowDTO[];
}
export interface OperatorSiteDetailDTO {
  id: string;
  name: string;
  address: string;
  city: string;
  postal_code: string;
  capacity: number;
  is_active: boolean;
  approval_status: string;
  rates: { hourly: number; daily: number; weekly: number | null; monthly: number | null };
  cancellation: { cutoff_hours: number; fee_rate: number };
  occupied: number;
  active_passes: number;
  open_disputes: number;
  upcoming_reservations: number;
  revenue_days: number;
  revenue_net: number;
  /** Null pour staff / billing : l'équipe est réservée à ceux qui la gèrent. */
  team: { user_id: string; full_name: string | null; email: string; role: string }[] | null;
}

/** Vue admin : avec le nombre de membres et de sites rattachés. */
export interface AdminOrganizationDTO extends OrganizationDTO {
  member_count: number;
  site_count: number;
}

/** Prospect employeur (admin uniquement). */
export interface EmployerLeadDTO {
  id: string;
  company: string;
  siret: string | null;
  contact_name: string;
  email: string;
  phone: string | null;
  employees: number;
  sites: string | null;
  message: string | null;
  status: EmployerLeadStatus;
  source: string;
  created_at: string;
  updated_at: string;
}

/** Funnel hôtes (/devenir-hote) : mêmes clés que `server/src/routes/hostLeads.ts`. */
export type HostBusinessType = 'hotel' | 'shop' | 'cafe' | 'bike_shop' | 'parking' | 'building' | 'other';
export type HostLeadStatus = 'new' | 'contacted' | 'meeting' | 'signed_up' | 'lost';

export interface HostLeadDTO {
  id: string;
  business_name: string;
  business_type: HostBusinessType;
  contact_name: string;
  email: string;
  phone: string | null;
  address: string | null;
  spots: number;
  message: string | null;
  status: HostLeadStatus;
  source: string;
  created_at: string;
  updated_at: string;
}

/** Demande envoyée par le formulaire public /devenir-hote. */
export interface HostLeadInput {
  business_name: string;
  business_type: HostBusinessType;
  contact_name: string;
  email: string;
  phone?: string;
  address?: string;
  spots: number;
  message?: string;
  source?: string;
  website?: string;
}

/** Demande envoyée par le formulaire public /employeurs. */
export interface EmployerLeadInput {
  company: string;
  siret?: string;
  contact_name: string;
  email: string;
  phone?: string;
  employees: number;
  sites?: string;
  message?: string;
  /** Canal d'arrivée `source/medium/campaign` (UTM, lot H2) ; absent ⇒ `landing` côté serveur. */
  source?: string;
  /** Pot de miel : laissé vide par un humain. */
  website?: string;
}

export interface BlockDTO {
  id: string;
  concierge_id: string;
  start_date: string;
  end_date: string;
  spots: number;
  reason: string | null;
  created_by: string;
  created_at: string;
}

/** Page de `GET /disputes` ; `counts` porte sur toute la portée (onglets). */
export interface DisputesPageDTO {
  disputes: DisputeDTO[];
  total: number;
  limit: number;
  offset: number;
  counts: { open: number; closed: number };
}

export type DisputeStatusFilter = 'open' | 'closed' | 'resolved' | 'rejected';

export interface DisputeDTO {
  id: string;
  reservation_id: string;
  cyclist_id: string;
  reason: string;
  status: string;
  resolution: string | null;
  refund_amount: number | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  reservations?: ReservationDTO;
  cyclist_profile?: ProfileDTO;
}

export interface ReviewDTO {
  id: string;
  concierge_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  updated_at: string;
  cyclist_name?: string;
  /** Lot N : l'avis du lecteur connecté. Ni email ni identifiant du cycliste : la liste est publique. */
  is_mine: boolean;
}

export interface ValidationCodeDTO {
  id: string;
  reservation_id: string;
  qr_code: string;
  pin_code: string;
  is_validated: boolean;
  validated_at: string | null;
  validated_by: string | null;
  created_at: string;
  reservations?: ReservationDTO;
}

export interface AdminUserDTO extends ProfileDTO {
  role: string;
  is_active: boolean;
  /** Date d'effacement RGPD : le compte est anonymisé et ne doit plus être piloté. */
  deleted_at: string | null;
  email_verified: boolean;
  mfa_enabled: boolean;
}

/** Lot C — comptes de la console admin, paginés, recherche et filtre de rôle côté serveur. */
export interface AdminUsersPageDTO {
  users: AdminUserDTO[];
  total: number;
  limit: number;
  offset: number;
  /** Comptes non effacés de toute la plateforme (indépendant du filtre). */
  active: number;
}

/** Lot C — lots de reversement paginés ; `due_*` : lots en attente ou en échec, tout le périmètre. */
/** Lot AB : virement Stripe d'un lot inconnu de la base (restauration) — bloque les nouveaux lots. */
export interface UnknownTransferDTO {
  id: string;
  payout_ref: string;
  amount: number;
  created_at: string;
}

export interface PayoutsPageDTO {
  payouts: PayoutDTO[];
  total: number;
  limit: number;
  offset: number;
  due_total: number;
  due_count: number;
}

export interface AdminStatsDTO {
  users: number;
  concierges: number;
  pending: number;
  reservations: number;
  revenue: number;
  commission: number;
}

export interface AuditLogDTO {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  /** Le journal couvre aussi les actions propriétaires et l'authentification. */
  actor_role: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
}

export interface AuditLogsDTO {
  logs: AuditLogDTO[];
  total: number;
  limit: number;
  offset: number;
  /** Plafond de l'export CSV : au-delà, l'export est tronqué et la page le dit. */
  export_limit: number;
}

export interface LedgerEntryDTO {
  id: string;
  occurred_at: string;
  entry_type: string;
  account: string;
  amount: number;
  reference: string;
  description: string;
  reservation_id: string | null;
  payout_id: string | null;
}

export interface LedgerDTO {
  entries: LedgerEntryDTO[];
  total: number;
  limit: number;
  offset: number;
  /** Soldes par compte, bornés au filtre affiché. */
  balances: Record<string, number>;
  balances_scope: 'all' | 'filtered';
  /**
   * Contrôle de réconciliation. Insensible aux filtres type/compte à dessein :
   * un sous-ensemble ainsi filtré ne s'équilibre pas par construction.
   */
  reconciled: boolean;
  net_in: number;
  accounted: number;
  reconciliation_scope: 'all' | 'range';
}

/** Écart entre nos écritures et Stripe (`GET /admin/reconciliation/stripe`). */
export interface StripeDiscrepancyDTO {
  kind: 'payment' | 'refund' | 'overstay_payment' | 'overstay_refund' | 'penalty_payment' | 'pass_payment' | 'pass_refund' | 'transfer' | 'missing';
  target_type: 'reservation' | 'host_penalty' | 'payout';
  target_id: string;
  stripe_id: string;
  /** Montant selon nos écritures. */
  expected: number;
  /** Montant selon Stripe (null : objet introuvable ou illisible). */
  actual: number | null;
  message: string;
}

export interface StripeReconciliationDTO {
  /** `mock` : pas de clé Stripe, rien à rapprocher. */
  mode: 'stripe' | 'mock';
  from: string;
  to: string;
  checked: { payments: number; overstays: number; penalties: number; passes: number; transfers: number };
  discrepancies: StripeDiscrepancyDTO[];
  /** Fenêtre non parcourue en entier (plafond d'objets atteint). */
  truncated: boolean;
}

/** active : service réel ; test : clé de test ; mock : simulé ; disabled : non configuré ou coupé. */
export type IntegrationStatus = 'active' | 'test' | 'mock' | 'disabled';

export interface IntegrationDTO {
  id: string;
  label: string;
  status: IntegrationStatus;
  details: string[];
  testable: boolean;
}

export interface ReadinessItemDTO {
  id: string;
  label: string;
  /** true : le serveur refuserait de démarrer en production sans lui. */
  required: boolean;
  ok: boolean;
  hint: string;
}

/** Page Intégrations (admin) : jamais la valeur d'un secret, seulement l'état. */
export interface IntegrationsDTO {
  environment: string;
  services: IntegrationDTO[];
  readiness: ReadinessItemDTO[];
}

export interface IntegrationProbeDTO {
  ok: boolean;
  message: string;
  duration_ms: number;
}

export interface AdminReportDTO {
  months: number;
  /** Début de la fenêtre (1er du mois, UTC) : toutes les valeurs y sont bornées. */
  period_start: string;
  monthly: { month: string; gmv: number; commission: number; payouts: number; reservations: number }[];
  reservations_by_status: Record<string, number>;
  disputes_by_status: Record<string, number>;
  top_concierges: { concierge_id: string; name: string; revenue: number }[];
  totals: {
    gmv: number;
    commission: number;
    owner_net: number;
    paid_out: number;
    refunded_count: number;
  };
}

export interface OwnerStats {
  months: number;
  /** Début de la fenêtre : `totals`, séries et répartitions y sont bornés. */
  period_start: string;
  monthly: { month: string; revenue: number; reservations: number }[];
  reservations_by_status: Record<string, number>;
  /** `revenue` = net propriétaire ; `gross` = encaissé auprès des cyclistes. */
  per_concierge: { concierge_id: string; name: string; revenue: number; gross: number }[];
  upcoming_count: number;
  next_reservations: {
    concierge_id: string;
    concierge_name: string;
    start_date: string;
    status: string;
  }[];
  totals: {
    concierges: number;
    reservations_total: number;
    gmv: number;
    net_earned: number;
    paid_out: number;
    refunded: number;
    /** Lot AI : part de `net_earned` gelée par une contestation bancaire (absent d'un ancien serveur). */
    on_hold?: number;
  };
  /** Hors fenêtre : ce qui est dû aujourd'hui, quelle que soit la période. */
  balance: { pending_payout: number };
}

/** Filtre de `GET /admin/overstays`. */
export type OverstayListStatus = 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'waived';

/** Site suivi pour annulations répétées (GET /admin/sanctions). */
export interface SanctionSiteDTO extends ConciergeDTO {
  profiles?: ProfileDTO;
  cancellations: number;
  owner_accepted_terms: boolean;
  suspensions_12_months: number;
}

/** P1-11 — tentative de joindre le cycliste avant un constat de non-présentation. */
export type ContactChannel = 'email' | 'sms' | 'phone';
export interface ContactAttemptDTO {
  id: string;
  channel: ContactChannel;
  note: string | null;
  created_at: string;
}

/** `GET /reservations/counts` (Lot H) : totaux en base, mêmes filtres que la liste plafonnée. */
export interface ReservationCountsDTO {
  total: number;
  by_status: Partial<Record<string, number>>;
  /** Plafond de `GET /reservations` : au-delà, la liste est tronquée. */
  limit: number;
}

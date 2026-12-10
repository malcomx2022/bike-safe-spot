// Convert Prisma (camelCase, Decimal, Date) records into the snake_case JSON
// shape the React frontend already expects — keeping the former Supabase/PostgREST
// response contract intact so the client needs minimal changes.
import { Prisma, type EmployerLead, type HostLead, type Organization } from '@prisma/client';
import { primaryRole } from './auth/roles.js';
import { pendingExpiresAt } from './reservationExpiry.js';
import { withdrawalEndsAt, withdrawalMode } from './passWithdrawalRules.js';

type Dec = Prisma.Decimal | number | null | undefined;

function num(value: Dec): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : Number(value);
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

/** Pass d'un cycliste (lot B3), avec sa formule et son site. */
export function serializePass(p: {
  id: string;
  status: string;
  autoRenew: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  createdAt: Date;
  /** Lot Z : accès coupé sur incident — servi en booléen seulement (le motif reste au personnel). */
  accessRevokedAt?: Date | null;
  plan: { code: string; name: string; durationDays: number };
  concierge: { id: string; name: string; address: string; city: string } | null;
  /** Lot AM : rétractation et résiliation L215-1. */
  immediateStartRequestedAt?: Date | null;
  withdrawnAt?: Date | null;
  withdrawalKind?: string | null;
  freeTerminationSince?: Date | null;
  /** Périodes encore à rembourser d'une rétractation commencée (`withWithdrawalState`). */
  pendingPeriods?: number;
}) {
  const withdrawal = {
    ends_at: iso(withdrawalEndsAt(p.createdAt)),
    immediate_start: !!p.immediateStartRequestedAt,
    withdrawn_at: iso(p.withdrawnAt ?? null),
    kind: p.withdrawalKind ?? null,
    // Ce que le bouton propose : rétractation, résiliation L215-1, ou la reprise d'une demande
    // commencée que Stripe a interrompue ; null sinon.
    available: p.withdrawnAt
      ? (p.pendingPeriods ?? 0) > 0 || ['pending', 'active', 'past_due'].includes(p.status)
        ? (p.withdrawalKind ?? null)
        : null
      : withdrawalMode({
          status: p.status,
          createdAt: p.createdAt,
          withdrawnAt: null,
          withdrawalKind: null,
          freeTerminationSince: p.freeTerminationSince ?? null,
        }),
  };
  return {
    id: p.id,
    status: p.status,
    auto_renew: p.autoRenew,
    starts_at: iso(p.startsAt),
    ends_at: iso(p.endsAt),
    created_at: iso(p.createdAt),
    access_revoked: !!p.accessRevokedAt && p.accessRevokedAt.getTime() <= Date.now(),
    plan: { code: p.plan.code, name: p.plan.name, duration_days: p.plan.durationDays },
    concierge_services: p.concierge,
    withdrawal,
  };
}

/** Organisation B2B (lot B) : servie à ses membres et à l'admin. */
export function serializeOrganization(o: Organization) {
  return {
    id: o.id,
    name: o.name,
    type: o.type,
    siret: o.siret,
    vat_number: o.vatNumber,
    billing_email: o.billingEmail,
    status: o.status,
    created_at: o.createdAt,
    updated_at: o.updatedAt,
  };
}

/** Rôles d'organisation qui voient ses coordonnées de facturation (lot W). */
export const ORG_BILLING_ROLES: readonly string[] = ['owner', 'billing'];

/**
 * Lot W : l'organisation vue par l'un de ses membres. SIRET, TVA et email de facturation
 * (souvent nominatifs pour un indépendant) ne sont servis qu'aux rôles owner et billing —
 * un manager ou un staff reçoit `null`.
 */
export function serializeOrganizationForMember(o: Organization, role: string) {
  const org = serializeOrganization(o);
  if (ORG_BILLING_ROLES.includes(role)) return { ...org, role };
  return { ...org, siret: null, vat_number: null, billing_email: null, role };
}

/** Prospect hôte : réservé à l'admin, jamais servi par une route publique. */
export function serializeHostLead(l: HostLead) {
  return {
    id: l.id,
    business_name: l.businessName,
    business_type: l.businessType,
    contact_name: l.contactName,
    email: l.email,
    phone: l.phone,
    address: l.address,
    spots: l.spots,
    message: l.message,
    status: l.status,
    source: l.source,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
  };
}

/** Prospect employeur : réservé à l'admin, jamais servi par une route publique. */
export function serializeEmployerLead(l: EmployerLead) {
  return {
    id: l.id,
    company: l.company,
    siret: l.siret,
    contact_name: l.contactName,
    email: l.email,
    phone: l.phone,
    employees: l.employees,
    sites: l.sites,
    message: l.message,
    status: l.status,
    source: l.source,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
  };
}

export function serializeProfile(p: any) {
  if (!p) return null;
  return {
    id: p.id,
    email: p.email,
    full_name: p.fullName ?? null,
    phone: p.phone ?? null,
    created_at: iso(p.createdAt),
    updated_at: iso(p.updatedAt),
  };
}

export function serializeConcierge(c: any): any {
  if (!c) return null;
  return {
    id: c.id,
    name: c.name,
    description: c.description ?? null,
    address: c.address,
    city: c.city,
    postal_code: c.postalCode,
    latitude: num(c.latitude),
    longitude: num(c.longitude),
    hourly_rate: num(c.hourlyRate),
    daily_rate: num(c.dailyRate),
    weekly_rate: num(c.weeklyRate),
    monthly_rate: num(c.monthlyRate),
    cancellation_cutoff_hours: c.cancellationCutoffHours,
    cancellation_fee_rate: num(c.cancellationFeeRate),
    capacity: c.capacity,
    available_capacity: c.availableCapacity,
    amenities: c.amenities ?? [],
    images: c.images ?? [],
    is_active: c.isActive,
    approval_status: c.approvalStatus,
    approved_at: iso(c.approvedAt),
    /** Suspension des nouvelles réservations (§ 7.3) : publique, sans son motif. */
    suspended_until: iso(c.suspendedUntil),
    created_at: iso(c.createdAt),
    updated_at: iso(c.updatedAt),
    // Le propriétaire, quand la requête l'a chargé. La file de validation admin
    // l'affichait déjà (`profiles.full_name`) alors qu'aucune route ne l'a
    // jamais émis : la page plantait sur la première fiche.
    ...(c.owner?.profile ? { profiles: serializeProfile(c.owner.profile) } : {}),
  };
}

export function serializeReservation(r: any): any {
  if (!r) return null;
  const out: any = {
    id: r.id,
    cyclist_id: r.cyclistId,
    concierge_id: r.conciergeId,
    start_date: iso(r.startDate),
    end_date: iso(r.endDate),
    total_amount: num(r.totalAmount),
    // Lot F : conditions acceptées en réservant (tarifs, politique d'annulation), figées.
    ...(r.bookedHourlyRate !== undefined
      ? {
          booked_hourly_rate: num(r.bookedHourlyRate),
          booked_daily_rate: num(r.bookedDailyRate),
          booked_cancellation_cutoff_hours: r.bookedCancellationCutoffHours,
          booked_cancellation_fee_rate: num(r.bookedCancellationFeeRate),
        }
      : {}),
    // Lot I : ce qui reste payé (base de la pénalité de l'hôte) — 0 tant que rien n'est réglé
    // ou une fois tout remboursé (la commission remboursée garde ses montants, statut `refunded`).
    ...(r.commission !== undefined
      ? {
          acquired_amount: !['paid', 'partially_refunded'].includes(r.paymentStatus)
            ? 0
            : r.commission && r.commission.status !== 'refunded'
              ? Math.round((Number(r.commission.platformAmount) + Number(r.commission.ownerPayoutAmount)) * 100) / 100
              : num(r.totalAmount),
        }
      : {}),
    status: r.status,
    payment_status: r.paymentStatus,
    payment_intent_id: r.paymentIntentId ?? null,
    special_requests: r.specialRequests ?? null,
    // Période de pass : l'écran de l'hôte n'y propose pas la non-présentation.
    pass_id: r.passId ?? null,
    cancelled_by: r.cancelledBy ?? null,
    cancellation_reason: r.cancellationReason ?? null,
    no_show_at: iso(r.noShowAt),
    // Décision 2 : présence d'une photo du constat (jamais sa clé), lisible par l'hôte et
    // les admins sur /reservations/:id/no-show-photo jusqu'à sa purge.
    no_show_photo: r.noShowPhotoKey != null,
    no_show_photo_at: iso(r.noShowPhotoAt),
    // Dépassement constaté au check-out : information, hors du montant payé (P1-8).
    overstay_amount: r.overstayAmount != null ? num(r.overstayAmount) : null,
    overstay_hours: r.overstayHours ?? null,
    overstay_status: r.overstayStatus ?? null,
    overstay_paid_at: iso(r.overstayPaidAt),
    overstay_due_at: iso(r.overstayDueAt),
    overstay_reminders: r.overstayReminders ?? 0,
    /** Mise en demeure annonçant la restriction (§ 7.1) ; restriction 8 jours après si impayé. */
    overstay_formal_notice_at: iso(r.overstayFormalNoticeAt),
    created_at: iso(r.createdAt),
    updated_at: iso(r.updatedAt),
  };
  // P1-11 : heure limite de paiement, tant que la réservation attend son règlement.
  if (r.status === 'pending' && r.paymentStatus === 'pending' && r.createdAt) {
    out.expires_at = iso(pendingExpiresAt(r.createdAt));
  }
  if (r.concierge) out.concierge_services = serializeConcierge(r.concierge);
  if (r.cyclist?.profile) out.profiles = serializeProfile(r.cyclist.profile);
  // Présence d'un avis, quand l'appelant a joint la relation. « Mes réservations »
  // interrogeait /reviews/can-review une fois par réservation terminée — douze
  // requêtes pour douze cartes, sans borne. L'information voyage désormais avec
  // la réservation, comme `concierge_services`.
  if (r.review !== undefined) out.has_review = r.review != null;
  // P1-11 : tentatives de contact tracées avant un constat de non-présentation (vue de l'hôte).
  if (r._count?.noShowContacts !== undefined) out.no_show_contacts = r._count.noShowContacts;
  return out;
}

export function serializeValidationCode(v: any): any {
  if (!v) return null;
  const out: any = {
    id: v.id,
    reservation_id: v.reservationId,
    qr_code: v.qrCode,
    pin_code: v.pinCode,
    is_validated: v.isValidated,
    validated_at: iso(v.validatedAt),
    validated_by: v.validatedById ?? null,
    created_at: iso(v.createdAt),
  };
  if (v.reservation) out.reservations = serializeReservation(v.reservation);
  return out;
}

export function serializeCommission(c: any): any {
  if (!c) return null;
  const out: any = {
    id: c.id,
    // Une commission de dépassement se rattache à la même réservation : `kind` la distingue.
    reservation_id: c.reservationId ?? c.overstayReservationId,
    kind: c.overstayReservationId ? 'overstay' : 'booking',
    owner_id: c.ownerId,
    commission_amount: num(c.commissionAmount),
    platform_amount: num(c.platformAmount),
    owner_payout_amount: num(c.ownerPayoutAmount),
    commission_rate: num(c.commissionRate),
    fixed_fee: num(c.fixedFee),
    status: c.status,
    paid_at: iso(c.paidAt),
    payout_id: c.payoutId ?? null,
    created_at: iso(c.createdAt),
  };
  const sold = c.reservation ?? c.overstayReservation;
  if (sold) out.reservations = serializeReservation(sold);
  if (c.owner?.profile) {
    out.owner_profile = {
      id: c.owner.profile.id,
      full_name: c.owner.profile.fullName ?? null,
      email: c.owner.profile.email ?? null,
    };
  }
  // La référence du lot dit d'un coup d'œil si la commission est déjà regroupée.
  if (c.payout) out.payout_reference = c.payout.reference;
  return out;
}

export function serializePayout(p: any): any {
  if (!p) return null;
  const out: any = {
    id: p.id,
    reference: p.reference,
    owner_id: p.ownerId,
    amount: num(p.amount),
    commission_count: p.commissionCount,
    status: p.status,
    period_start: iso(p.periodStart),
    period_end: iso(p.periodEnd),
    attempts: p.attempts,
    failure_reason: p.failureReason ?? null,
    // Pénalités d'annulation compensées : `amount` est le net viré.
    penalty_amount: num(p.penaltyAmount ?? 0),
    processed_at: iso(p.processedAt),
    created_at: iso(p.createdAt),
    updated_at: iso(p.updatedAt),
  };
  if (p.owner?.profile) out.owner_profile = serializeProfile(p.owner.profile);
  if (p.commissions) out.commissions = p.commissions.map(serializeCommission);
  return out;
}

/** Fiche vue par son hôte ou un admin : avec la procédure et le motif de suspension (§ 7.3). */
export function serializeConciergeForHost(c: any) {
  return {
    ...serializeConcierge(c),
    // Lot G (G3) : identifiants internes et motif de refus réservés à l'hôte et aux admins.
    owner_id: c.ownerId,
    approved_by: c.approvedById ?? null,
    rejection_reason: c.rejectionReason ?? null,
    sanction_notice_at: iso(c.sanctionNoticeAt),
    /** Fiche fermée par l'effacement du compte de son hôte (vue admin). */
    deleted_at: iso(c.deletedAt),
    sanction_notice_reason: c.sanctionNoticeReason ?? null,
    suspension_reason: c.suspensionReason ?? null,
  };
}

export function serializeHostPenalty(p: any): any {
  if (!p) return null;
  const out: any = {
    id: p.id,
    owner_id: p.ownerId,
    reservation_id: p.reservationId,
    amount: num(p.amount),
    status: p.status,
    payout_id: p.payoutId ?? null,
    /** Part rattachée au lot en attente `payout_id` (0 hors lot). */
    offset_amount: num(p.offsetAmount ?? 0),
    settled_at: iso(p.settledAt),
    waived_at: iso(p.waivedAt),
    waive_reason: p.waiveReason ?? null,
    /** Recouvrement (DECISIONS_JURIDIQUES § 7.2) : facture, échéance, mise en demeure, paiement direct. */
    invoiced_at: iso(p.invoicedAt),
    due_at: iso(p.dueAt),
    formal_notice_at: iso(p.formalNoticeAt),
    paid_at: iso(p.paidAt),
    paid_amount: p.paidAmount != null ? num(p.paidAmount) : null,
    created_at: iso(p.createdAt),
  };
  if (p.payout) out.payout_reference = p.payout.reference;
  if (Array.isArray(p.offsets)) {
    // Parts déjà compensées sur des versements effectués, et ce qui reste à recouvrer.
    const settled = p.offsets.reduce((sum: number, o: any) => sum + (num(o.amount) ?? 0), 0);
    out.recovered_amount = Math.round(settled * 100) / 100;
    out.remaining_amount = p.status === 'pending' ? Math.max(0, Math.round(((num(p.amount) ?? 0) - settled) * 100) / 100) : 0;
    // Au-delà de 150 € impayés après mise en demeure : injonction de payer à envisager (admin).
    out.injunction_eligible = p.status === 'pending' && Boolean(p.formalNoticeAt) && out.remaining_amount >= 150;
    out.offsets = p.offsets.map((o: any) => ({
      amount: num(o.amount),
      payout_reference: o.payout?.reference ?? null,
      created_at: iso(o.createdAt),
    }));
  }
  if (p.reservation) {
    out.reservation_start = iso(p.reservation.startDate);
    out.reservation_amount = num(p.reservation.totalAmount);
    if (p.reservation.concierge) out.concierge_name = p.reservation.concierge.name;
  }
  if (p.owner?.profile) out.owner_profile = serializeProfile(p.owner.profile);
  return out;
}

export function serializeCommissionSettings(s: any) {
  if (!s) return null;
  return {
    id: s.id,
    commission_rate: num(s.commissionRate),
    fixed_fee: num(s.fixedFee),
    description: s.description ?? null,
    is_active: s.isActive,
    effective_from: iso(s.effectiveFrom ?? s.createdAt),
    cancelled_at: s.cancelledAt ? iso(s.cancelledAt) : null,
    created_at: iso(s.createdAt),
  };
}

export function serializeBlock(b: any): any {
  if (!b) return null;
  return {
    id: b.id,
    concierge_id: b.conciergeId,
    start_date: iso(b.startDate),
    end_date: iso(b.endDate),
    spots: b.spots,
    reason: b.reason ?? null,
    created_by: b.createdById,
    created_at: iso(b.createdAt),
  };
}

export function serializeLedgerEntry(e: any): any {
  if (!e) return null;
  return {
    id: e.id,
    occurred_at: iso(e.occurredAt),
    entry_type: e.entryType,
    account: e.account,
    amount: num(e.amount),
    owner_id: e.ownerId ?? null,
    reservation_id: e.reservationId ?? null,
    payout_id: e.payoutId ?? null,
    reference: e.reference,
    description: e.description,
    created_at: iso(e.createdAt),
  };
}

export function serializeAuditLog(a: any): any {
  if (!a) return null;
  return {
    id: a.id,
    actor_id: a.actorId ?? null,
    actor_email: a.actor?.email ?? null,
    actor_name: a.actor?.profile?.fullName ?? null,
    // Le rôle de l'acteur : le journal enregistre aussi des actions
    // propriétaires et des événements d'authentification de simples cyclistes,
    // que la page présentait tous comme des actions d'administrateur.
    actor_role: a.actor?.roles ? primaryRole(a.actor.roles) : null,
    action: a.action,
    target_type: a.targetType,
    target_id: a.targetId ?? null,
    metadata: a.metadata ?? null,
    ip: a.ip ?? null,
    created_at: iso(a.createdAt),
  };
}

export function serializeDispute(d: any): any {
  if (!d) return null;
  const out: any = {
    id: d.id,
    reservation_id: d.reservationId,
    cyclist_id: d.cyclistId,
    reason: d.reason,
    status: d.status,
    resolution: d.resolution ?? null,
    refund_amount: num(d.refundAmount),
    resolved_by: d.resolvedById ?? null,
    resolved_at: iso(d.resolvedAt),
    created_at: iso(d.createdAt),
    updated_at: iso(d.updatedAt),
  };
  if (d.reservation) out.reservations = serializeReservation(d.reservation);
  if (d.cyclist?.profile) out.cyclist_profile = serializeProfile(d.cyclist.profile);
  return out;
}

/**
 * Lot N : avis tel que la liste publique le sert — ni identifiant du cycliste ni de sa
 * réservation (ils reliaient ses avis entre eux et à ses séjours) ; `is_mine` dit seulement
 * au lecteur connecté si c'est le sien.
 */
export function serializePublicReview(r: any, viewerId?: string | null): any {
  if (!r) return null;
  return {
    id: r.id,
    concierge_id: r.conciergeId,
    rating: r.rating,
    comment: r.comment ?? null,
    created_at: iso(r.createdAt),
    updated_at: iso(r.updatedAt),
    cyclist_name: r.cyclist?.profile?.fullName ?? undefined,
    is_mine: Boolean(viewerId && r.cyclistId === viewerId),
  };
}

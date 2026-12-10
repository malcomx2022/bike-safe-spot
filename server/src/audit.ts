import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma.js';

/** Canonical action identifiers recorded in the audit log (admin + owner actions). */
export type AuditAction =
  | 'concierge.approve'
  | 'terms.accept'
  | 'concierge.reject'
  | 'user.role_change'
  | 'user.suspend'
  | 'user.delete'
  | 'user.inactive_erase'
  | 'host_info.update'
  | 'insurance.submit'
  | 'insurance.accept'
  | 'insurance.reject'
  | 'insurance.read'
  | 'report.decide'
  | 'dac7.export'
  | 'commission.schedule_cancel'
  | 'host_penalty.schedule_cancel'
  | 'gdpr.stripe_customer_erase_failed'
  | 'user.reactivate'
  | 'dispute.resolve'
  | 'dispute.reject'
  | 'payout.run'
  | 'payout.unknown_transfers'
  | 'payout.transfer_acknowledge'
  | 'payout.process'
  | 'payout.retry'
  | 'payout.cancel'
  // Marquage comptable manuel d'une commission — ne déclenche aucun virement.
  | 'commission.mark_paid'
  // Le taux de commission détermine la part plateforme de toute réservation à venir.
  | 'commission.rate_change'
  // Remboursement total décidé par un administrateur (hors litige).
  | 'payment.refund'
  // Décisions de l'hôte sur une réservation payée : annulation (remboursement intégral)
  // et non-présentation constatée (frais plafonnés, solde remboursé).
  | 'reservation.owner_cancel'
  | 'reservation.no_show'
  // P1-11 — tentative de contact avant non-présentation ; frais réduits, place relouée.
  | 'reservation.contact_attempt'
  | 'reservation.no_show_relet'
  // Remise par un admin de la pénalité d'un hôte qui a annulé (force majeure, erreur).
  | 'penalty.waive'
  | 'overstay.waive'
  | 'overstay.write_off'
  | 'penalty.invoice'
  | 'penalty.formal_notice'
  | 'penalty.pay'
  | 'penalty.payment_released'
  | 'penalty.orphan_refund'
  | 'concierge.sanction_notice'
  | 'concierge.suspend'
  | 'concierge.unsuspend'
  | 'overstay.refund'
  // Synchronisation Stripe (P1-7b) : remboursement fait hors application, contestation
  // bancaire ouverte (commission gelée) puis close (gagnée : dégelée ; perdue : remboursée).
  | 'payment.external_refund'
  | 'payment.orphan_refund'
  | 'payment.app_refund_recovered'
  | 'payment.refund_failed'
  | 'payment.clawback_returned'
  | 'payment.clawback_unreturned'
  | 'payment.clawback_kept'
  | 'pass.orphan_refund'
  | 'payment.chargeback_opened'
  | 'payment.chargeback_closed'
  // Réglages plateforme (flags, tarifs proposés) : `from`/`to` en métadonnées.
  | 'settings.update'
  | 'retention.run'
  // Page Intégrations : test d'un service externe lancé par un admin (`ok` en métadonnées).
  | 'integration.test'
  // Organisations B2B (lot B2) : création, validation admin, membres et sites rattachés.
  | 'organization.create'
  | 'organization.status_change'
  | 'organization.member_add'
  | 'organization.member_role_change'
  | 'organization.member_remove'
  // Lot B — invitations : émise par un owner / manager, retirée, refusée par l'invité·e
  // (l'acceptation est tracée `organization.member_add`, l'invité·e étant l'acteur).
  | 'organization.invitation_send'
  | 'organization.invitation_revoke'
  | 'organization.invitation_decline'
  | 'organization.site_attach'
  | 'organization.site_detach'
  // Pass en abonnement (lot B3) : souscription et résiliation par le cycliste.
  | 'pass.subscribe'
  | 'pass.cancel'
  | 'pass.withdraw'
  | 'pass.renewal_notice'
  // Accès aux sites (lot C2) : coupure sur incident, entrée hors ligne refusée à la resynchronisation.
  | 'access.revoke'
  | 'access.restore'
  | 'access.offline_rejected'
  | 'access.pin_key_rotate'
  // Suivi commercial d'un prospect employeur (landing /employeurs).
  | 'lead.status_change'
  | 'lead.export'
  // Lot N : modération d'un avis, export du journal d'audit.
  | 'review.delete'
  | 'audit.export'
  // Owner (or admin acting on a concierge) actions:
  | 'concierge.create'
  | 'concierge.update'
  | 'concierge.delete'
  | 'concierge.capacity_change'
  | 'block.create'
  | 'block.delete'
  | 'concierge.calendar_secret.rotate'
  | 'concierge.resubmit'
  | 'concierge.revalidation_required'
  | 'concierge.activate'
  | 'concierge.deactivate'
  // Effacement du compte d'un hôte (`gdpr.ts`) : fiche fermée et anonymisée, ou reprise par
  // un autre owner de son organisation ; lecture de l'identité légale gardée (admin).
  | 'concierge.close'
  | 'concierge.transfer'
  | 'legal_archive.read'
  // Authentication / account-security events (R — non-repudiation):
  | 'auth.signup'
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.account_locked'
  | 'auth.logout'
  | 'auth.password_change'
  | 'auth.password_reset_requested'
  | 'auth.password_reset_completed'
  | 'auth.mfa_enabled'
  | 'auth.mfa_disabled';

export interface AuditInput {
  actorId?: string | null;
  action: AuditAction;
  targetType:
    | 'concierge'
    | 'insurance_certificate'
    | 'content_report'
    | 'user'
    | 'dispute'
    | 'payout'
    | 'host_penalty'
    | 'review'
    | 'audit_log'
    | 'commission'
    | 'commission_settings'
    | 'platform'
    | 'platform_settings'
    | 'employer_lead'
    | 'host_lead'
    | 'organization'
    | 'pass'
    | 'reservation'
    | 'block'
    | 'auth';
  targetId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Writes one audit-log row. Best-effort: a logging failure is reported but never
 * propagates, so it cannot break the sensitive action it records. Pass a transaction
 * client (`tx`) to make the audit row atomic with that action.
 */
export async function recordAudit(input: AuditInput, db: Db = prisma): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        metadata: input.metadata,
        ip: input.ip ?? null,
      },
    });
  } catch (err) {
    console.error('[audit] failed to record', input.action, err);
  }
}

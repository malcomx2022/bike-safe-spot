import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { recordLedger } from './ledger.js';
import { getStripe } from './stripe.js';
import { env } from './env.js';

/** Human-readable batch reference, e.g. PO-3F2A9C1B. */
function generateReference(): string {
  return `PO-${randomUUID().slice(0, 8).toUpperCase()}`;
}

export interface RunOptions {
  /** Only batch commissions created on/before this date (defaults to now). */
  periodEnd?: Date;
  /** Optional lower bound for the batched period (informational + filter). */
  periodStart?: Date;
}

/**
 * Group every owner's *unbatched* due commissions (status `pending`, no payout yet)
 * into one `pending` Payout each. Idempotent: a commission already attached to a
 * payout is never picked up again, so re-running only batches what is newly due.
 * Returns the payouts created.
 */
export async function runPayouts(opts: RunOptions = {}): Promise<any[]> {
  const periodEnd = opts.periodEnd ?? new Date();
  const periodStart = opts.periodStart ?? null;

  const commissions = await prisma.commission.findMany({
    where: {
      status: 'pending',
      payoutId: null,
      createdAt: {
        lte: periodEnd,
        ...(periodStart ? { gte: periodStart } : {}),
      },
    },
    select: { id: true, ownerId: true, ownerPayoutAmount: true },
  });

  // Group by owner.
  const byOwner = new Map<string, { ids: string[]; total: Prisma.Decimal }>();
  for (const c of commissions) {
    const entry = byOwner.get(c.ownerId) ?? { ids: [], total: new Prisma.Decimal(0) };
    entry.ids.push(c.id);
    entry.total = entry.total.add(c.ownerPayoutAmount);
    byOwner.set(c.ownerId, entry);
  }

  const created: any[] = [];
  for (const [ownerId, { ids, total }] of byOwner) {
    if (ids.length === 0 || total.lessThanOrEqualTo(0)) continue;
    const payout = await prisma.$transaction(async (tx) => {
      const p = await tx.payout.create({
        data: {
          reference: generateReference(),
          ownerId,
          amount: total,
          commissionCount: ids.length,
          status: 'pending',
          periodStart,
          periodEnd,
        },
      });
      await tx.commission.updateMany({ where: { id: { in: ids } }, data: { payoutId: p.id } });
      return p;
    });
    created.push(payout);
  }
  return created;
}

/**
 * Disburse a payout to the owner via Stripe Connect transfers. When Stripe is not
 * configured the API runs in mock mode and this always succeeds (dev/tests). With
 * Stripe configured, the owner must have onboarded a connected account
 * (`profile.stripeAccountId`); otherwise the disbursement fails with a reason.
 */
async function disburse(payout: { id: string; amount: number; ownerId: string; reference: string }): Promise<{ ok: boolean; reason?: string }> {
  const stripe = getStripe();
  if (!stripe) return { ok: true }; // mock mode — no real transfer

  const profile = await prisma.profile.findUnique({
    where: { id: payout.ownerId },
    select: { stripeAccountId: true, payoutsEnabled: true },
  });
  if (!profile?.stripeAccountId) {
    return { ok: false, reason: "Le propriétaire n'a pas configuré son compte de versement Stripe" };
  }
  if (!profile.payoutsEnabled) {
    return { ok: false, reason: "Le compte de versement du propriétaire n'est pas encore activé" };
  }
  try {
    await stripe.transfers.create({
      amount: Math.round(payout.amount * 100),
      currency: env.stripeCurrency,
      destination: profile.stripeAccountId,
      metadata: { payout_id: payout.id, reference: payout.reference },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Échec du transfert Stripe' };
  }
}

/**
 * Attempt (or retry) disbursement of a payout. Valid from `pending` or `failed`.
 * Re-validates that every attached commission is still `pending` before paying —
 * if one was refunded after batching, the payout fails with a reason and can be
 * cancelled/rebuilt. On success the payout and its commissions become `paid`.
 *
 * The Stripe transfer happens BETWEEN two short transactions (like the refund flow)
 * so a network call never holds a DB transaction open.
 */
export async function processPayout(id: string): Promise<any> {
  // Phase 1 — validate under a transaction; fail fast on stale commissions.
  const prep = await prisma.$transaction(async (tx) => {
    const payout = await tx.payout.findUnique({ where: { id }, include: { commissions: true } });
    if (!payout) return { notFound: true as const };
    if (!['pending', 'failed'].includes(payout.status)) {
      return { invalid: true as const, status: payout.status };
    }
    const attempts = payout.attempts + 1;
    const stale = payout.commissions.filter((c) => c.status !== 'pending');
    if (stale.length > 0) {
      const failed = await tx.payout.update({
        where: { id },
        data: {
          status: 'failed',
          attempts,
          failureReason: `${stale.length} commission(s) ne sont plus dues (remboursées ou déjà payées)`,
        },
        include: { commissions: true },
      });
      return { done: failed };
    }
    return { proceed: true as const, attempts, amount: Number(payout.amount), ownerId: payout.ownerId, reference: payout.reference };
  });

  if ('notFound' in prep || 'invalid' in prep) return prep;
  if ('done' in prep) return prep.done;

  // Phase 2 — the actual transfer (outside any transaction).
  const result = await disburse({ id, amount: prep.amount, ownerId: prep.ownerId, reference: prep.reference });

  // Phase 3 — finalize.
  return prisma.$transaction(async (tx) => {
    if (!result.ok) {
      return tx.payout.update({
        where: { id },
        data: { status: 'failed', attempts: prep.attempts, failureReason: result.reason ?? 'Échec du versement' },
        include: { commissions: true },
      });
    }
    const now = new Date();
    await tx.commission.updateMany({ where: { payoutId: id }, data: { status: 'paid', paidAt: now } });
    // Ledger: move the amount from owner payable to owner paid.
    await recordLedger(
      tx,
      {
        entryType: 'payout',
        occurredAt: now,
        reference: prep.reference,
        description: 'Versement propriétaire',
        ownerId: prep.ownerId,
        payoutId: id,
      },
      [
        { account: 'owner_payable', amount: -prep.amount },
        { account: 'owner_paid', amount: prep.amount },
      ],
    );
    return tx.payout.update({
      where: { id },
      data: { status: 'paid', attempts: prep.attempts, failureReason: null, processedAt: now },
      include: { commissions: true },
    });
  });
}

/** Cancel a pending/failed payout, releasing its commissions so they can be re-batched. */
export async function cancelPayout(id: string): Promise<any> {
  return prisma.$transaction(async (tx) => {
    const payout = await tx.payout.findUnique({ where: { id } });
    if (!payout) return { notFound: true };
    if (!['pending', 'failed'].includes(payout.status)) {
      return { invalid: true, status: payout.status };
    }
    await tx.commission.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
    return tx.payout.update({ where: { id }, data: { status: 'cancelled' } });
  });
}

import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { recordLedger } from './ledger.js';
import { getStripe } from './stripe.js';
import { stripeOutcomeUnknown } from './stripeErrors.js';
import { refreshConnectAccount } from './connect.js';
import { env } from './env.js';
import { ApiError } from './http.js';
import { logger } from './logger.js';
import { recordAudit } from './audit.js';
import { alertAdmins } from './adminAlerts.js';
import { attachPenalties, recomputePayout, releasePenalties, settlePenaltyOffsets } from './penalties.js';

/** Lot M : verrou de la ligne d'un lot (toujours pris avant ses commissions et pénalités). */
async function lockPayoutRow(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${id}::uuid FOR UPDATE`;
}

/** Le lot vire la somme des parts hôte de ses commissions, moins les pénalités compensées. */
function payoutMatchesCommissions(payout: {
  amount: Prisma.Decimal;
  penaltyAmount: Prisma.Decimal;
  commissions: { status: string; ownerPayoutAmount: Prisma.Decimal }[];
}): boolean {
  // Même somme que `recomputePayout` ; une commission qui n'est plus due fait échouer le lot plus bas.
  const gross = payout.commissions.reduce((sum, c) => sum.add(c.ownerPayoutAmount), new Prisma.Decimal(0));
  return gross.equals(payout.amount.add(payout.penaltyAmount));
}

/** Human-readable batch reference, e.g. PO-3F2A9C1B. */
function generateReference(): string {
  return `PO-${randomUUID().slice(0, 8).toUpperCase()}`;
}

/**
 * Lot AC (M3, décision du 2026-12-10) : une commission n'entre dans un lot qu'une fois la
 * prestation rendue — fin du créneau passée, ou réservation terminée (sortie anticipée) ou
 * annulée (ses frais sont acquis). Avant, une réservation pour dans deux mois était versée la
 * semaine suivante : une annulation ultérieure devait reprendre l'argent à l'hôte, et si son
 * compte Stripe l'avait déjà viré à sa banque, le cycliste ne pouvait plus être remboursé.
 * Exceptions : une période de pass (facture d'un abonnement, ni annulable ni remboursable par
 * l'application) et un dépassement (constaté au check-out, donc après le service) sont versés
 * dès leur paiement.
 */
export function serviceRenderedWhere(now: Date): Prisma.CommissionWhereInput {
  return {
    OR: [
      { overstayReservationId: { not: null } },
      { reservation: { passId: { not: null } } },
      { reservation: { endDate: { lte: now } } },
      { reservation: { status: { in: ['completed', 'cancelled'] } } },
    ],
  };
}

export interface RunOptions {
  /** Only batch commissions created on/before this date (defaults to now). */
  periodEnd?: Date;
  /** Optional lower bound for the batched period (informational + filter). */
  periodStart?: Date;
}

/**
 * A batch left in `processing` for longer than this is considered abandoned (the
 * process crashed between the claim and the finalisation) and may be retried. The
 * Stripe transfer is keyed by the payout id, so a retry cannot double-pay within
 * Stripe's idempotency window; beyond that window, reconcile by hand.
 */
const STALE_PROCESSING_MS = 10 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Nombre de virements récents comparés à la base avant de créer des lots (une page Stripe). */
export const UNKNOWN_TRANSFER_SCAN = 100;
/** Une alerte par jour au plus tant que des virements restent inconnus. */
const UNKNOWN_TRANSFER_ALERT_MS = 24 * 3600_000;

export interface UnknownTransfer {
  id: string;
  payout_ref: string;
  amount: number;
  created_at: string;
}

/**
 * Lot AB : virements Stripe de lots que la base ne connaît pas. Après la restauration d'une
 * sauvegarde plus ancienne qu'un versement, les commissions de ce versement redeviennent
 * « à verser » sans lot : un nouveau lot les virait une seconde fois. Les plus récents
 * virements (`UNKNOWN_TRANSFER_SCAN`) suffisent : ceux faits après la sauvegarde sont les
 * derniers. Un virement reconnu par un admin (`acknowledged_transfers`) n'est plus signalé.
 */
export async function findUnknownTransfers(): Promise<UnknownTransfer[]> {
  const stripe = getStripe();
  if (!stripe) return [];
  const list = await stripe.transfers.list({ limit: UNKNOWN_TRANSFER_SCAN });
  const ofPayouts = (list?.data ?? []).filter((t) => typeof t.metadata?.payout_id === 'string' && t.metadata.payout_id !== '');
  if (ofPayouts.length === 0) return [];
  const ids = [...new Set(ofPayouts.map((t) => t.metadata!.payout_id).filter((id) => UUID_RE.test(id)))];
  const [known, acknowledged] = await Promise.all([
    prisma.payout.findMany({ where: { id: { in: ids } }, select: { id: true } }),
    prisma.acknowledgedTransfer.findMany({ where: { transferId: { in: ofPayouts.map((t) => t.id) } }, select: { transferId: true } }),
  ]);
  const knownIds = new Set(known.map((p) => p.id));
  const acked = new Set(acknowledged.map((a) => a.transferId));
  return ofPayouts
    .filter((t) => !knownIds.has(t.metadata!.payout_id) && !acked.has(t.id))
    .map((t) => ({
      id: t.id,
      payout_ref: t.metadata?.reference || t.metadata!.payout_id,
      amount: t.amount / 100,
      created_at: new Date(t.created * 1000).toISOString(),
    }));
}

export const UNKNOWN_TRANSFERS_MESSAGE =
  'Des virements Stripe de lots inconnus de la base ont été trouvés (base restaurée ?) : aucun nouveau lot ' +
  "n'est créé avant le rapprochement et leur reconnaissance par un admin (page Reversements)";

/** Lot AB : refuse (409) de créer des lots tant qu'un virement inconnu n'est pas reconnu ; alerte une fois par jour. */
export async function assertNoUnknownTransfers(): Promise<void> {
  const unknown = await findUnknownTransfers();
  if (unknown.length === 0) return;
  logger.error('payout.unknown_transfers', { transfers: unknown.map((t) => t.id) });
  const since = new Date(Date.now() - UNKNOWN_TRANSFER_ALERT_MS);
  const alerted = await prisma.auditLog.count({ where: { action: 'payout.unknown_transfers', createdAt: { gte: since } } });
  if (alerted === 0) {
    await recordAudit({
      actorId: null,
      action: 'payout.unknown_transfers',
      targetType: 'platform',
      metadata: { transfers: unknown.map((t) => t.id).join(','), count: unknown.length },
    });
    await alertAdmins('Versements suspendus : virements Stripe inconnus', [
      `${unknown.length} virement(s) Stripe de lots inconnus de la base : ${unknown.map((t) => `${t.id} (${t.amount.toFixed(2)} €)`).join(', ')}.`,
      'La base a peut-être été restaurée depuis une sauvegarde plus ancienne que ces virements : leurs commissions pourraient être versées une seconde fois.',
      'Aucun nouveau lot ne sera créé avant le rapprochement (GET /api/admin/reconciliation/stripe) et la reconnaissance de chaque virement (page Reversements).',
    ]);
  }
  throw new ApiError(409, UNKNOWN_TRANSFERS_MESSAGE);
}

/**
 * Group every owner's *unbatched* due commissions (status `pending`, no payout yet)
 * into one `pending` Payout each. Idempotent under concurrency: the commissions are
 * attached with a compare-and-set (`payout_id IS NULL`), so two simultaneous runs
 * cannot both batch the same rows — the loser deletes its empty batch instead of
 * leaving a payout that would later be disbursed with no commission behind it.
 * Returns the payouts actually created.
 */
export async function runPayouts(opts: RunOptions = {}): Promise<any[]> {
  // Lot AB : jamais de nouveau lot tant que Stripe a des virements que la base ignore.
  await assertNoUnknownTransfers();
  const periodEnd = opts.periodEnd ?? new Date();
  const periodStart = opts.periodStart ?? null;

  const commissions = await prisma.commission.findMany({
    where: {
      status: 'pending',
      payoutId: null,
      // Lot AC (M3) : l'hôte n'est payé qu'une fois la prestation rendue.
      ...serviceRenderedWhere(new Date()),
      // A zero-amount commission would create a payout worth 0 that can never be
      // settled usefully; skip it rather than batch it forever.
      ownerPayoutAmount: { gt: 0 },
      createdAt: {
        lte: periodEnd,
        ...(periodStart ? { gte: periodStart } : {}),
      },
    },
    select: { id: true, ownerId: true },
  });

  // Group by owner.
  const byOwner = new Map<string, string[]>();
  for (const c of commissions) {
    const ids = byOwner.get(c.ownerId) ?? [];
    ids.push(c.id);
    byOwner.set(c.ownerId, ids);
  }

  const created: any[] = [];
  for (const [ownerId, ids] of byOwner) {
    const payout = await prisma.$transaction(async (tx) => {
      const placeholder = await tx.payout.create({
        data: {
          reference: generateReference(),
          ownerId,
          amount: 0,
          commissionCount: 0,
          status: 'pending',
          periodStart,
          periodEnd,
        },
      });
      // Claim only rows that are still free. A concurrent run may have attached
      // some (or all) of them between our read and this write.
      const attached = await tx.commission.updateMany({
        where: { id: { in: ids }, status: 'pending', payoutId: null },
        data: { payoutId: placeholder.id },
      });
      if (attached.count === 0) {
        // Every selected commission was taken by another run: drop the empty batch.
        await tx.payout.delete({ where: { id: placeholder.id } });
        return null;
      }
      const rows = await tx.commission.findMany({
        where: { payoutId: placeholder.id },
        select: { ownerPayoutAmount: true },
      });
      const amount = rows.reduce(
        (sum, row) => sum.add(row.ownerPayoutAmount),
        new Prisma.Decimal(0),
      );
      // Les pénalités d'annulation dues par l'hôte se compensent ici : le lot vire le net.
      const penalties = await attachPenalties(tx, placeholder.id, ownerId, amount);
      return tx.payout.update({
        where: { id: placeholder.id },
        data: { amount: amount.sub(penalties), penaltyAmount: penalties, commissionCount: rows.length },
      });
    });
    if (payout) created.push(payout);
  }
  return created;
}

/**
 * Disburse a payout to the owner via Stripe Connect transfers. When Stripe is not
 * configured the API runs in mock mode and this always succeeds (dev/tests). With
 * Stripe configured, the owner must have onboarded a connected account
 * (`profile.stripeAccountId`); otherwise the disbursement fails with a reason.
 *
 * The transfer carries an idempotency key derived from the payout id: a retry (or
 * two concurrent calls that both reach this point) returns the same transfer
 * instead of sending the money twice.
 */
/** Groupe Stripe des virements d'un lot : permet de retrouver un virement déjà fait (Lot Q). */
const transferGroup = (payoutId: string) => `payout_${payoutId}`;

/**
 * Lot Q : une erreur de Stripe ne dit pas toujours si le virement a eu lieu (coupure, 5xx).
 * Lot AB : la même règle que les remboursements (`stripeOutcomeUnknown`) — une 409 « clé
 * d'idempotence en usage » (nouvel essai du SDK qui croise la requête d'origine) ou une 429
 * ne prouvent pas non plus qu'aucun argent n'est parti : le lot reste en cours.
 */
export const transferOutcomeUnknown = stripeOutcomeUnknown;

/** Message d'un lot dont le virement a peut-être eu lieu (laissé `processing`). */
export const UNKNOWN_TRANSFER_REASON =
  'Résultat du virement Stripe inconnu (coupure ou erreur de Stripe) : le lot reste en cours et sera vérifié avant tout nouvel essai';

/** Clé d'idempotence du virement d'un lot, par essai (Lot Y) ; le premier garde `payout_<id>`. */
export const payoutIdempotencyKey = (payoutId: string, attempt: number) =>
  attempt <= 1 ? `payout_${payoutId}` : `payout_${payoutId}_${attempt}`;

async function disburse(payout: {
  id: string;
  amount: number;
  ownerId: string;
  reference: string;
  /** Essai dont la clé d'idempotence est en usage (Lot Y, `transferKeyAttempt`). */
  keyAttempt: number;
}): Promise<{ ok: boolean; reason?: string; transferId?: string; unknown?: boolean }> {
  const stripe = getStripe();
  if (!stripe) return { ok: true }; // mock mode — no real transfer
  // Lot T : un lot à 0 € (parts hôte ramenées à zéro par un arbitrage) n'a rien à virer —
  // Stripe refuse un transfert de 0 centime, le lot échouait à chaque essai et ses
  // commissions restaient bloquées. Il se finalise sans virement.
  if (Math.round(payout.amount * 100) === 0) return { ok: true };

  const profile = await prisma.profile.findUnique({
    where: { id: payout.ownerId },
    select: { stripeAccountId: true, payoutsEnabled: true },
  });
  if (!profile?.stripeAccountId) {
    return { ok: false, reason: "Le propriétaire n'a pas configuré son compte de versement Stripe" };
  }
  // Lot L : un cache à `false` peut être périmé (webhook des comptes connectés absent ou en
  // retard) : relire le compte chez Stripe avant de refuser le lot.
  if (!profile.payoutsEnabled && !(await refreshConnectAccount(payout.ownerId))) {
    return { ok: false, reason: "Le compte de versement du propriétaire n'est pas encore activé" };
  }
  const amountCents = Math.round(payout.amount * 100);
  {
    // Lot Q : la clé d'idempotence ne protège que 24 h ; au-delà, seul le groupe du virement
    // dit si l'argent est déjà parti. Un virement trouvé n'est jamais refait.
    // Lot AB : cherché avant **tout** essai, pas seulement à la reprise d'un lot resté en cours.
    // Un lot passé « échoué » alors que son virement avait eu lieu (erreur mal classée, base
    // restaurée d'une sauvegarde antérieure au virement) se finalisait par une seconde clé.
    let existing: { id: string; amount: number } | undefined;
    try {
      const found = await stripe.transfers.list({ transfer_group: transferGroup(payout.id), limit: 1 });
      existing = found.data[0];
    } catch (err) {
      return { ok: false, unknown: true, reason: `${UNKNOWN_TRANSFER_REASON} (${err instanceof Error ? err.message : 'Stripe indisponible'})` };
    }
    if (existing) {
      if (existing.amount !== amountCents) {
        return {
          ok: false,
          reason: `Un virement Stripe de ${(existing.amount / 100).toFixed(2)} € existe déjà pour ce lot (${existing.id}), différent du montant du lot : rapprochement manuel`,
        };
      }
      return { ok: true, transferId: existing.id };
    }
  }
  try {
    const transfer = await stripe.transfers.create(
      {
        amount: amountCents,
        currency: env.stripeCurrency,
        destination: profile.stripeAccountId,
        transfer_group: transferGroup(payout.id),
        metadata: { payout_id: payout.id, reference: payout.reference },
      },
      // Lot Y : une clé par essai neuf. Stripe rejoue pendant 24 h la réponse d'une clé déjà
      // vue — un refus certain (solde insuffisant, compte à compléter) se répétait à chaque
      // nouvel essai, et un lot recalculé (autre montant) était refusé pour paramètres
      // différents. La reprise d'un essai au résultat inconnu garde sa clé, après avoir
      // cherché le virement par son groupe (ci-dessus).
      { idempotencyKey: payoutIdempotencyKey(payout.id, payout.keyAttempt) },
    );
    return { ok: true, transferId: transfer.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Échec du transfert Stripe';
    if (transferOutcomeUnknown(err)) return { ok: false, unknown: true, reason: `${UNKNOWN_TRANSFER_REASON} (${message})` };
    return { ok: false, reason: message };
  }
}

/**
 * Attempt (or retry) disbursement of a payout. Valid from `pending`, `failed`, or
 * a stale `processing` (crash recovery).
 *
 * Phase 1 claims the batch atomically (`pending|failed -> processing`) so two
 * administrators, or the scheduler and an administrator, cannot both disburse it.
 * It also re-validates that every attached commission is still `pending`.
 * Phase 2 performs the Stripe transfer outside any transaction, with an idempotency
 * key, and stores the transfer id as soon as it exists.
 * Phase 3 finalises (`paid`, commissions paid, ledger entry) in one transaction.
 *
 * If the process dies after phase 2 but before phase 3, the stored transfer id makes
 * a later attempt skip the transfer and only finalise.
 */
export async function processPayout(id: string): Promise<any> {
  const attemptAt = new Date();

  // Phase 1 — claim + validate.
  const prep = await prisma.$transaction(async (tx) => {
    // Lot M : ligne du lot tenue jusqu'au claim (même ordre que `lockSaleRows` : lot, puis
    // commission) — un remboursement en cours sur une de ses commissions finit d'abord.
    await lockPayoutRow(tx, id);
    let payout = await tx.payout.findUnique({ where: { id }, include: { commissions: true } });
    if (!payout) return { notFound: true as const };

    const staleProcessing =
      payout.status === 'processing' &&
      attemptAt.getTime() - payout.updatedAt.getTime() >= STALE_PROCESSING_MS;
    if (!['pending', 'failed'].includes(payout.status) && !staleProcessing) {
      return { invalid: true as const, status: payout.status };
    }

    // Lot M : le lot ne vire jamais un montant qui ne correspond plus à ses commissions
    // (montant figé avant un remboursement, écriture concurrente) — il est d'abord recalculé.
    if (!staleProcessing && !payoutMatchesCommissions(payout)) {
      await recomputePayout(tx, id);
      payout = await tx.payout.findUniqueOrThrow({ where: { id }, include: { commissions: true } });
      if (payout.status === 'cancelled') return { invalid: true as const, status: payout.status };
    }

    // Compare-and-set: only one caller can move the row out of its current state.
    // Lot Y : un essai neuf (lot en attente ou en échec certain) prend sa propre clé ; la reprise
    // d'un lot resté en cours garde celle de l'essai au résultat inconnu.
    // Un lot d'avant le Lot Y n'a pas de clé mémorisée : la sienne était `payout_<id>` (essai 1).
    const keyAttempt = staleProcessing ? (payout.transferKeyAttempt ?? 1) : payout.attempts + 1;
    const claimed = await tx.payout.updateMany({
      where: { id, status: payout.status, updatedAt: payout.updatedAt },
      data: { status: 'processing', attempts: { increment: 1 }, transferKeyAttempt: keyAttempt, failureReason: null },
    });
    if (claimed.count === 0) {
      return { invalid: true as const, status: 'processing' as const };
    }

    const stale = payout.commissions.filter((c) => c.status !== 'pending');
    if (stale.length > 0) {
      const failed = await tx.payout.update({
        where: { id },
        data: {
          status: 'failed',
          failureReason: `${stale.length} commission(s) ne sont plus dues (remboursées ou déjà payées)`,
        },
        include: { commissions: true },
      });
      return { done: failed };
    }

    return {
      proceed: true as const,
      attempts: payout.attempts + 1,
      keyAttempt,
      amount: Number(payout.amount),
      penalties: Number(payout.penaltyAmount),
      ownerId: payout.ownerId,
      reference: payout.reference,
      stripeTransferId: payout.stripeTransferId,
    };
  });

  if ('notFound' in prep || 'invalid' in prep) return prep;
  if ('done' in prep) return prep.done;

  // Phase 2 — the actual transfer (outside any transaction), unless a previous
  // attempt already moved the money and only crashed before finalising.
  let transferId = prep.stripeTransferId ?? null;
  if (!transferId) {
    const result = await disburse({
      id,
      amount: prep.amount,
      ownerId: prep.ownerId,
      reference: prep.reference,
      keyAttempt: prep.keyAttempt,
    });
    if (!result.ok) {
      // Lot Q : un virement peut-être fait laisse le lot « processing » (remboursements et
      // annulation refusés, 409) ; la reprise d'un lot resté en cours cherche d'abord le
      // virement chez Stripe. Seul un refus certain passe le lot en échec.
      return prisma.payout.update({
        where: { id },
        data: result.unknown
          ? { failureReason: result.reason ?? UNKNOWN_TRANSFER_REASON }
          : { status: 'failed', failureReason: result.reason ?? 'Échec du versement' },
        include: { commissions: true },
      });
    }
    transferId = result.transferId ?? null;
    if (transferId) {
      // Persist the transfer id immediately: if finalisation fails, the retry must
      // not transfer again.
      await prisma.payout.update({ where: { id }, data: { stripeTransferId: transferId } });
    }
  }

  // Phase 3 — finalise.
  return prisma.$transaction(async (tx) => {
    // Lot M : le lot d'abord, puis ses commissions et pénalités (ordre de `lockSaleRows`).
    await lockPayoutRow(tx, id);
    // Lot Q : seul le lot réservé en phase 1 se finalise. Un lot sorti de « processing »
    // entre-temps (ce qui ne doit plus arriver) n'écrit rien : l'argent viré se rapproche à la main.
    const current = await tx.payout.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (current.status !== 'processing') {
      throw new Error(`payout_not_processing: lot ${id} en ${current.status} après le virement ${transferId ?? '(mock)'}`);
    }
    const now = new Date();
    await tx.commission.updateMany({
      where: { payoutId: id, status: 'pending' },
      data: { status: 'paid', paidAt: now },
    });
    // Parts de pénalités compensées : historisées, soldées ou laissées au lot suivant.
    await settlePenaltyOffsets(tx, id, now);
    // Ledger: the owner's due leaves `owner_payable` — the net goes to the owner, the
    // penalties compensated on this batch stay with the platform.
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
        { account: 'owner_payable', amount: -(prep.amount + prep.penalties) },
        { account: 'owner_paid', amount: prep.amount },
        { account: 'host_penalty', amount: prep.penalties },
      ],
    );
    return tx.payout.update({
      where: { id },
      data: {
        status: 'paid',
        attempts: prep.attempts,
        failureReason: null,
        processedAt: now,
        ...(transferId ? { stripeTransferId: transferId } : {}),
      },
      include: { commissions: true },
    });
  });
}

/**
 * Cancel a pending/failed payout, releasing its commissions so they can be re-batched.
 *
 * Lot Q : sous le verrou du lot (comme `processPayout`), avec un passage conditionnel. Sans
 * cela, une annulation lue « pending » pendant que le virement réservait le lot détachait ses
 * commissions puis écrasait « processing » : le virement partait quand même, et les
 * commissions, libres, étaient versées une seconde fois par le lot suivant. Un lot dont un
 * virement Stripe est connu ne s'annule jamais (il se finalise par une reprise).
 */
export async function cancelPayout(id: string): Promise<any> {
  // Lot AB : un lot « échoué » ou « en attente » peut avoir un virement chez Stripe que la base
  // ignore (erreur au résultat mal classé, base restaurée). L'annuler libérait ses commissions,
  // reversées par un nouveau lot : l'hôte était payé deux fois. Vérifié avant le verrou (appel
  // réseau) ; un virement qui partirait ensuite passe le lot « processing », refusé ci-dessous.
  const stripe = getStripe();
  if (stripe) {
    let found: { id: string } | undefined;
    try {
      found = (await stripe.transfers.list({ transfer_group: transferGroup(id), limit: 1 })).data[0];
    } catch {
      throw new ApiError(502, "Stripe ne répond pas : impossible de vérifier qu'aucun virement n'a été fait pour ce lot");
    }
    if (found) return { invalid: true, status: 'processing', transferId: found.id };
  }
  return prisma.$transaction(async (tx) => {
    await lockPayoutRow(tx, id);
    const payout = await tx.payout.findUnique({ where: { id } });
    if (!payout) return { notFound: true };
    if (!['pending', 'failed'].includes(payout.status) || payout.stripeTransferId) {
      return { invalid: true, status: payout.stripeTransferId ? 'processing' : payout.status };
    }
    const claimed = await tx.payout.updateMany({
      where: { id, status: payout.status, stripeTransferId: null },
      data: { status: 'cancelled' },
    });
    if (claimed.count === 0) return { invalid: true, status: 'processing' };
    await tx.commission.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
    await releasePenalties(tx, id);
    return tx.payout.findUniqueOrThrow({ where: { id } });
  });
}

/**
 * Lot Q : reprend les lots restés « processing » au-delà du délai (processus tombé, résultat
 * du virement inconnu). Chaque reprise cherche d'abord le virement chez Stripe : jamais deux
 * virements pour un lot. Appelée par la tâche des versements.
 */
export async function resumeStalePayouts(now = new Date()): Promise<number> {
  const stale = await prisma.payout.findMany({
    where: { status: 'processing', updatedAt: { lte: new Date(now.getTime() - STALE_PROCESSING_MS) } },
    select: { id: true },
  });
  for (const p of stale) await processPayout(p.id);
  return stale.length;
}

import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { ApiError } from './http.js';
import { env } from './env.js';
import { recordLedger } from './ledger.js';
import { recordAudit } from './audit.js';
import { lockPenaltyRows, penaltyRemaining, recomputePayout } from './penalties.js';
import { acceptedSanctions } from './terms.js';
import { sendEmail, penaltyEmailHtml } from './email.js';
import { logger } from './logger.js';
import { getStripe } from './stripe.js';
import { alertAdmins } from './adminAlerts.js';
import { APP_REFUND_METADATA, ORPHAN_REFUND_KIND } from './refunds.js';

/**
 * Pénalité qu'aucun versement ne couvre (DECISIONS_JURIDIQUES § 7.2).
 *
 * Un reste dû qu'aucun versement n'a entamé depuis 60 jours est **facturé** (payable sous
 * 30 jours) ; à l'échéance, **mise en demeure** et, si l'hôte a accepté les CGU qui le
 * prévoient, refus de mettre en ligne de nouveaux sites jusqu'au paiement. L'hôte paie en
 * ligne (PaymentIntent `metadata.kind = 'penalty'`) ; `settlePenaltyPayment` solde la pénalité
 * et écrit le grand-livre (`host_payment` / `host_penalty`) dans la même transaction.
 * Au-delà de 150 € : injonction de payer, décidée par un admin hors application.
 */

const DAY_MS = 86_400_000;
export const PENALTY_UNCOVERED_DAYS = 60;
export const PENALTY_PAYMENT_DAYS = 30;
export const PENALTY_INJUNCTION_AMOUNT = 150;

const fmtMoney = (n: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() }).format(n);
const fmtDay = (d: Date) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(d);

const ownerInclude = { owner: { include: { profile: true } }, offsets: { select: { amount: true } } } as const;
type PenaltyWithOwner = Prisma.HostPenaltyGetPayload<{ include: typeof ownerInclude }>;

/** Renvoie vrai si l'email est parti (lot E : condition d'une mise en demeure). */
async function notifyPenalty(p: PenaltyWithOwner, kind: 'invoice' | 'formal_notice'): Promise<boolean> {
  try {
    const to = p.owner.profile?.email ?? p.owner.email;
    return await sendEmail({
      to,
      subject: kind === 'invoice' ? 'Pénalité d’annulation à régler' : 'Mise en demeure — pénalité d’annulation',
      html: penaltyEmailHtml({
        kind,
        ownerName: p.owner.profile?.fullName ?? '',
        amount: fmtMoney(Number(penaltyRemaining(p))),
        dueDate: p.dueAt ? fmtDay(p.dueAt) : '',
        announceBlock: kind === 'formal_notice' && acceptedSanctions(p.owner.termsVersion),
        payUrl: `${env.appUrl}/owner/commissions`,
      }),
    });
  } catch (err) {
    logger.warn('penalty.notify_failed', { penalty_id: p.id, error: String(err) });
    return false;
  }
}

/**
 * Facture une pénalité encore due (prise atomique : une seule facture). Retourne vrai si cet
 * appel l'a facturée.
 *
 * Lot Y : une pénalité rattachée à un lot qui ne part pas (hôte sans compte de versement prêt,
 * lot `failed`, versements automatiques coupés : lot `pending`) échappait au recouvrement — la
 * facture exigeait `payout_id` nul et rien ne la détachait. Elle est détachée sous verrou (lot
 * recalculé, comme pour le paiement direct) puis facturée ; un lot `processing` ou versé la
 * garde (la compensation est en cours ou faite).
 */
export async function invoicePenalty(id: string, now: Date = new Date(), trigger = 'uncovered'): Promise<boolean> {
  const dueAt = new Date(now.getTime() + PENALTY_PAYMENT_DAYS * DAY_MS);
  const claimed = await prisma.$transaction(async (tx) => {
    await lockPenaltyRows(tx, id);
    const p = await tx.hostPenalty.findUnique({ where: { id }, include: { payout: { select: { status: true } } } });
    if (!p || p.status !== 'pending' || p.invoicedAt) return null;
    let detachedFrom: string | null = null;
    if (p.payoutId) {
      if (!p.payout || !STUCK_PAYOUT_STATUSES.includes(p.payout.status)) return null;
      detachedFrom = p.payoutId;
      await tx.hostPenalty.update({ where: { id }, data: { payoutId: null, offsetAmount: 0 } });
    }
    await tx.hostPenalty.update({ where: { id }, data: { invoicedAt: now, dueAt } });
    // Le lot quitté se recalcule ensuite ; il peut la rattacher à nouveau (une pénalité facturée
    // reste compensable) : la facture et la mise en demeure, elles, sont posées.
    if (detachedFrom) await recomputePayout(tx, detachedFrom);
    return { detachedFrom };
  });
  if (!claimed) return false;
  const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { id }, include: ownerInclude });
  await recordAudit({
    action: 'penalty.invoice',
    targetType: 'host_penalty',
    targetId: id,
    metadata: {
      amount: Number(penaltyRemaining(p)),
      due_at: dueAt.toISOString(),
      owner_id: p.ownerId,
      trigger,
      ...(claimed.detachedFrom ? { detached_from_payout: claimed.detachedFrom } : {}),
    },
  });
  await notifyPenalty(p, 'invoice');
  return true;
}

/** Lot Y : lots qui ne partent pas d'eux-mêmes — une pénalité qui y attend est facturée. */
const STUCK_PAYOUT_STATUSES = ['pending', 'failed'];

/** Facturation des restes dus non couverts depuis 60 jours, puis mise en demeure des échues. */
/** Lot T : un paiement direct ouvert depuis plus longtemps est tenu pour abandonné. */
export const PENALTY_PAYMENT_ABANDON_HOURS = 24;

/**
 * Lot T : paiement direct ouvert puis abandonné par l'hôte. Tant qu'il porte la marque
 * `payment_intent_id`, la pénalité n'est plus compensée sur ses versements — un hôte y échappait
 * en ouvrant le paiement sans le régler. Après `PENALTY_PAYMENT_ABANDON_HOURS`, le paiement est
 * relu chez Stripe : abouti (webhook manqué), il solde la pénalité ; en cours, il attend ; sinon
 * il est annulé et la marque retirée, sous le verrou de la pénalité. La pénalité redevient
 * compensable ; l'hôte peut rouvrir un paiement. Retourne le nombre de paiements libérés.
 */
export async function releaseAbandonedPenaltyPayments(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PENALTY_PAYMENT_ABANDON_HOURS * 3_600_000);
  const stale = await prisma.hostPenalty.findMany({
    where: {
      status: 'pending',
      paymentIntentId: { not: null },
      // Sans date (paiement ouvert avant le lot T) : tenu pour ancien.
      OR: [{ paymentStartedAt: { lte: cutoff } }, { paymentStartedAt: null }],
    },
    select: { id: true, paymentIntentId: true },
    take: 200,
  });
  const stripe = getStripe();
  let released = 0;
  for (const p of stale) {
    const intentId = p.paymentIntentId!;
    if (stripe) {
      try {
        const intent = await stripe.paymentIntents.retrieve(intentId);
        if (intent.status === 'succeeded') {
          await onPenaltyPaymentSucceeded(intent, p.id);
          continue;
        }
        if (intent.status === 'processing' || intent.status === 'requires_capture') continue;
        if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intentId);
      } catch (err) {
        // Annulation refusée (paiement abouti entre-temps…) : on réessaiera au passage suivant.
        logger.warn('penalty.payment_release_failed', { penalty_id: p.id, error: err instanceof Error ? err.message : String(err) });
        continue;
      }
    }
    const done = await prisma.$transaction(async (tx) => {
      await lockPenaltyRows(tx, p.id);
      const r = await tx.hostPenalty.updateMany({
        where: { id: p.id, status: 'pending', paymentIntentId: intentId },
        data: { paymentIntentId: null },
      });
      return r.count === 1;
    });
    if (!done) continue;
    released += 1;
    await recordAudit({
      actorId: null,
      action: 'penalty.payment_released',
      targetType: 'host_penalty',
      targetId: p.id,
      metadata: { payment_intent: intentId },
    });
  }
  return released;
}

export async function runPenaltyRecovery(
  now: Date = new Date(),
): Promise<{ invoiced: number; noticed: number; payments_released: number }> {
  const paymentsReleased = await releaseAbandonedPenaltyPayments(now);
  const cutoff = new Date(now.getTime() - PENALTY_UNCOVERED_DAYS * DAY_MS);
  const uncovered = await prisma.hostPenalty.findMany({
    where: {
      status: 'pending',
      invoicedAt: null,
      // Lot Y : hors lot, ou dans un lot qui ne part pas (en attente ou en échec).
      OR: [{ payoutId: null }, { payout: { status: { in: STUCK_PAYOUT_STATUSES } } }],
      createdAt: { lte: cutoff },
      offsets: { none: { createdAt: { gt: cutoff } } },
    },
    select: { id: true },
    take: 200,
  });
  let invoiced = 0;
  for (const { id } of uncovered) if (await invoicePenalty(id, now)) invoiced += 1;

  const overdue = await prisma.hostPenalty.findMany({
    where: { status: 'pending', formalNoticeAt: null, dueAt: { lte: now } },
    select: { id: true },
    take: 200,
  });
  let noticed = 0;
  for (const { id } of overdue) {
    const claim = await prisma.hostPenalty.updateMany({
      where: { id, status: 'pending', formalNoticeAt: null },
      data: { formalNoticeAt: now },
    });
    if (claim.count === 0) continue;
    const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { id }, include: ownerInclude });
    // Lot E : la mise en demeure n'existe que si l'email est parti — sinon elle bloquerait
    // les nouveaux sites de l'hôte sans qu'il en ait été averti. Le passage suivant la refait.
    if (!(await notifyPenalty(p, 'formal_notice'))) {
      await prisma.hostPenalty.updateMany({ where: { id, formalNoticeAt: now }, data: { formalNoticeAt: null } });
      logger.warn('penalty.formal_notice_not_sent', { penalty_id: id });
      continue;
    }
    const remaining = Number(penaltyRemaining(p));
    await recordAudit({
      action: 'penalty.formal_notice',
      targetType: 'host_penalty',
      targetId: id,
      metadata: {
        amount: remaining,
        owner_id: p.ownerId,
        blocks_new_sites: acceptedSanctions(p.owner.termsVersion),
        injunction_eligible: remaining >= PENALTY_INJUNCTION_AMOUNT,
      },
    });
    noticed += 1;
  }
  return { invoiced, noticed, payments_released: paymentsReleased };
}

/** Pénalité mise en demeure qui bloque la mise en ligne de nouveaux sites (§ 7.2), sinon null. */
export async function penaltyBlock(ownerId: string) {
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { termsVersion: true } });
  if (!acceptedSanctions(owner?.termsVersion)) return null;
  return prisma.hostPenalty.findFirst({
    where: { ownerId, status: 'pending', formalNoticeAt: { not: null } },
    select: { id: true },
  });
}

export async function assertNoPenaltyBlock(ownerId: string) {
  if (await penaltyBlock(ownerId)) {
    throw new ApiError(
      403,
      'Une pénalité d’annulation reste impayée après mise en demeure : réglez-la (page Commissions) pour mettre en ligne une nouvelle conciergerie.',
    );
  }
}

type PenaltyWithPayout = Prisma.HostPenaltyGetPayload<{ include: { payout: true; offsets: { select: { amount: true } } } }>;

/**
 * Prépare le paiement direct d'une pénalité par son hôte : la sort du lot non versé qui la
 * compensait (lot recalculé) et, dans la même transaction, ouvre le paiement (`open`, qui pose
 * `payment_intent_id`). Lot M : lot puis pénalité sont verrouillés (`lockPenaltyRows`) et la
 * marque du paiement direct est posée avant de relâcher le verrou — aucun lot ne peut plus
 * compenser une part de la pénalité entre la création du paiement et son règlement (l'hôte
 * paierait alors plus que ce qui reste dû). Retourne ce qui reste à payer.
 */
export async function preparePenaltyPayment<T = undefined>(
  id: string,
  ownerId: string,
  open?: (tx: Prisma.TransactionClient, penalty: PenaltyWithPayout, remaining: Prisma.Decimal) => Promise<T>,
) {
  return prisma.$transaction(
    async (tx) => {
      await lockPenaltyRows(tx, id);
      const p = await tx.hostPenalty.findUnique({ where: { id }, include: { payout: true, offsets: { select: { amount: true } } } });
      if (!p || p.ownerId !== ownerId) throw new ApiError(404, 'Pénalité introuvable');
      if (p.status !== 'pending') throw new ApiError(409, 'Cette pénalité n’est plus due');
      if (p.payout && !['pending', 'failed', 'cancelled'].includes(p.payout.status)) {
        throw new ApiError(409, 'Le versement qui compense cette pénalité est en cours : réessayez dans quelques minutes');
      }
      let detachedFrom: string | null = null;
      if (p.payoutId) {
        await tx.hostPenalty.update({ where: { id }, data: { payoutId: null, offsetAmount: 0 } });
        if (p.payout && ['pending', 'failed'].includes(p.payout.status)) detachedFrom = p.payoutId;
      }
      const remaining = penaltyRemaining(p);
      const opened = open ? await open(tx, p, remaining) : undefined;
      // Lot T : le lot se recalcule APRÈS l'ouverture du paiement, qui marque la pénalité
      // (`payment_intent_id`). Avant, le recalcul la rattachait aussitôt au lot qu'elle venait
      // de quitter : compensée au versement puis payée par carte, elle était perçue deux fois.
      if (detachedFrom) await recomputePayout(tx, detachedFrom);
      return { penalty: p, remaining, opened };
    },
    // L'appel Stripe (`open`) se fait sous le verrou : laisser le temps au réseau.
    { maxWait: 10_000, timeout: 60_000 },
  );
}

/**
 * Solde une pénalité payée directement (claim atomique `pending → settled`, un seul gagnant
 * entre /confirm et le webhook) et écrit le grand-livre dans la même transaction. Rejouable.
 *
 * Lot M : `amountReceived` (euros, `amount_received` du PaymentIntent) est comparé au reste
 * dû. Moins ⇒ rien n'est soldé (erreur journalisée, traitement manuel) ; plus ⇒ la pénalité
 * est soldée et l'excédent tracé au journal (`penalty.pay`, `excess`) pour être rendu.
 */
export async function settlePenaltyPayment(id: string, opts: { now?: Date; amountReceived?: number } = {}) {
  const now = opts.now ?? new Date();
  let excess = 0;
  const won = await prisma.$transaction(async (tx) => {
    await lockPenaltyRows(tx, id);
    const p = await tx.hostPenalty.findUnique({ where: { id }, include: { payout: true, offsets: { select: { amount: true } } } });
    if (!p) throw new ApiError(404, 'Pénalité introuvable');
    if (p.status !== 'pending') return false;
    // Rattachée à un lot en cours de virement : il compense la pénalité, le paiement attendra.
    const detachable = !p.payoutId || !p.payout || ['pending', 'failed', 'cancelled'].includes(p.payout.status);
    if (!detachable) throw new ApiError(409, 'Le versement qui compense cette pénalité est en cours : réessayez dans quelques minutes');
    const paid = penaltyRemaining(p);
    if (opts.amountReceived !== undefined) {
      const received = new Prisma.Decimal(opts.amountReceived);
      if (received.lessThan(paid)) {
        logger.error('penalty.payment_short', { penalty_id: id, received: opts.amountReceived, due: Number(paid) });
        return false;
      }
      excess = Number(received.sub(paid));
    }
    // Lot T : soldée et sortie de son lot non versé d'un seul passage, PUIS le lot est
    // recalculé — une pénalité soldée n'y est plus rattachable. Avant, le détachement suivi du
    // recalcul la rattachait de nouveau, et la prise conditionnelle échouait (409).
    const claim = await tx.hostPenalty.updateMany({
      where: { id, status: 'pending', payoutId: p.payoutId },
      data: { status: 'settled', settledAt: now, paidAt: now, paidAmount: paid, offsetAmount: 0, payoutId: null },
    });
    if (claim.count === 0) throw new ApiError(409, 'Cette pénalité vient de changer : réessayez');
    if (p.payoutId && p.payout && ['pending', 'failed'].includes(p.payout.status)) await recomputePayout(tx, p.payoutId);
    await recordLedger(
      tx,
      {
        entryType: 'payment',
        occurredAt: now,
        reference: `PEN-${id.slice(0, 8).toUpperCase()}`,
        description: 'Paiement direct pénalité hôte',
        ownerId: p.ownerId,
        reservationId: p.reservationId,
      },
      [
        { account: 'host_payment', amount: Number(paid) },
        { account: 'host_penalty', amount: Number(paid) },
      ],
    );
    return true;
  });
  const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { id } });
  if (!won && p.status !== 'settled') throw new ApiError(409, 'Cette pénalité n’est plus due');
  if (won) {
    await recordAudit({
      actorId: p.ownerId,
      action: 'penalty.pay',
      targetType: 'host_penalty',
      targetId: id,
      metadata: { amount: Number(p.paidAmount ?? 0), payment_intent_id: p.paymentIntentId, ...(excess > 0 ? { excess } : {}) },
    });
    if (excess > 0) logger.error('penalty.payment_excess', { penalty_id: id, excess });
  }
  return p;
}

/**
 * Lot AC (M4) : un paiement de pénalité qui aboutit alors que la pénalité n'est plus due —
 * remise par un admin pendant le paiement, soldée entre-temps par un versement, inconnue — ou
 * qui encaisse moins que le dû n'était ni écrit, ni rendu, ni signalé. Il est rendu en entier
 * (sans écriture : aucune vente n'a été écrite), tracé `penalty.orphan_refund` une fois par
 * paiement, et les admins sont prévenus. Un paiement insuffisant libère aussi la pénalité
 * (`payment_intent_id` retiré) : elle reste due, payable de nouveau ou compensable.
 * Un paiement qui a soldé la pénalité, ou dont le lot de compensation est en cours de virement
 * (il sera repris plus tard), n'est pas rendu. Retourne true si un remboursement a été émis.
 */
export async function refundOrphanPenaltyPayment(
  intent: { id: string; amount_received?: number | null },
  penaltyId: string,
): Promise<boolean> {
  const stripe = getStripe();
  if (!stripe || !intent.amount_received) return false;
  const p = /^[0-9a-f-]{36}$/i.test(penaltyId)
    ? await prisma.hostPenalty.findUnique({ where: { id: penaltyId }, include: { payout: true, offsets: { select: { amount: true } } } })
    : null;
  const received = new Prisma.Decimal(intent.amount_received).div(100);
  let reason: 'unknown' | 'waived' | 'settled' | 'short' | null = null;
  if (!p) reason = 'unknown';
  else if (p.status === 'waived') reason = 'waived';
  else if (p.status === 'settled') reason = p.paymentIntentId === intent.id && p.paidAt ? null : 'settled';
  else if (p.payout && p.payout.status === 'processing') reason = null;
  else if (received.lessThan(penaltyRemaining(p))) reason = 'short';
  if (!reason) return false;

  await stripe.refunds.create(
    { payment_intent: intent.id, amount: intent.amount_received, metadata: { ...APP_REFUND_METADATA, kind: ORPHAN_REFUND_KIND } },
    { idempotencyKey: `penalty_orphan_${intent.id}` },
  );
  if (reason === 'short') {
    await prisma.$transaction(async (tx) => {
      await lockPenaltyRows(tx, penaltyId);
      await tx.hostPenalty.updateMany({ where: { id: penaltyId, status: 'pending', paymentIntentId: intent.id }, data: { paymentIntentId: null } });
    });
  }
  const amount = Number(received);
  const already = await prisma.auditLog.count({
    where: { action: 'penalty.orphan_refund', metadata: { path: ['payment_intent'], equals: intent.id } },
  });
  if (already > 0) return true;
  await recordAudit({
    actorId: null,
    action: 'penalty.orphan_refund',
    targetType: 'host_penalty',
    targetId: p?.id ?? null,
    metadata: { payment_intent: intent.id, amount, reason },
  });
  const why = {
    unknown: 'la pénalité est introuvable',
    waived: 'la pénalité avait été remise entre-temps',
    settled: 'la pénalité avait déjà été soldée (compensation sur un versement)',
    short: 'le montant encaissé était inférieur au reste dû ; la pénalité reste due',
  }[reason];
  await alertAdmins("Paiement de pénalité rendu à l'hôte", [
    `Un paiement de ${amount.toFixed(2)} € (${intent.id}) a abouti sur la pénalité ${penaltyId}, mais ${why}.`,
    "Il a été remboursé en entier à l'hôte ; aucune écriture comptable n'était à faire.",
  ]);
  return true;
}

/**
 * Paiement de pénalité abouti (webhook, reprise d'un paiement ouvert) : soldé s'il est dû,
 * sinon rendu (`refundOrphanPenaltyPayment`). Un refus métier sans remboursement est relancé.
 */
export async function onPenaltyPaymentSucceeded(
  intent: { id: string; amount_received?: number | null },
  penaltyId: string,
): Promise<'settled' | 'refunded'> {
  let refusal: unknown = null;
  try {
    await settlePenaltyPayment(penaltyId, {
      amountReceived: intent.amount_received != null ? intent.amount_received / 100 : undefined,
    });
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err;
    refusal = err;
  }
  if (await refundOrphanPenaltyPayment(intent, penaltyId)) return 'refunded';
  if (refusal) throw refusal;
  return 'settled';
}

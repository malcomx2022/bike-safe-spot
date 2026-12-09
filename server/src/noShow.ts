import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { acquiredAmount, recordRefund, refundReservation } from './refunds.js';
import { noShowReletEmailHtml, sendEmail } from './email.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';
import { env } from './env.js';

/**
 * Non-présentation (P1-11, DECISIONS_JURIDIQUES § 2.2-2.3) : ce qui l'entoure, hors du
 * constat lui-même (`routes/reservations.ts`).
 *
 * - **Contact** : l'hôte trace au moins deux tentatives de joindre le cycliste (email, SMS,
 *   téléphone) après l'heure de début ; sans elles, pas de constat.
 * - **Place relouée** : si la place libérée est relouée et qu'elle était nécessaire (site
 *   complet sur le créneau), les frais retenus sont réduits de ce que la relocation a
 *   rapporté sur ce créneau — pas de double recette. Le front reprend la règle du contact
 *   (`src/lib/hostDecisions.ts`).
 */

export const NO_SHOW_CONTACTS_REQUIRED = 2;
/** Au-delà, une tentative de plus n'apprend rien : borne contre l'envoi d'emails en rafale. */
export const MAX_CONTACT_ATTEMPTS = 5;
export const CONTACT_CHANNELS = ['email', 'sms', 'phone'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/** Non-présentations encore examinées après leur fin (relocations payées en retard, reprises). */
export const RELET_LOOKBACK_DAYS = 7;
const CLAIM_STALE_MS = 15 * 60_000;
/** Réservations payées qui occupent une place (les annulées la libèrent). */
const PAID_OCCUPYING = ['confirmed', 'in_progress', 'completed'];

const round2 = (n: number) => Math.round(n * 100) / 100;

type Db = Prisma.TransactionClient;

/** Tentatives de contact qui comptent pour le constat : celles faites depuis l'heure de début. */
export function countContactAttempts(reservationId: string, since: Date, db: Db = prisma): Promise<number> {
  return db.noShowContact.count({ where: { reservationId, createdAt: { gte: since } } });
}

/**
 * Occupation maximale du site sur [start, end) : réservations payées et blocages de l'hôte.
 * Un simple comptage des chevauchements surestimerait l'occupation (deux réservations
 * successives ne prennent qu'une place) ; on balaie donc le créneau.
 */
export async function peakPaidOccupancy(conciergeId: string, start: Date, end: Date, db: Db = prisma): Promise<number> {
  const overlap = { startDate: { lt: end }, endDate: { gt: start } };
  const [reservations, blocks] = await Promise.all([
    db.reservation.findMany({
      where: { conciergeId, status: { in: PAID_OCCUPYING }, ...overlap },
      select: { startDate: true, endDate: true },
    }),
    db.capacityBlock.findMany({ where: { conciergeId, ...overlap }, select: { startDate: true, endDate: true, spots: true } }),
  ]);
  const events: Array<[number, number]> = [];
  const add = (s: Date, e: Date, w: number) => {
    events.push([Math.max(s.getTime(), start.getTime()), w]);
    events.push([Math.min(e.getTime(), end.getTime()), -w]);
  };
  for (const r of reservations) add(r.startDate, r.endDate, 1);
  for (const b of blocks) add(b.startDate, b.endDate, b.spots);
  // À instant égal, une place libérée l'est avant d'être reprise.
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const [, w] of events) {
    current += w;
    peak = Math.max(peak, current);
  }
  return peak;
}

const fmtDate = (d: Date) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d);
const fmtMoney = (n: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() }).format(n);

/**
 * Examine les non-présentations récentes : relocations à constater, remboursements à émettre.
 * Tâche des rappels (scheduler) et `POST /admin/reminders/run` ; aussi lancée après chaque
 * paiement de réservation. Sans danger sur plusieurs instances : chaque non-présentation est
 * prise (`relet_claimed_at`) avant d'être traitée. Retourne le nombre de remboursements émis.
 */
export async function creditNoShowRelets(now = new Date(), conciergeId?: string): Promise<number> {
  const noShows = await prisma.reservation.findMany({
    where: {
      ...(conciergeId ? { conciergeId } : {}),
      noShowAt: { not: null },
      cancellationReason: 'no_show',
      paymentStatus: { in: ['paid', 'partially_refunded'] },
      OR: [
        { endDate: { gt: new Date(now.getTime() - RELET_LOOKBACK_DAYS * 86_400_000) } },
        { reletCredits: { some: { status: 'pending' } } },
      ],
    },
    select: { id: true },
    orderBy: { noShowAt: 'asc' },
    take: 200,
  });
  let refunded = 0;
  for (const { id } of noShows) {
    try {
      refunded += await creditOne(id, now);
    } catch (err) {
      logger.error('no_show.relet_failed', { reservation_id: id, error: String(err) });
    }
  }
  return refunded;
}

async function creditOne(id: string, now: Date): Promise<number> {
  const claim = await prisma.reservation.updateMany({
    where: { id, OR: [{ reletClaimedAt: null }, { reletClaimedAt: { lt: new Date(now.getTime() - CLAIM_STALE_MS) } }] },
    data: { reletClaimedAt: now },
  });
  if (claim.count !== 1) return 0;
  try {
    await findRelets(id, now);
    const pending = await prisma.noShowRelet.findMany({
      where: { noShowReservationId: id, status: 'pending' },
      orderBy: { createdAt: 'asc' },
    });
    let refunded = 0;
    for (const row of pending) {
      if (await refundRelet(row, now)) refunded += 1;
    }
    return refunded;
  } finally {
    await prisma.reservation.update({ where: { id }, data: { reletClaimedAt: null } });
  }
}

/**
 * Relocation : une réservation payée du même site, prise **après** le constat (avant, la
 * place n'était pas libre pour elle), qui chevauche le reste du créneau abandonné — une
 * période de pass ne compte que si le pass lui-même a été souscrit après le constat. Elle ne
 * compte que si la place était nécessaire : sur le chevauchement, le site est complet.
 * Le crédit est ce que la relocation a rapporté sur ce chevauchement (au prorata du temps).
 */
async function findRelets(id: string, now: Date) {
  const ns = await prisma.reservation.findUniqueOrThrow({ where: { id }, include: { concierge: true } });
  if (!ns.noShowAt) return;
  const candidates = await prisma.reservation.findMany({
    where: {
      conciergeId: ns.conciergeId,
      id: { not: id },
      status: { in: PAID_OCCUPYING },
      createdAt: { gt: ns.noShowAt },
      startDate: { lt: ns.endDate },
      endDate: { gt: ns.noShowAt },
      reletOf: { is: null },
      // Lot AC (M5) : le renouvellement d'un pass souscrit avant le constat n'est pas une
      // relocation — la place était déjà prise par l'abonnement, avec ou sans l'absent.
      OR: [{ passId: null }, { pass: { createdAt: { gt: ns.noShowAt } } }],
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const r of candidates) {
    const from = new Date(Math.max(ns.noShowAt.getTime(), r.startDate.getTime()));
    const to = new Date(Math.min(ns.endDate.getTime(), r.endDate.getTime()));
    const duration = r.endDate.getTime() - r.startDate.getTime();
    if (to <= from || duration <= 0) continue;
    const peak = await peakPaidOccupancy(ns.conciergeId, from, to);
    const needed = peak >= ns.concierge.availableCapacity;
    const amount = needed ? round2((Number(r.totalAmount) * (to.getTime() - from.getTime())) / duration) : 0;
    try {
      await prisma.noShowRelet.create({
        data: {
          noShowReservationId: id,
          reletReservationId: r.id,
          status: amount > 0 ? 'pending' : 'void',
          amount,
          processedAt: amount > 0 ? null : now,
        },
      });
    } catch (err) {
      // Une réservation ne reloue qu'une non-présentation : déjà rattachée ailleurs.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
  }
}

/** Émet un crédit : même ordre que tout remboursement (garde du lot, reprise, Stripe, écriture). */
async function refundRelet(row: { id: string; noShowReservationId: string; reletReservationId: string; amount: Prisma.Decimal }, now: Date) {
  const ns = await prisma.reservation.findUniqueOrThrow({
    where: { id: row.noShowReservationId },
    include: { concierge: true, commission: { include: { payout: true } }, cyclist: { include: { profile: true } } },
  });
  const refund = round2(Math.min(Number(row.amount), acquiredAmount(ns)));
  if (refund <= 0) {
    // Plus rien d'acquis (remboursé entre-temps : litige, admin, relocation précédente).
    await prisma.noShowRelet.updateMany({ where: { id: row.id, status: 'pending' }, data: { status: 'void', processedAt: now } });
    return false;
  }
  // Lot A : remboursement, reprise et écriture sous le verrou de la réservation absente ; le
  // crédit est relu dans la transaction (un crédit déjà traité n'émet rien chez Stripe).
  // ponytail: une non-présentation n'est jamais une période de pass (refusée au constat).
  await refundReservation({
    reservationId: ns.id,
    key: `no_show_relet_${row.id}`,
    load: (tx) => tx.reservation.findUnique({ where: { id: ns.id }, include: { commission: { include: { payout: true } } } }),
    plan: async (r, tx) => {
      const fresh = await tx.noShowRelet.findUniqueOrThrow({ where: { id: row.id } });
      if (fresh.status !== 'pending') throw new Error(`Relocation ${row.id} déjà traitée`);
      if (round2(Math.min(Number(row.amount), acquiredAmount(r))) !== refund) {
        throw new Error(`Relocation ${row.id} : montant changé, reprise au prochain passage`);
      }
      return { refund, rule: 'prorata' };
    },
    write: async (tx, r, amount, stripeIds) => {
      await tx.noShowRelet.update({ where: { id: row.id }, data: { status: 'refunded', amount, processedAt: now } });
      await recordRefund(tx, {
        reservation: r,
        refund: amount,
        rule: 'prorata',
        cancellation: false,
        fromCancellationFee: true,
        ...stripeIds,
        description: 'Place relouée après non-présentation — frais réduits',
      });
    },
  });
  await recordAudit({
    action: 'reservation.no_show_relet',
    targetType: 'reservation',
    targetId: ns.id,
    metadata: { refund_amount: refund, relet_reservation_id: row.reletReservationId, concierge_id: ns.conciergeId },
  });
  const profile = ns.cyclist?.profile;
  if (profile?.email) {
    await sendEmail({
      to: profile.email,
      subject: `Frais de non-présentation réduits — ${ns.concierge.name}`,
      html: noShowReletEmailHtml({
        cyclistName: profile.fullName ?? '',
        conciergeName: ns.concierge.name,
        start: fmtDate(ns.startDate),
        refund: fmtMoney(refund),
      }),
    }).catch((err) => logger.warn('no_show.relet_email_failed', { reservation_id: ns.id, error: String(err) }));
  }
  return true;
}

import { Prisma, type PassPlan } from '@prisma/client';
import { bookedTermsOf } from './bookingTerms.js';
import type Stripe from 'stripe';
import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import { env } from './env.js';
import { ApiError } from './http.js';
import { logger } from './logger.js';
import { emitAvailabilityChanged } from './events.js';
import { commissionTerms, recordSale } from './settlement.js';
import { pickPinCode } from './routes/reservations.js';
import { computeOccupancy } from './availability.js';
import { assertNoOverstayRestriction } from './overstay.js';
import { assertSiteBookable, assertSiteNotClosed } from './sanctions.js';
import { SUBSCRIPTION_MONTHS } from './pricing.js';
import { refundOrphanPassInvoice } from './stripeSync.js';
import { getSettings } from './platformSettings.js';

/**
 * Lot B3 — pass vendus en abonnement Stripe.
 *
 * D5 : chaque facture payée crée **une réservation-période** réglée (commission + grand-livre
 * via `recordSale`, comme une réservation ponctuelle). `reservations.stripe_invoice_id`
 * (unique) rend l'écriture idempotente : un webhook rejoué n'écrit jamais deux fois.
 * L'accès suit la réservation-période (son code de validation) : sans facture payée, pas
 * de nouvelle période, donc pas d'accès.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY_MS = 86_400_000;

/**
 * Lot AM (L215-1) : une reconduction sans rappel préalable ouvre la résiliation à tout moment.
 * Le rappel vaut pour la période qui finit à `renewalNoticeFor` ; la suivante commence à cette fin.
 */
export function renewalWithoutNotice(p: { renewalNoticeFor: Date | null }, periodStart: Date): boolean {
  return !p.renewalNoticeFor || Math.abs(p.renewalNoticeFor.getTime() - periodStart.getTime()) > DAY_MS;
}
const OPEN_STATUSES = ['pending', 'active', 'past_due'];

/** Formules vendues en abonnement : intervalle Stripe et nombre de mensualités du site (D1). */
const SUBSCRIPTION_PLANS: Record<string, { interval: 'month' | 'year'; months: number }> = {
  monthly: { interval: 'month', months: SUBSCRIPTION_MONTHS.monthly },
  // 10 × le mensuel du site : « 2 mois offerts » (décision du 2026-11-29). Barème : pricing.ts.
  yearly: { interval: 'year', months: SUBSCRIPTION_MONTHS.yearly },
};

/** Prix d'une période : prix du plan s'il est fixé, sinon dérivé du `monthly_rate` du site. */
export function passPrice(plan: Pick<PassPlan, 'code' | 'price'>, monthlyRate: number | null): number {
  const sub = SUBSCRIPTION_PLANS[plan.code];
  if (!sub) throw new ApiError(400, 'Cette formule ne se souscrit pas en abonnement');
  if (plan.price !== null) return round2(Number(plan.price));
  if (!monthlyRate || monthlyRate <= 0) throw new ApiError(400, 'Ce site ne propose pas de pass');
  return round2(monthlyRate * sub.months);
}

const passInclude = {
  plan: true,
  concierge: { select: { id: true, name: true, address: true, city: true } },
} as const;

async function ensureCustomer(stripe: Stripe, userId: string): Promise<string> {
  const profile = await prisma.profile.findUnique({ where: { id: userId } });
  if (profile?.stripeCustomerId) return profile.stripeCustomerId;
  const customer = await stripe.customers.create(
    { email: profile?.email, name: profile?.fullName ?? undefined, metadata: { userId } },
    { idempotencyKey: `customer_${userId}` },
  );
  await prisma.profile.update({ where: { id: userId }, data: { stripeCustomerId: customer.id } });
  return customer.id;
}

/** Produit Stripe à id fixe par formule : retrouvé ou créé, jamais stocké en base. */
async function ensureProduct(stripe: Stripe, plan: PassPlan): Promise<string> {
  const id = `bikeconciergerie_pass_${plan.code}`;
  try {
    return (await stripe.products.retrieve(id)).id;
  } catch {
    return (await stripe.products.create({ id, name: plan.name })).id;
  }
}

/**
 * Souscrit un pass. Un seul pass ouvert par cycliste et par site (409 sinon), vérifié sous
 * verrou pour qu'un double clic ne crée pas deux abonnements.
 * Anti-surbooking : la première période ([maintenant, + durée de la formule)) doit avoir une
 * place libre (409 sinon). Contrôle et création dans une transaction sérialisable, comme
 * `POST /reservations` ; le pass `pending` retient ensuite sa place (`countPassHolds`)
 * jusqu'à sa réservation-période.
 * - Stripe : abonnement `default_incomplete` ⇒ `client_secret` de la première facture ; le
 *   pass devient actif au webhook `invoice.paid`.
 * - Mock (dev/test seulement, interdit en production) : première période payée tout de suite.
 */
export async function startPass(userId: string, input: { planCode: string; conciergeId: string; immediateStart: boolean }) {
  // Lot AM (L221-25) : le pass commence dès le paiement, donc avant la fin du délai de
  // rétractation — seulement à la demande expresse du cycliste, horodatée ici.
  if (input.immediateStart !== true) {
    throw new ApiError(400, 'Cochez la demande de démarrage immédiat du pass pour le souscrire');
  }
  // Lot Z : le réglage plateforme `passes_enabled` n'était vérifié par aucune route. Seule la
  // souscription est refusée : les pass en cours (renouvellements, paiements repris) continuent.
  if (!(await getSettings()).passes_enabled) throw new ApiError(403, 'Les pass sont désactivés');
  const plan = await prisma.passPlan.findUnique({ where: { code: input.planCode } });
  if (!plan || !plan.isActive) throw new ApiError(404, 'Formule introuvable');
  const site = await prisma.conciergeService.findUnique({ where: { id: input.conciergeId } });
  if (site) assertSiteNotClosed(site);
  if (!site || !site.isActive || site.approvalStatus !== 'approved') throw new ApiError(404, 'Conciergerie introuvable');
  // Recouvrement et sanctions (DECISIONS_JURIDIQUES § 7.1, 7.3).
  assertSiteBookable(site);
  await assertNoOverstayRestriction(userId);
  const amount = passPrice(plan, site.monthlyRate === null ? null : Number(site.monthlyRate));

  const pass = await prisma
    .$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`pass:${userId}:${site.id}`}))`;
        const open = await tx.pass.findFirst({ where: { userId, conciergeId: site.id, status: { in: OPEN_STATUSES } } });
        if (open) throw new ApiError(409, 'Vous avez déjà un pass en cours sur ce site');
        const start = new Date();
        const end = new Date(start.getTime() + plan.durationDays * 86_400_000);
        if ((await computeOccupancy(site.id, start, end, tx)) >= site.availableCapacity) {
          throw new ApiError(409, 'Plus de place disponible sur ce site pour ce pass');
        }
        return tx.pass.create({
          data: { userId, planId: plan.id, conciergeId: site.id, status: 'pending', autoRenew: true, immediateStartRequestedAt: start },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((err) => {
      // Deux demandes concurrentes pour la dernière place : une seule passe, l'autre réessaie.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
        throw new ApiError(409, 'Ce site vient de recevoir une autre demande : réessayez');
      }
      throw err;
    });

  const stripe = getStripe();
  if (!stripe) {
    const start = new Date();
    const end = new Date(start.getTime() + plan.durationDays * 86_400_000);
    await recordPassPeriod({ passId: pass.id, invoiceId: `mock_${pass.id}_1`, amount, periodStart: start, periodEnd: end });
    return { pass: await prisma.pass.findUniqueOrThrow({ where: { id: pass.id }, include: passInclude }), clientSecret: null, amount };
  }

  try {
    const subscription = await stripe.subscriptions.create(
      {
        customer: await ensureCustomer(stripe, userId),
        items: [
          {
            price_data: {
              currency: env.stripeCurrency,
              product: await ensureProduct(stripe, plan),
              unit_amount: Math.round(amount * 100),
              recurring: { interval: SUBSCRIPTION_PLANS[plan.code].interval },
            },
          },
        ],
        payment_behavior: 'default_incomplete',
        payment_settings: { save_default_payment_method: 'on_subscription' },
        expand: ['latest_invoice.confirmation_secret'],
        metadata: { passId: pass.id },
      },
      { idempotencyKey: `pass_${pass.id}` },
    );
    await prisma.pass.update({ where: { id: pass.id }, data: { stripeSubscriptionId: subscription.id } });
    const invoice = subscription.latest_invoice as Stripe.Invoice | null;
    return {
      pass: await prisma.pass.findUniqueOrThrow({ where: { id: pass.id }, include: passInclude }),
      clientSecret: invoice?.confirmation_secret?.client_secret ?? null,
      amount,
    };
  } catch (err) {
    await prisma.pass.update({ where: { id: pass.id }, data: { status: 'cancelled', autoRenew: false } });
    logger.error('pass.subscription_create_failed', { pass_id: pass.id, error: err instanceof Error ? err.message : String(err) });
    throw new ApiError(502, "L'abonnement n'a pas pu être créé");
  }
}

/**
 * Écrit une période payée : réservation `confirmed`/`paid` (avec son code de validation),
 * commission et grand-livre, pass actif jusqu'à la fin de la période. Idempotent par
 * facture (contrôle puis contrainte unique). Retourne null si déjà écrite.
 *
 * ponytail: la capacité est vérifiée à la souscription (`startPass`), pas ici — le titulaire
 * d'un pass garde sa place au renouvellement ; si cela crée du surbooking, réserver la période suivante dès le paiement.
 */
export async function recordPassPeriod(p: {
  passId: string;
  invoiceId: string;
  amount: number;
  periodStart: Date;
  periodEnd: Date;
}) {
  const pass = await prisma.pass.findUnique({ where: { id: p.passId }, include: { concierge: true, plan: { select: { code: true } } } });
  if (!pass?.concierge) {
    logger.warn('pass.period_without_site', { pass_id: p.passId, invoice_id: p.invoiceId });
    return null;
  }
  if (await prisma.reservation.findUnique({ where: { stripeInvoiceId: p.invoiceId } })) return null;

  const site = pass.concierge;
  const terms = await commissionTerms();
  const pinCode = await pickPinCode(site.id);
  try {
    const reservation = await prisma.$transaction(async (tx) => {
      const r = await tx.reservation.create({
        data: {
          cyclistId: pass.userId,
          conciergeId: site.id,
          startDate: p.periodStart,
          endDate: p.periodEnd,
          totalAmount: round2(p.amount),
          ...bookedTermsOf(site),
          status: 'confirmed',
          paymentStatus: 'paid',
          passId: pass.id,
          stripeInvoiceId: p.invoiceId,
        },
      });
      await tx.validationCode.create({
        data: { reservationId: r.id, qrCode: `BIKE-${r.id}-${pinCode}-${Date.now()}`, pinCode },
      });
      await recordSale(tx, {
        reservationId: r.id,
        ownerId: site.ownerId,
        total: round2(p.amount),
        terms,
        description: 'Paiement pass (période)',
      });
      // Lot Y : le pass est relu sous verrou — deux factures livrées ensemble ne s'écrasent pas.
      await tx.$queryRaw`SELECT id FROM passes WHERE id = ${pass.id}::uuid FOR UPDATE`;
      const cur = await tx.pass.findUniqueOrThrow({ where: { id: pass.id } });
      // Lot AM (L215-1) : reconduction d'un pass annuel. Sans rappel parti pour la fin de la
      // période précédente, il devient résiliable à tout moment ; avec, la faculté retombe.
      const renewal = pass.plan.code === 'yearly' && !!cur.startsAt && p.periodStart.getTime() > cur.startsAt.getTime() + DAY_MS;
      await tx.pass.update({
        where: { id: pass.id },
        data: {
          // Un événement en retard ne ressuscite pas un pass résilié.
          status: ['cancelled', 'expired'].includes(cur.status) ? cur.status : 'active',
          startsAt: cur.startsAt ?? p.periodStart,
          // Lot Y : une facture plus ancienne livrée en retard (Stripe rejoue jusqu'à 3 jours)
          // ne ramène pas la fin du pass en arrière quand la période suivante est déjà payée.
          endsAt: cur.endsAt && cur.endsAt > p.periodEnd ? cur.endsAt : p.periodEnd,
          ...(renewal ? { freeTerminationSince: renewalWithoutNotice(cur, p.periodStart) ? p.periodStart : null } : {}),
        },
      });
      return r;
    });
    emitAvailabilityChanged(site.id);
    return reservation;
  } catch (err) {
    // Livraison concurrente de la même facture : l'autre écriture a gagné.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}

const subscriptionOf = (invoice: Stripe.Invoice): string | null => {
  const s = invoice.parent?.subscription_details?.subscription;
  return typeof s === 'string' ? s : (s?.id ?? null);
};

/** Webhook `invoice.paid` : une période de plus. */
export async function onInvoicePaid(invoice: Stripe.Invoice): Promise<void> {
  const subscriptionId = subscriptionOf(invoice);
  if (!subscriptionId || !invoice.id) return;
  const pass = await prisma.pass.findUnique({ where: { stripeSubscriptionId: subscriptionId } });
  if (!pass) {
    logger.warn('pass.invoice_unknown_subscription', { subscription_id: subscriptionId, invoice_id: invoice.id });
    return;
  }
  const line = invoice.lines?.data?.[0];
  if (!line) return;
  const periodEnd = new Date(line.period.end * 1000);
  // Lot F (F3) : une facture payée pour un pass déjà terminé, au-delà de ce qu'il couvrait, ne
  // donne aucun accès — elle est rendue, sans période ni vente. Une période déjà couverte (livraison
  // en retard d'une facture antérieure à la résiliation) s'écrit normalement.
  if (
    ['cancelled', 'expired'].includes(pass.status) &&
    (!pass.endsAt || periodEnd > pass.endsAt) &&
    !(await prisma.reservation.findUnique({ where: { stripeInvoiceId: invoice.id }, select: { id: true } }))
  ) {
    await refundOrphanPassInvoice({ id: invoice.id, amount_paid: invoice.amount_paid }, pass.id);
    return;
  }
  await recordPassPeriod({
    passId: pass.id,
    invoiceId: invoice.id,
    amount: invoice.amount_paid / 100,
    periodStart: new Date(line.period.start * 1000),
    periodEnd,
  });
}

/** Webhook `invoice.payment_failed` : le pass passe en impayé (aucune nouvelle période). */
export async function onInvoicePaymentFailed(invoice: Stripe.Invoice): Promise<void> {
  const subscriptionId = subscriptionOf(invoice);
  if (!subscriptionId) return;
  await prisma.pass.updateMany({
    where: { stripeSubscriptionId: subscriptionId, status: { in: ['pending', 'active'] } },
    data: { status: 'past_due' },
  });
}

/** Webhook `customer.subscription.deleted` : fin du pass. */
export async function onSubscriptionDeleted(subscription: Pick<Stripe.Subscription, 'id'>): Promise<void> {
  await prisma.pass.updateMany({
    where: { stripeSubscriptionId: subscription.id, status: { notIn: ['cancelled', 'expired'] } },
    data: { status: 'cancelled', autoRenew: false },
  });
}

/** Statuts d'un abonnement Stripe dont la première facture a été encaissée. */
const PAID_SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due', 'unpaid'];

async function subscriptionIsPaid(stripe: Stripe, subscriptionId: string): Promise<boolean> {
  try {
    return PAID_SUBSCRIPTION_STATUSES.includes((await stripe.subscriptions.retrieve(subscriptionId)).status);
  } catch {
    throw new ApiError(502, 'Stripe ne répond pas : réessayez dans un instant');
  }
}

/**
 * Reprend un paiement : rend le `client_secret` de la facture ouverte d'un pass en attente
 * (paiement abandonné) ou impayé (prélèvement refusé — payer avec une autre carte la
 * rattache à l'abonnement). Le pass ne change pas ici : c'est `invoice.paid` qui l'active.
 */
export async function passPaymentSecret(userId: string, passId: string) {
  const pass = await prisma.pass.findUnique({ where: { id: passId } });
  if (!pass || pass.userId !== userId) throw new ApiError(404, 'Pass introuvable');
  if (!['pending', 'past_due'].includes(pass.status)) throw new ApiError(409, 'Ce pass n’attend aucun paiement');
  const stripe = getStripe();
  if (!stripe || !pass.stripeSubscriptionId) throw new ApiError(409, 'Aucun paiement à reprendre pour ce pass');

  let invoice: Stripe.Invoice | null;
  try {
    const subscription = await stripe.subscriptions.retrieve(pass.stripeSubscriptionId, {
      expand: ['latest_invoice.confirmation_secret'],
    });
    invoice = subscription.latest_invoice as Stripe.Invoice | null;
  } catch {
    throw new ApiError(502, 'Stripe ne répond pas : réessayez dans un instant');
  }
  if (invoice?.status === 'paid') {
    throw new ApiError(409, 'Votre paiement est déjà reçu : le pass s’active dans un instant');
  }
  const clientSecret = invoice?.confirmation_secret?.client_secret;
  if (invoice?.status !== 'open' || !clientSecret) {
    throw new ApiError(409, 'Cette demande a expiré : annulez-la, puis reprenez un pass');
  }
  return { pass, clientSecret, amount: invoice.amount_due / 100 };
}

/**
 * Stripe abandonne un abonnement dont la première facture n'est pas payée sous 23 h. Passé
 * ce délai, la demande ne peut plus aboutir : on la clôt, pour qu'elle ne bloque plus une
 * nouvelle souscription sur le site.
 */
export const PENDING_PASS_TTL_MS = 23 * 3_600_000;

/**
 * Clôt les demandes de pass jamais payées. Un abonnement encore ouvert chez Stripe est annulé
 * d'abord ; s'il a été payé entre-temps, le pass est laissé au webhook. Rejouable : chaque
 * clôture est une prise atomique. Retourne le nombre de pass clos.
 */
export async function expirePendingPasses(now: Date = new Date()): Promise<number> {
  const stale = await prisma.pass.findMany({
    where: { status: 'pending', createdAt: { lt: new Date(now.getTime() - PENDING_PASS_TTL_MS) } },
    select: { id: true, stripeSubscriptionId: true },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  const stripe = getStripe();
  let expired = 0;
  for (const p of stale) {
    if (stripe && p.stripeSubscriptionId) {
      try {
        const { status } = await stripe.subscriptions.retrieve(p.stripeSubscriptionId);
        if (PAID_SUBSCRIPTION_STATUSES.includes(status)) continue;
        if (status === 'incomplete') await stripe.subscriptions.cancel(p.stripeSubscriptionId);
      } catch (err) {
        logger.warn('pass.expiry_subscription_not_cancelled', {
          pass_id: p.id,
          error: err instanceof Error ? err.message : String(err),
        });
        continue;
      }
    }
    const claim = await prisma.pass.updateMany({
      where: { id: p.id, status: 'pending' },
      data: { status: 'cancelled', autoRenew: false },
    });
    expired += claim.count;
  }
  if (expired > 0) logger.info('pass.pending_expired', { count: expired });
  return expired;
}

/**
 * Résiliation par le cycliste : en fin de période pour un pass payé (il garde sa période
 * en cours), immédiate pour un pass jamais payé.
 */
export async function cancelPass(userId: string, passId: string) {
  const pass = await prisma.pass.findUnique({ where: { id: passId } });
  if (!pass || pass.userId !== userId) throw new ApiError(404, 'Pass introuvable');
  if (!OPEN_STATUSES.includes(pass.status)) throw new ApiError(409, 'Ce pass est déjà terminé');

  const stripe = getStripe();
  const immediate = pass.status === 'pending';
  if (stripe && pass.stripeSubscriptionId) {
    // Paiement reçu mais webhook pas encore traité : annuler ici ferait payer sans pass.
    if (immediate && (await subscriptionIsPaid(stripe, pass.stripeSubscriptionId))) {
      throw new ApiError(409, 'Votre paiement vient d’être reçu : le pass s’active dans un instant');
    }
    try {
      if (immediate) await stripe.subscriptions.cancel(pass.stripeSubscriptionId);
      else await stripe.subscriptions.update(pass.stripeSubscriptionId, { cancel_at_period_end: true });
    } catch {
      throw new ApiError(502, "La résiliation n'a pas pu être transmise à Stripe");
    }
  }
  return prisma.pass.update({
    where: { id: pass.id },
    data: immediate ? { status: 'cancelled', autoRenew: false } : { autoRenew: false },
    include: passInclude,
  });
}

export async function listMyPasses(userId: string) {
  return prisma.pass.findMany({ where: { userId }, include: passInclude, orderBy: { createdAt: 'desc' } });
}

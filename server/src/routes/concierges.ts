import { AMENITIES_MAX, AMENITY_MAX_LENGTH, assertKnownAmenities } from '../amenities.js';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate, optionalAuth } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeConcierge, serializeConciergeForHost, serializeBlock } from '../serializers.js';
import { assertNoPenaltyBlock } from '../penaltyRecovery.js';
import { acceptedSanctions } from '../terms.js';
import {
  assertSiteNotClosed,
  CANCELLATION_PROCEDURE_AT,
  CANCELLATION_WINDOW_DAYS,
  OBSERVATION_DAYS,
  SUSPENSION_DAYS,
  countHostCancellations,
  lastSuspension,
} from '../sanctions.js';
import { sanctionEmailHtml } from '../email.js';
import { logger } from '../logger.js';
import { getAvailability, getAvailabilities, AVAILABILITY_BATCH_MAX } from '../availability.js';
import { issueStreamTicket, consumeStreamTicket } from '../auth/streamTickets.js';
import { acquireSseSlot, releaseSseSlot } from '../sse.js';
import type { ApprovalEvent } from '../events.js';
import {
  emitAvailabilityChanged,
  onAvailabilityChanged,
  onAnyAvailabilityChanged,
  emitApprovalChanged,
  onApprovalChanged,
  trackStream,
  SSE_ACCOUNT_CHECK_MS,
} from '../events.js';
import { primaryRole } from '../auth/roles.js';
import { recordAudit } from '../audit.js';
import { assertHostCompliant } from '../hostCompliance.js';
import { closeSite, eraseSiteAuditText } from '../gdpr.js';
import { imageKey } from '../storage.js';
import { buildCalendar, calendarToken, verifyCalendarToken } from '../ical.js';
import { sendEmail, conciergeDecisionEmailHtml } from '../email.js';
import { isNotificationEnabled } from '../notifications.js';
import { env } from '../env.js';

const router = Router();

/**
 * Prévient le propriétaire d'une décision de modération.
 *
 * L'écran d'administration annonçait « Le propriétaire sera notifié de la
 * décision » alors qu'aucun email ne partait : le propriétaire ne pouvait
 * l'apprendre qu'en revenant de lui-même dans l'application. Best-effort — un
 * envoi qui échoue ne doit jamais annuler la décision, déjà écrite.
 */
async function notifyOwnerOfDecision(params: {
  ownerId: string;
  conciergeName: string;
  approved: boolean;
  reason?: string | null;
}): Promise<void> {
  try {
    if (!(await isNotificationEnabled(params.ownerId, 'concierge_decision', 'email'))) return;
    const profile = await prisma.profile.findUnique({ where: { id: params.ownerId } });
    if (!profile?.email) return;
    await sendEmail({
      to: profile.email,
      subject: params.approved
        ? `Conciergerie approuvée — ${params.conciergeName}`
        : `Conciergerie refusée — ${params.conciergeName}`,
      html: conciergeDecisionEmailHtml({
        ownerName: profile.fullName ?? '',
        conciergeName: params.conciergeName,
        approved: params.approved,
        reason: params.reason ?? null,
        ownerUrl: `${env.appUrl}/owner`,
      }),
    });
  } catch {
    // Journalisé par sendEmail ; la décision reste acquise.
  }
}

/** Nombre de photos d'une fiche (le formulaire en propose 8). */
const MAX_SITE_PHOTOS = 8;

/**
 * Lot B — une photo de fiche est une image envoyée par `/uploads/images` (référence rendue
 * par `putImage`, reconnue par `imageKey`), jamais une URL externe : sinon une fiche affiche
 * à chaque visiteur une image hébergée ailleurs (pistage par IP, contenu changé après la
 * modération). `keep` : les photos déjà sur la fiche, gardées telles quelles à la mise à jour.
 */
/**
 * Lot B / Lot S : une photo nouvelle doit être une image envoyée par `/uploads/images` (`imageKey`)
 * **par l'appelant** — inscrite à son nom dans `uploaded_images`, ou déjà sur l'une de ses fiches
 * (images envoyées avant l'inscription des envois). Sinon un hôte copiait les URL publiques des
 * photos d'un autre : elles survivaient sur sa fiche à la fermeture de la fiche d'origine ou à
 * l'effacement de son auteur. Un admin n'est pas limité ; `keep` = photos déjà sur la fiche.
 */
async function assertOwnImages(
  images: string[] | undefined,
  user: { id: string; role: string },
  keep: string[] = [],
): Promise<void> {
  if (!images) return;
  const added = [...new Set(images.filter((ref) => !keep.includes(ref)))];
  if (added.some((ref) => imageKey(ref) === null)) {
    throw new ApiError(400, 'Photo refusée : ajoutez vos photos avec le bouton d’envoi de la fiche');
  }
  if (added.length === 0 || user.role === 'admin') return;
  const [uploaded, onOwnSites] = await Promise.all([
    prisma.uploadedImage.findMany({ where: { ref: { in: added }, uploaderId: user.id }, select: { ref: true } }),
    prisma.conciergeService.findMany({
      where: { ownerId: user.id, images: { hasSome: added } },
      select: { images: true },
    }),
  ]);
  const mine = new Set([...uploaded.map((u) => u.ref), ...onOwnSites.flatMap((c) => c.images)]);
  if (added.some((ref) => !mine.has(ref))) {
    throw new ApiError(400, 'Photo refusée : seules les photos que vous avez envoyées peuvent être ajoutées à votre fiche');
  }
}

const conciergeInput = z.object({
  name: z.string().min(2),
  description: z.string().optional().nullable(),
  address: z.string().min(2),
  city: z.string().min(1),
  postal_code: z.string().min(1),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  hourly_rate: z.number().nonnegative(),
  daily_rate: z.number().nonnegative(),
  weekly_rate: z.number().nonnegative().optional().nullable(),
  monthly_rate: z.number().nonnegative().optional().nullable(),
  cancellation_cutoff_hours: z.number().int().min(0).optional(),
  cancellation_fee_rate: z.number().min(0).max(1).optional(),
  capacity: z.number().int().min(1),
  // Lot X : liste fermée (`assertKnownAmenities`), bornée même pour l'admin.
  amenities: z
    .array(z.string().trim().min(1).max(AMENITY_MAX_LENGTH))
    .max(AMENITIES_MAX, `${AMENITIES_MAX} équipements au plus`)
    .transform((list) => [...new Set(list)])
    .optional(),
  images: z.array(z.string().max(1000)).max(MAX_SITE_PHOTOS, `${MAX_SITE_PHOTOS} photos au plus`).optional(),
});

function toData(body: z.infer<typeof conciergeInput>) {
  return {
    name: body.name,
    description: body.description ?? null,
    address: body.address,
    city: body.city,
    postalCode: body.postal_code,
    latitude: body.latitude ?? null,
    longitude: body.longitude ?? null,
    hourlyRate: body.hourly_rate,
    dailyRate: body.daily_rate,
    weeklyRate: body.weekly_rate ?? null,
    monthlyRate: body.monthly_rate ?? null,
    ...(body.cancellation_cutoff_hours !== undefined
      ? { cancellationCutoffHours: body.cancellation_cutoff_hours }
      : {}),
    ...(body.cancellation_fee_rate !== undefined
      ? { cancellationFeeRate: body.cancellation_fee_rate }
      : {}),
    capacity: body.capacity,
    amenities: body.amenities ?? [],
    images: body.images ?? [],
  };
}

/**
 * P1-12 — ce que la modération a validé : l'identité de la fiche, son emplacement, ses photos
 * et ses tarifs. Les modifier sur une fiche approuvée la renvoie en validation. La capacité,
 * les équipements, la politique d'annulation et la mise hors ligne n'y sont pas : ils se
 * règlent sans relecture (Lot X : les équipements ne viennent que d'une liste fermée,
 * `SITE_AMENITIES` — aucun texte libre ne contourne ainsi la modération).
 */
const REVALIDATED_FIELDS = [
  'name', 'description', 'address', 'city', 'postalCode', 'latitude', 'longitude',
  'images', 'hourlyRate', 'dailyRate', 'weeklyRate', 'monthlyRate',
] as const;

/** Compare une valeur reçue à celle en base (Decimal, tableau, null) sans faux positif. */
function sameValue(next: unknown, current: unknown): boolean {
  if (Array.isArray(next) || Array.isArray(current)) return JSON.stringify(next ?? []) === JSON.stringify(current ?? []);
  if (next === null || next === undefined || current === null || current === undefined) {
    return (next ?? null) === (current ?? null);
  }
  if (typeof next === 'number') return next === Number(current);
  return next === current;
}

/** Une fiche fermée (compte de l'hôte effacé) ne se modifie plus : 410 pour tous, admin compris. */
/** Lot AL (D3) : qualité de l'hôte, lue avec la fiche (jamais d'autre donnée du profil). */
const HOST_STATUS_INCLUDE = { owner: { select: { profile: { select: { hostStatus: true } } } } } as const;
const hostStatusOf = (c: { owner: { profile: { hostStatus: string | null } | null } }) =>
  (c.owner.profile?.hostStatus as 'professional' | 'individual' | null | undefined) ?? null;

async function loadOpenSite(id: string) {
  const concierge = await prisma.conciergeService.findUnique({ where: { id } });
  if (!concierge) throw new ApiError(404, 'Conciergerie introuvable');
  assertSiteNotClosed(concierge);
  return concierge;
}

async function loadOwnedOrAdmin(id: string, userId: string, role: string) {
  const concierge = await loadOpenSite(id);
  if (concierge.ownerId !== userId && role !== 'admin') {
    throw new ApiError(403, 'Accès refusé');
  }
  return concierge;
}

/** Plafond de la liste publique des sites (lot G) : au-delà, filtrer par ville. */
export const PUBLIC_SITES_MAX = 2000;

// GET /api/concierges — public: approved & active
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const city = typeof req.query.city === 'string' ? req.query.city : undefined;
    const concierges = await prisma.conciergeService.findMany({
      where: {
        approvalStatus: 'approved',
        isActive: true,
        deletedAt: null,
        // Site suspendu (§ 7.3) : hors de la liste publique jusqu'à la fin de la suspension.
        OR: [{ suspendedUntil: null }, { suspendedUntil: { lte: new Date() } }],
        ...(city ? { city: { contains: city, mode: 'insensitive' } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      // Lot G (G5) : réponse publique bornée (la carte charge tout le réseau d'un coup).
      take: PUBLIC_SITES_MAX,
      // Lot AL (D3) : la qualité de l'hôte (professionnel ou particulier), seule donnée de l'hôte servie.
      include: HOST_STATUS_INCLUDE,
    });
    // Note moyenne et nombre d'avis de chaque site, en une requête pour toute la liste
    // (pas de N+1). Seuls des agrégats sortent : aucune donnée du cycliste.
    const ratings = await prisma.review.groupBy({
      by: ['conciergeId'],
      where: { conciergeId: { in: concierges.map((c) => c.id) } },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const byId = new Map(ratings.map((r) => [r.conciergeId, r]));
    res.json(
      concierges.map((c) => {
        const r = byId.get(c.id);
        return {
          ...serializeConcierge(c),
          host_status: hostStatusOf(c),
          average_rating: r?._avg.rating != null ? Math.round(r._avg.rating * 10) / 10 : null,
          review_count: r?._count._all ?? 0,
        };
      }),
    );
  }),
);

// GET /api/concierges/mine — owner's own services
router.get(
  '/mine',
  authenticate,
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const concierges = await prisma.conciergeService.findMany({
      where: { ownerId: req.user!.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json(concierges.map(serializeConciergeForHost));
  }),
);

// GET /api/concierges/admin — file de validation : ?status=&q=&limit=&offset=
//
// La route chargeait toute la table sans borne et sans le propriétaire, et le
// front n'utilisait aucun de ses filtres. Les compteurs par statut sont calculés
// en base : bornée à une page, la liste ne peut plus les fournir.
router.get(
  '/admin',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    // Lot AI (F4) : une fiche fermée (effacement de l'hôte, suppression avec historique) n'est
    // plus à modérer — elle répond 410 à toute décision. Elle sort des onglets de statut et des
    // compteurs, et n'apparaît que sous `status=closed` (et « toutes »).
    const where = {
      ...(status === 'closed'
        ? { deletedAt: { not: null } }
        : status
          ? { approvalStatus: status, deletedAt: null }
          : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' as const } },
              { city: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, concierges, grouped, closedCount] = await Promise.all([
      prisma.conciergeService.count({ where }),
      prisma.conciergeService.findMany({
        where,
        include: { owner: { include: { profile: true } } },
        // Les plus anciennes d'abord : une file de modération se traite dans
        // l'ordre d'arrivée, pas l'inverse.
        orderBy: { createdAt: 'asc' },
        take: limit,
        skip: offset,
      }),
      // Les compteurs ignorent la recherche et le statut affichés : ils servent
      // d'onglets, ils doivent donc rester stables quand on en choisit un.
      prisma.conciergeService.groupBy({ by: ['approvalStatus'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.conciergeService.count({ where: { deletedAt: { not: null } } }),
    ]);

    const counts = { pending: 0, approved: 0, rejected: 0, closed: closedCount } as Record<string, number>;
    for (const row of grouped) counts[row.approvalStatus] = row._count._all;

    res.json({
      concierges: concierges.map(serializeConciergeForHost),
      total,
      limit,
      offset,
      counts,
    });
  }),
);

// GET /api/concierges/availability?ids=a,b,…&start=&end= — disponibilité de plusieurs
// sites sur un créneau, en une requête (la carte en interrogeait un par un). Public, comme
// la route par site ; au plus AVAILABILITY_BATCH_MAX identifiants. Réponse : { [id]: … },
// un identifiant inconnu est absent. Déclarée avant `/:id` pour ne pas être capturée.
const uuidSchema = z.string().uuid();
router.get(
  '/availability',
  asyncHandler(async (req, res) => {
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
    if (ids.length === 0) throw new ApiError(400, 'Aucune conciergerie demandée');
    if (ids.length > AVAILABILITY_BATCH_MAX) {
      throw new ApiError(400, `Au plus ${AVAILABILITY_BATCH_MAX} conciergeries par requête`);
    }
    if (!ids.every((id) => uuidSchema.safeParse(id).success)) {
      throw new ApiError(400, 'Identifiant de conciergerie invalide');
    }
    const start = typeof req.query.start === 'string' ? new Date(req.query.start) : new Date(NaN);
    const end = typeof req.query.end === 'string' ? new Date(req.query.end) : new Date(NaN);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new ApiError(400, 'Créneau invalide');
    }
    res.json(await getAvailabilities(ids, start, end));
  }),
);

// GET /api/concierges/availability/stream — one SSE for the whole list; each
// 'changed' event carries the affected concierge id so a client can watch many
// concierges over a single connection (avoids the per-host connection limit).
router.get(
  '/availability/stream',
  asyncHandler(async (req, res) => {
    const slotKey = `ip:${req.ip}`;
    if (!acquireSseSlot(slotKey, env.sseMaxConnectionsPerIp)) {
      throw new ApiError(429, 'Trop de connexions simultanées');
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: ready\ndata: {}\n\n');

    const send = (conciergeId: string) =>
      res.write(`event: changed\ndata: ${JSON.stringify({ concierge_id: conciergeId })}\n\n`);
    const unsubscribe = onAnyAvailabilityChanged(send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    const untrack = trackStream(res);
    res.req.on('close', () => {
      clearInterval(heartbeat);
      untrack();
      unsubscribe();
      releaseSseSlot(slotKey);
      res.end();
    });
  }),
);

// POST /api/concierges/approvals/ticket — exchanges the caller's access token (sent in the
// Authorization header) for a single-use, short-lived ticket to open the SSE stream below.
// Avoids putting the real JWT in the stream URL (query strings leak into logs/history).
router.post(
  '/approvals/ticket',
  authenticate,
  asyncHandler(async (req, res) => {
    const ticket = await issueStreamTicket({ id: req.user!.id, role: req.user!.role });
    res.json({ ticket });
  }),
);

// GET /api/concierges/approvals/stream?ticket=… — live concierge approval changes.
// EventSource can't set an Authorization header, so a single-use ticket (obtained from the
// endpoint above) is passed as a query param instead of the access token. Admins receive
// every change; owners receive only their own concierges'.
router.get(
  '/approvals/stream',
  asyncHandler(async (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const viewer = await consumeStreamTicket(ticket);
    if (!viewer) {
      throw new ApiError(401, 'Session invalide ou expirée');
    }

    const slotKey = `user:${viewer.id}`;
    if (!acquireSseSlot(slotKey)) {
      throw new ApiError(429, 'Trop de connexions simultanées');
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: ready\ndata: {}\n\n');

    const send = (event: ApprovalEvent) => {
      // Owners only see their own concierges; admins see everything.
      if (viewer.role !== 'admin' && event.owner_id !== viewer.id) return;
      res.write(`event: changed\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = onApprovalChanged(send);
    // Lot N : le compte est relu à chaque battement — suspendu, rétrogradé ou supprimé, le flux
    // se ferme ; `closeUserStreams` le ferme aussitôt, sur toutes les instances avec Redis (lot R).
    const heartbeat = setInterval(() => {
      void prisma.user
        .findUnique({ where: { id: viewer.id }, select: { isActive: true, roles: { select: { role: true } } } })
        .then((u) => {
          if (!u?.isActive || primaryRole(u.roles) !== viewer.role) return res.end();
          res.write(': ping\n\n');
        })
        .catch(() => res.write(': ping\n\n'));
    }, SSE_ACCOUNT_CHECK_MS);
    const untrack = trackStream(res, viewer.id);
    res.req.on('close', () => {
      clearInterval(heartbeat);
      untrack();
      unsubscribe();
      releaseSseSlot(slotKey);
      res.end();
    });
  }),
);

// GET /api/concierges/:id — public if approved, else owner/admin
router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const concierge = await prisma.conciergeService.findUnique({ where: { id: req.params.id }, include: HOST_STATUS_INCLUDE });
    if (!concierge) throw new ApiError(404, 'Conciergerie introuvable');
    if (concierge.deletedAt && req.user?.role !== 'admin') {
      // Fiche fermée : rien de son ancien contenu, et rien à garder en cache.
      res.setHeader('Cache-Control', 'no-store');
      throw new ApiError(410, 'Ce site a fermé');
    }
    const isPublic = concierge.approvalStatus === 'approved' && concierge.isActive;
    const isOwnerOrAdmin =
      req.user && (req.user.id === concierge.ownerId || req.user.role === 'admin');
    if (!isPublic && !isOwnerOrAdmin) {
      throw new ApiError(403, 'Accès refusé');
    }
    const { owner: _owner, ...site } = concierge;
    res.json({
      ...(isOwnerOrAdmin ? serializeConciergeForHost(site) : serializeConcierge(site)),
      host_status: hostStatusOf(concierge),
    });
  }),
);

// GET /api/concierges/:id/availability?start=&end= — public availability for a window
router.get(
  '/:id/availability',
  asyncHandler(async (req, res) => {
    const now = new Date();
    const start = typeof req.query.start === 'string' ? new Date(req.query.start) : now;
    const end = typeof req.query.end === 'string' ? new Date(req.query.end) : new Date(now.getTime() + 60_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new ApiError(400, 'Créneau invalide');
    }
    const availability = await getAvailability(req.params.id, start, end);
    if (!availability) throw new ApiError(404, 'Conciergerie introuvable');
    res.json(availability);
  }),
);

// GET /api/concierges/:id/availability/stream — Server-Sent Events, pushes on change
router.get(
  '/:id/availability/stream',
  asyncHandler(async (req, res) => {
    const exists = await prisma.conciergeService.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true },
    });
    if (!exists) throw new ApiError(404, 'Conciergerie introuvable');
    assertSiteNotClosed(exists);

    const slotKey = `ip:${req.ip}`;
    if (!acquireSseSlot(slotKey, env.sseMaxConnectionsPerIp)) {
      throw new ApiError(429, 'Trop de connexions simultanées');
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: ready\ndata: {}\n\n');

    const send = () => res.write('event: changed\ndata: {}\n\n');
    const unsubscribe = onAvailabilityChanged(req.params.id, send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    const untrack = trackStream(res);
    req.on('close', () => {
      clearInterval(heartbeat);
      untrack();
      unsubscribe();
      releaseSseSlot(slotKey);
      res.end();
    });
  }),
);

const blockInput = z.object({
  start_date: z.string().datetime(),
  end_date: z.string().datetime(),
  spots: z.number().int().min(1).default(1),
  reason: z.string().max(200).optional(),
});

// GET /api/concierges/:id/calendar-url — owner(own)/admin: the subscribable iCal URL.
router.get(
  '/:id/calendar-url',
  authenticate,
  asyncHandler(async (req, res) => {
    const concierge = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const token = calendarToken(concierge.id, concierge.calendarSecret);
    // Built from the request so no extra config is needed; `trust proxy` already
    // makes protocol/host correct behind the reverse proxy in production.
    const base = `${req.protocol}://${req.get('host')}`;
    res.json({ url: `${base}/api/concierges/${req.params.id}/calendar.ics?token=${token}` });
  }),
);

// POST /api/concierges/:id/calendar-url/regenerate — owner(own)/admin: rotates the
// concierge's calendar secret, which immediately invalidates every previously
// shared feed URL for that concierge, and nothing else.
router.post(
  '/:id/calendar-url/regenerate',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const concierge = await prisma.conciergeService.update({
      where: { id: existing.id },
      data: { calendarSecret: randomUUID() },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.calendar_secret.rotate',
      targetType: 'concierge',
      targetId: concierge.id,
      ip: req.ip,
    });
    const base = `${req.protocol}://${req.get('host')}`;
    const token = calendarToken(concierge.id, concierge.calendarSecret);
    res.json({ url: `${base}/api/concierges/${concierge.id}/calendar.ics?token=${token}` });
  }),
);

// GET /api/concierges/:id/calendar.ics?token= — iCal feed of booked and blocked slots.
// Public by design: calendar clients cannot send an Authorization header, so the
// URL carries an HMAC token. The feed says *when* a slot is taken, never *who*.
router.get(
  '/:id/calendar.ics',
  asyncHandler(async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const concierge = await prisma.conciergeService.findUnique({
      where: { id: req.params.id },
      select: { id: true, name: true, calendarSecret: true, deletedAt: true },
    });
    // Même réponse qu'un jeton invalide quand la conciergerie n'existe pas (ou a fermé) :
    // ce point d'entrée est public, il n'a pas à révéler l'existence d'un id.
    if (!concierge || concierge.deletedAt || !verifyCalendarToken(concierge.id, concierge.calendarSecret, token)) {
      throw new ApiError(401, 'Lien de calendrier invalide');
    }

    const [reservations, blocks] = await Promise.all([
      prisma.reservation.findMany({
        where: { conciergeId: concierge.id, status: { in: ['pending', 'confirmed', 'in_progress'] } },
        orderBy: { startDate: 'asc' },
      }),
      prisma.capacityBlock.findMany({ where: { conciergeId: concierge.id }, orderBy: { startDate: 'asc' } }),
    ]);

    const events = [
      ...reservations.map((r) => ({
        uid: `reservation-${r.id}`,
        start: r.startDate,
        end: r.endDate,
        summary: `Réservation (${r.status})`,
        description: `Réservation ${r.id}`,
      })),
      ...blocks.map((b) => ({
        uid: `block-${b.id}`,
        start: b.startDate,
        end: b.endDate,
        summary: `Blocage — ${b.spots} place(s)`,
        description: b.reason ?? undefined,
      })),
    ];

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${concierge.id}.ics"`);
    res.send(buildCalendar(`BikeConciergerie — ${concierge.name}`, events));
  }),
);

// GET /api/concierges/:id/blocks — owner(own)/admin
router.get(
  '/:id/blocks',
  authenticate,
  asyncHandler(async (req, res) => {
    await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const blocks = await prisma.capacityBlock.findMany({
      where: { conciergeId: req.params.id },
      orderBy: { startDate: 'asc' },
    });
    res.json(blocks.map(serializeBlock));
  }),
);

// POST /api/concierges/:id/blocks — owner(own)/admin declares a maintenance/closure block
router.post(
  '/:id/blocks',
  authenticate,
  validateBody(blockInput),
  asyncHandler(async (req, res) => {
    const concierge = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const start = new Date(req.body.start_date);
    const end = new Date(req.body.end_date);
    if (end <= start) throw new ApiError(400, 'La date de fin doit être après la date de début');
    if (req.body.spots > concierge.capacity) {
      throw new ApiError(400, `Le nombre de places bloquées ne peut dépasser la capacité (${concierge.capacity})`);
    }
    const block = await prisma.capacityBlock.create({
      data: {
        conciergeId: concierge.id,
        startDate: start,
        endDate: end,
        spots: req.body.spots,
        reason: req.body.reason ?? null,
        createdById: req.user!.id,
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'block.create',
      targetType: 'block',
      targetId: block.id,
      metadata: { concierge_id: concierge.id, spots: block.spots },
      ip: req.ip,
    });
    emitAvailabilityChanged(concierge.id);
    res.status(201).json(serializeBlock(block));
  }),
);

// DELETE /api/concierges/:id/blocks/:blockId — owner(own)/admin
router.delete(
  '/:id/blocks/:blockId',
  authenticate,
  asyncHandler(async (req, res) => {
    await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    await prisma.capacityBlock.deleteMany({
      where: { id: req.params.blockId, conciergeId: req.params.id },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'block.delete',
      targetType: 'block',
      targetId: req.params.blockId,
      metadata: { concierge_id: req.params.id },
      ip: req.ip,
    });
    emitAvailabilityChanged(req.params.id);
    res.status(204).end();
  }),
);

// POST /api/concierges — owner creates a service (starts pending)
router.post(
  '/',
  authenticate,
  requireRole('owner', 'admin'),
  validateBody(conciergeInput),
  asyncHandler(async (req, res) => {
    // Pénalité impayée après mise en demeure (DECISIONS_JURIDIQUES § 7.2) : pas de nouveau site.
    if (req.user!.role === 'owner') await assertNoPenaltyBlock(req.user!.id);
    await assertOwnImages(req.body.images, req.user!);
    if (req.body.amenities) assertKnownAmenities(req.body.amenities, req.user!);
    const data = toData(req.body);
    const concierge = await prisma.conciergeService.create({
      data: {
        ...data,
        ownerId: req.user!.id,
        availableCapacity: data.capacity,
        approvalStatus: 'pending',
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.create',
      targetType: 'concierge',
      targetId: concierge.id,
      metadata: { name: concierge.name, city: concierge.city },
      ip: req.ip,
    });
    // New concierge enters the admin approval queue.
    emitApprovalChanged({
      concierge_id: concierge.id,
      owner_id: concierge.ownerId,
      approval_status: 'pending',
    });
    res.status(201).json(serializeConciergeForHost(concierge));
  }),
);

// PATCH /api/concierges/:id — owner(own)/admin
// P1-12 : modifier le contenu validé d'une fiche approuvée (REVALIDATED_FIELDS) la remet
// `pending` — hors ligne jusqu'à une nouvelle approbation. Un admin modifie sans relecture.
// `is_active` n'appartient pas à `conciergeInput` (une fiche naît active) : sans
// cet ajout, le champ était silencieusement retiré par zod et la mise en ligne /
// hors ligne demandée par le propriétaire ne s'appliquait jamais, tout en
// répondant 200.
router.patch(
  '/:id',
  authenticate,
  validateBody(conciergeInput.partial().extend({ is_active: z.boolean().optional() })),
  asyncHandler(async (req, res) => {
    const existing = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const b = req.body as Partial<z.infer<typeof conciergeInput>>;
    const data: Record<string, unknown> = {};
    if (b.name !== undefined) data.name = b.name;
    if (b.description !== undefined) data.description = b.description;
    if (b.address !== undefined) data.address = b.address;
    if (b.city !== undefined) data.city = b.city;
    if (b.postal_code !== undefined) data.postalCode = b.postal_code;
    if (b.latitude !== undefined) data.latitude = b.latitude;
    if (b.longitude !== undefined) data.longitude = b.longitude;
    if (b.hourly_rate !== undefined) data.hourlyRate = b.hourly_rate;
    if (b.daily_rate !== undefined) data.dailyRate = b.daily_rate;
    if (b.weekly_rate !== undefined) data.weeklyRate = b.weekly_rate;
    if (b.monthly_rate !== undefined) data.monthlyRate = b.monthly_rate;
    if (b.cancellation_cutoff_hours !== undefined) data.cancellationCutoffHours = b.cancellation_cutoff_hours;
    if (b.cancellation_fee_rate !== undefined) data.cancellationFeeRate = b.cancellation_fee_rate;
    if (b.capacity !== undefined) {
      data.capacity = b.capacity;
      // Keep the open-spots pool within the new maximum.
      if (b.capacity < existing.availableCapacity) data.availableCapacity = b.capacity;
    }
    if (b.amenities !== undefined) {
      assertKnownAmenities(b.amenities, req.user!, existing.amenities ?? []);
      data.amenities = b.amenities;
    }
    if (b.images !== undefined) {
      await assertOwnImages(b.images, req.user!, existing.images);
      data.images = b.images;
    }
    const activation = (req.body as { is_active?: boolean }).is_active;
    if (activation !== undefined) data.isActive = activation;

    // P1-12 : une fiche approuvée dont le contenu validé change repasse devant un admin.
    // Le formulaire renvoie tous les champs : seuls ceux qui changent vraiment comptent.
    const changed = REVALIDATED_FIELDS.filter(
      (f) => f in data && !sameValue(data[f], (existing as Record<string, unknown>)[f]),
    );
    const revalidate = existing.approvalStatus === 'approved' && req.user!.role !== 'admin' && changed.length > 0;
    if (revalidate) {
      data.approvalStatus = 'pending';
      data.approvedAt = null;
      data.approvedById = null;
    }
    const concierge = await prisma.conciergeService.update({ where: { id: req.params.id }, data });
    if (revalidate) {
      await recordAudit({
        actorId: req.user!.id,
        action: 'concierge.revalidation_required',
        targetType: 'concierge',
        targetId: concierge.id,
        metadata: { name: concierge.name, fields: changed },
        ip: req.ip,
      });
      emitApprovalChanged({ concierge_id: concierge.id, owner_id: concierge.ownerId, approval_status: 'pending' });
      // La fiche quitte la recherche : les listes ouvertes doivent le voir.
      emitAvailabilityChanged(concierge.id);
    }
    if (activation !== undefined && activation !== existing.isActive) {
      // Retirer une fiche des recherches est une action sensible du propriétaire.
      await recordAudit({
        actorId: req.user!.id,
        action: activation ? 'concierge.activate' : 'concierge.deactivate',
        targetType: 'concierge',
        targetId: concierge.id,
        metadata: { name: concierge.name },
        ip: req.ip,
      });
    }
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.update',
      targetType: 'concierge',
      targetId: concierge.id,
      metadata: { fields: Object.keys(data) },
      ip: req.ip,
    });
    res.json(serializeConciergeForHost(concierge));
  }),
);

// DELETE /api/concierges/:id — owner(own)/admin
router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const id = existing.id;
    // Lot A : une fiche ne disparaît jamais avec ce qui y est rattaché (réservations payées,
    // commissions, pénalités de l'hôte, litiges, avis). Ce qui est en cours se règle d'abord.
    const [activeBookings, openPasses, openDisputes] = await Promise.all([
      prisma.reservation.count({
        where: { conciergeId: id, passId: null, status: { in: ['pending', 'confirmed', 'in_progress'] } },
      }),
      prisma.pass.count({ where: { conciergeId: id, status: { in: ['pending', 'active', 'past_due'] } } }),
      prisma.dispute.count({ where: { status: 'open', reservation: { conciergeId: id } } }),
    ]);
    if (activeBookings > 0) {
      throw new ApiError(409, `Ce site a ${activeBookings} réservation(s) à venir ou en cours : annulez-les ou attendez leur fin avant de le supprimer`);
    }
    if (openPasses > 0) throw new ApiError(409, `Ce site a ${openPasses} pass en cours : il ne peut pas être supprimé avant leur fin`);
    if (openDisputes > 0) throw new ApiError(409, 'Un litige est ouvert sur ce site : il doit être tranché avant la suppression');

    // Avec un historique, la fiche est fermée (anonymisée, 410) ; sans, elle est supprimée.
    const [bookings, passes, contracts] = await Promise.all([
      prisma.reservation.count({ where: { conciergeId: id } }),
      prisma.pass.count({ where: { conciergeId: id } }),
      prisma.contract.count({ where: { conciergeId: id } }),
    ]);
    const closed = bookings + passes + contracts > 0;
    if (closed) await closeSite(id);
    else await prisma.$transaction([prisma.conciergeService.delete({ where: { id } }), eraseSiteAuditText([id])]);
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.delete',
      targetType: 'concierge',
      targetId: id,
      // Lot S : ni nom ni ville au journal d'une fiche fermée ou supprimée (`eraseSiteAuditText`).
      metadata: { closed },
      ip: req.ip,
    });
    res.status(204).end();
  }),
);

// POST /api/concierges/:id/approve — admin
router.post(
  '/:id/approve',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const site = await loadOpenSite(req.params.id);
    // Lot AL (D1, D3) : hôte déclaré (qualité, DAC7) et assuré, sinon 409 avec ce qui manque.
    await assertHostCompliant(site.ownerId);
    const concierge = await prisma.conciergeService.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: 'approved',
        approvedAt: new Date(),
        approvedById: req.user!.id,
        rejectionReason: null,
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.approve',
      targetType: 'concierge',
      targetId: concierge.id,
      metadata: { name: concierge.name },
      ip: req.ip,
    });
    emitApprovalChanged({
      concierge_id: concierge.id,
      owner_id: concierge.ownerId,
      approval_status: 'approved',
    });
    await notifyOwnerOfDecision({
      ownerId: concierge.ownerId,
      conciergeName: concierge.name,
      approved: true,
    });
    res.json(serializeConciergeForHost(concierge));
  }),
);

// POST /api/concierges/:id/resubmit — owner(own)/admin: puts a rejected concierge
// back in the admin queue. Sans cette route, un rejet était définitif : la
// modification d'une fiche ne touche pas `approvalStatus`, et rien ne la
// ramenait jamais devant un admin.
router.post(
  '/:id/resubmit',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    if (existing.approvalStatus !== 'rejected') {
      throw new ApiError(409, "Seule une conciergerie refusée peut être soumise à nouveau");
    }
    const concierge = await prisma.conciergeService.update({
      where: { id: existing.id },
      data: {
        approvalStatus: 'pending',
        rejectionReason: null,
        approvedAt: null,
        approvedById: null,
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.resubmit',
      targetType: 'concierge',
      targetId: concierge.id,
      metadata: { name: concierge.name },
      ip: req.ip,
    });
    emitApprovalChanged({
      concierge_id: concierge.id,
      owner_id: concierge.ownerId,
      approval_status: 'pending',
    });
    res.json(serializeConciergeForHost(concierge));
  }),
);

// POST /api/concierges/:id/reject — admin { reason }
router.post(
  '/:id/reject',
  authenticate,
  requireRole('admin'),
  // Un refus sans motif laissait le propriétaire sans rien à corriger, et le
  // journal d'audit consignait `reason: null`. L'interface l'exigeait déjà.
  validateBody(z.object({ reason: z.string().trim().min(10).max(1000) })),
  asyncHandler(async (req, res) => {
    await loadOpenSite(req.params.id);
    const concierge = await prisma.conciergeService.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: 'rejected',
        rejectionReason: req.body.reason,
        approvedById: req.user!.id,
        approvedAt: new Date(),
      },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.reject',
      targetType: 'concierge',
      targetId: concierge.id,
      metadata: { name: concierge.name, reason: req.body.reason },
      ip: req.ip,
    });
    emitApprovalChanged({
      concierge_id: concierge.id,
      owner_id: concierge.ownerId,
      approval_status: 'rejected',
    });
    await notifyOwnerOfDecision({
      ownerId: concierge.ownerId,
      conciergeName: concierge.name,
      approved: false,
      reason: concierge.rejectionReason,
    });
    res.json(serializeConciergeForHost(concierge));
  }),
);

// PATCH /api/concierges/:id/capacity — owner(own)/admin, writes an audit row
router.patch(
  '/:id/capacity',
  authenticate,
  validateBody(z.object({ available_capacity: z.number().int().min(0), reason: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const existing = await loadOwnedOrAdmin(req.params.id, req.user!.id, req.user!.role);
    const newCapacity = req.body.available_capacity as number;
    if (newCapacity > existing.capacity) {
      throw new ApiError(400, `La capacité disponible ne peut pas dépasser la capacité maximale (${existing.capacity})`);
    }

    const concierge = await prisma.$transaction(async (tx) => {
      const updated = await tx.conciergeService.update({
        where: { id: req.params.id },
        data: { availableCapacity: newCapacity },
      });
      if (existing.availableCapacity !== newCapacity) {
        await tx.capacityAuditLog.create({
          data: {
            conciergeId: existing.id,
            changedById: req.user!.id,
            oldCapacity: existing.availableCapacity,
            newCapacity,
            reason: req.body.reason ?? null,
          },
        });
      }
      return updated;
    });
    if (existing.availableCapacity !== newCapacity) {
      await recordAudit({
        actorId: req.user!.id,
        action: 'concierge.capacity_change',
        targetType: 'concierge',
        targetId: existing.id,
        metadata: { from: existing.availableCapacity, to: newCapacity, reason: req.body.reason ?? null },
        ip: req.ip,
      });
    }
    emitAvailabilityChanged(existing.id);
    res.json(serializeConciergeForHost(concierge));
  }),
);

// ---------------------------------------------------------------------------------------
// Annulations répétées (DECISIONS_JURIDIQUES § 7.3). Rien d'automatique au-delà de
// l'avertissement : un admin ouvre la procédure (observations sous 7 jours), puis décide,
// par écrit et motivé, de suspendre les nouvelles réservations du site 30 jours.
// ---------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const sanctionReason = z.object({ reason: z.string().trim().min(10).max(1000) });

/** Site, hôte et compte d'annulations, pour une décision admin. */
async function loadSanctionTarget(id: string) {
  const concierge = await prisma.conciergeService.findUnique({
    where: { id },
    include: { owner: { include: { profile: true } } },
  });
  if (!concierge) throw new ApiError(404, 'Conciergerie introuvable');
  assertSiteNotClosed(concierge);
  return concierge;
}

async function notifySanction(
  c: Awaited<ReturnType<typeof loadSanctionTarget>>,
  kind: 'notice' | 'suspended' | 'lifted',
  extra: { reason?: string; until?: Date } = {},
) {
  try {
    const subject = {
      notice: `Procédure ouverte — annulations répétées (${c.name})`,
      suspended: `Suspension des nouvelles réservations — ${c.name}`,
      lifted: `Fin de la suspension — ${c.name}`,
    }[kind];
    await sendEmail({
      to: c.owner.profile?.email ?? c.owner.email,
      subject,
      html: sanctionEmailHtml({
        kind,
        ownerName: c.owner.profile?.fullName ?? '',
        conciergeName: c.name,
        observationDays: OBSERVATION_DAYS,
        until: extra.until ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(extra.until) : undefined,
        reason: extra.reason,
        url: `${env.appUrl}/owner/concierges`,
      }),
    });
  } catch (err) {
    logger.warn('sanctions.notify_failed', { concierge_id: c.id, error: String(err) });
  }
}

// POST /api/concierges/:id/sanction-notice — admin : ouvre la procédure (le site compte au
// moins 3 annulations sur 90 jours). L'hôte est invité à présenter ses observations sous 7 j.
router.post(
  '/:id/sanction-notice',
  authenticate,
  requireRole('admin'),
  validateBody(sanctionReason),
  asyncHandler(async (req, res) => {
    const c = await loadSanctionTarget(req.params.id);
    if (!acceptedSanctions(c.owner.termsVersion)) {
      throw new ApiError(409, "L'hôte n'a pas accepté les conditions qui prévoient cette procédure");
    }
    if (c.sanctionNoticeAt) throw new ApiError(409, 'Une procédure est déjà ouverte pour ce site');
    const count = await countHostCancellations(c.id);
    if (count < CANCELLATION_PROCEDURE_AT) {
      throw new ApiError(
        409,
        `La procédure suppose au moins ${CANCELLATION_PROCEDURE_AT} annulations sur ${CANCELLATION_WINDOW_DAYS} jours (${count} pour ce site)`,
      );
    }
    const updated = await prisma.conciergeService.update({
      where: { id: c.id },
      data: { sanctionNoticeAt: new Date(), sanctionNoticeReason: req.body.reason },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.sanction_notice',
      targetType: 'concierge',
      targetId: c.id,
      metadata: { reason: req.body.reason, cancellations: count, owner_id: c.ownerId },
      ip: req.ip,
    });
    await notifySanction(c, 'notice', { reason: req.body.reason });
    res.json(serializeConciergeForHost(updated));
  }),
);

// POST /api/concierges/:id/suspend — admin : après le délai d'observations, suspend les
// nouvelles réservations et nouveaux pass du site 30 jours, par décision motivée. Les
// réservations payées restent dues et honorées.
router.post(
  '/:id/suspend',
  authenticate,
  requireRole('admin'),
  validateBody(sanctionReason),
  asyncHandler(async (req, res) => {
    const c = await loadSanctionTarget(req.params.id);
    if (!acceptedSanctions(c.owner.termsVersion)) {
      throw new ApiError(409, "L'hôte n'a pas accepté les conditions qui prévoient cette mesure");
    }
    if (!c.sanctionNoticeAt) throw new ApiError(409, "Ouvrez d'abord la procédure : l'hôte doit pouvoir présenter ses observations");
    const now = new Date();
    const observationEnd = new Date(c.sanctionNoticeAt.getTime() + OBSERVATION_DAYS * DAY_MS);
    if (now < observationEnd) {
      throw new ApiError(409, `Le délai d'observations court jusqu'au ${observationEnd.toLocaleDateString('fr-FR')}`);
    }
    const until = new Date(now.getTime() + SUSPENSION_DAYS * DAY_MS);
    const recidivism = Boolean(await lastSuspension(c.id, now));
    const updated = await prisma.conciergeService.update({
      where: { id: c.id },
      data: { suspendedUntil: until, suspensionReason: req.body.reason, sanctionNoticeAt: null, sanctionNoticeReason: null },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.suspend',
      targetType: 'concierge',
      targetId: c.id,
      metadata: {
        reason: req.body.reason,
        until: until.toISOString(),
        cancellations: await countHostCancellations(c.id, now),
        // Récidive dans les 12 mois : la résiliation (préavis 30 j) se décide hors application.
        recidivism,
        owner_id: c.ownerId,
      },
      ip: req.ip,
    });
    emitAvailabilityChanged(c.id);
    await notifySanction(c, 'suspended', { reason: req.body.reason, until });
    res.json({ ...serializeConciergeForHost(updated), recidivism });
  }),
);

// POST /api/concierges/:id/unsuspend — admin : lève la suspension, ou clôt une procédure
// ouverte sans suspendre (observations retenues). Motivé et tracé.
router.post(
  '/:id/unsuspend',
  authenticate,
  requireRole('admin'),
  validateBody(sanctionReason),
  asyncHandler(async (req, res) => {
    const c = await loadSanctionTarget(req.params.id);
    const wasSuspended = Boolean(c.suspendedUntil && c.suspendedUntil > new Date());
    if (!wasSuspended && !c.sanctionNoticeAt) throw new ApiError(409, 'Aucune procédure ni suspension en cours');
    const updated = await prisma.conciergeService.update({
      where: { id: c.id },
      data: { suspendedUntil: null, suspensionReason: null, sanctionNoticeAt: null, sanctionNoticeReason: null },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'concierge.unsuspend',
      targetType: 'concierge',
      targetId: c.id,
      metadata: { reason: req.body.reason, was_suspended: wasSuspended, owner_id: c.ownerId },
      ip: req.ip,
    });
    if (wasSuspended) {
      emitAvailabilityChanged(c.id);
      await notifySanction(c, 'lifted');
    }
    res.json(serializeConciergeForHost(updated));
  }),
);

export default router;

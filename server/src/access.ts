import { createHash, createHmac, createPrivateKey, createPublicKey, hkdfSync, sign, verify } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { ApiError } from './http.js';
import { base32Encode, matchTotpCounter } from './auth/totp.js';
import { recordAudit } from './audit.js';

/**
 * Lot C2 — entrée sur un site avec un pass, y compris sans réseau.
 *
 * - **QR** : jeton signé Ed25519 `BC1.<charge>.<signature>` suivi du code TOTP du moment
 *   (`BC1.<charge>.<signature>.<123456>`). La charge `{pass, site, exp, kid}` n'a rien de
 *   secret : l'appareil de contrôle la vérifie avec la seule clé publique. Le code TOTP
 *   (30 s) rend inutile une capture d'écran.
 * - **PIN** : ce même code à 6 chiffres, tapé à la main. Il vient d'un secret propre au pass,
 *   dérivé de la clé PIN du site : le cycliste reçoit le secret de son pass, l'appareil de
 *   contrôle la clé du site (pour vérifier tous ses pass hors ligne).
 * - **Le serveur reste juge** : `verifyAccess` revalide toute entrée, y compris celles
 *   acceptées hors ligne puis resynchronisées (`occurredAt`), et l'unicité (pass, pas TOTP)
 *   en base empêche le rejeu.
 *
 * - **Lot K — clé PIN versionnée** : chaque départ du personnel d'un site (retrait de
 *   l'organisation, rôle sans accès, effacement du compte, site détaché) ajoute une version
 *   (`site_pin_key_rotations`). L'ancien membre garde une clé qui ne vérifie plus rien ; les
 *   cyclistes reçoivent leur nouveau secret à la prochaine ouverture de « Mon accès » en ligne.
 *   La clé d'un instant est celle de la dernière version rotée avant lui : une entrée acceptée
 *   hors ligne avant la rotation se revalide encore à la resynchronisation.
 *
 * ponytail: une seule clé de signature (`ACCESS_KID`) ; changer ACCESS_SECRET invalide tous les
 * QR jusqu'au prochain rafraîchissement en ligne.
 */

const master = env.accessSecret || env.jwtAccessSecret;
const derive = (label: string) => Buffer.from(hkdfSync('sha256', master, '', label, 32));

// PKCS#8 (DER) d'une clé Ed25519 = préfixe fixe + graine de 32 octets.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const privateKey = createPrivateKey({
  key: Buffer.concat([ED25519_PKCS8_PREFIX, derive('bc-access-ed25519')]),
  format: 'der',
  type: 'pkcs8',
});
const publicKey = createPublicKey(privateKey);
const publicKeyRaw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
export const ACCESS_KID = createHash('sha256').update(publicKeyRaw).digest('hex').slice(0, 8);
const pinMaster = derive('bc-access-pin');

export const STEP_SECONDS = 30;
/** Une entrée acceptée hors ligne doit être resynchronisée dans ce délai. */
export const OFFLINE_SYNC_MAX_MS = 7 * 86_400_000;
const BUNDLE_TTL_MS = 86_400_000;
/** Statuts de pass qui ouvrent la porte (un impayé garde sa période déjà payée). */
const ENTITLED = ['active', 'past_due'];
const SITE_STAFF = ['owner', 'manager', 'staff']; // = PIN_KEY_HOLDER_ROLES
const SITE_MANAGERS = ['owner', 'manager'];

const b64 = (b: Buffer) => b.toString('base64url');

/** Clé PIN d'un site pour une version : la version 0 garde la dérivation d'origine. */
export function sitePinKey(siteId: string, version = 0): Buffer {
  return createHmac('sha256', pinMaster).update(version === 0 ? siteId : `${siteId}:v${version}`).digest();
}

/** Secret TOTP d'un pass (20 octets) : HMAC de son id par la clé PIN du site (version donnée). */
export function passPinSecret(siteId: string, passId: string, version = 0): Buffer {
  return createHmac('sha256', sitePinKey(siteId, version)).update(passId).digest().subarray(0, 20);
}

const passTotpSecret = (siteId: string, passId: string, version: number) =>
  base32Encode(passPinSecret(siteId, passId, version));

/** Version de la clé PIN en vigueur sur un site à l'instant `at` (0 sans rotation). */
export async function pinKeyVersionAt(siteId: string, at: Date = new Date()): Promise<number> {
  const last = await prisma.sitePinKeyRotation.findFirst({
    where: { conciergeId: siteId, rotatedAt: { lte: at } },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  return last?.version ?? 0;
}

export type PinKeyRotationReason =
  | 'member_removed'
  | 'member_role_changed'
  | 'account_erased'
  | 'site_detached'
  | 'account_suspended'
  | 'organization_suspended';

/**
 * Lot K — nouvelle version de la clé PIN de chaque site, sous verrou de sa ligne (deux départs
 * simultanés donnent deux versions, jamais un conflit). Tracé `access.pin_key_rotate` par site.
 */
export async function rotateSitePinKeys(siteIds: string[], reason: PinKeyRotationReason, actorId: string | null) {
  for (const siteId of new Set(siteIds)) {
    const version = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM concierge_services WHERE id = ${siteId}::uuid FOR UPDATE`;
      const last = await tx.sitePinKeyRotation.findFirst({
        where: { conciergeId: siteId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const next = (last?.version ?? 0) + 1;
      await tx.sitePinKeyRotation.create({ data: { conciergeId: siteId, version: next, reason } });
      return next;
    });
    await recordAudit({
      actorId,
      action: 'access.pin_key_rotate',
      targetType: 'concierge',
      targetId: siteId,
      metadata: { reason, version },
    });
  }
}

/** Sites dont le personnel vient de l'organisation (`org_id`) : à roter au départ d'un membre. */
export async function orgSiteIds(orgIds: string[]): Promise<string[]> {
  if (orgIds.length === 0) return [];
  const sites = await prisma.conciergeService.findMany({ where: { orgId: { in: orgIds } }, select: { id: true } });
  return sites.map((s) => s.id);
}

/** Rôles d'organisation qui reçoivent la clé PIN d'un site (paquet hors ligne). */
export const PIN_KEY_HOLDER_ROLES = ['owner', 'manager', 'staff'];

/**
 * Lot AD (S2) : sites dont un compte détient la clé PIN — ceux dont il est l'hôte et ceux des
 * organisations où son rôle la reçoit. À roter quand ce compte est suspendu.
 */
export async function pinKeySiteIdsOfUser(userId: string): Promise<string[]> {
  const [owned, memberships] = await Promise.all([
    prisma.conciergeService.findMany({ where: { ownerId: userId, deletedAt: null }, select: { id: true } }),
    prisma.organizationMember.findMany({ where: { userId, role: { in: PIN_KEY_HOLDER_ROLES } }, select: { orgId: true } }),
  ]);
  return [...new Set([...owned.map((s) => s.id), ...(await orgSiteIds(memberships.map((m) => m.orgId)))])];
}

interface PassTokenPayload {
  pass: string;
  site: string;
  exp: number; // secondes epoch
  kid: string;
}

export function signPassToken(p: { passId: string; siteId: string; exp: Date }): string {
  const payload: PassTokenPayload = { pass: p.passId, site: p.siteId, exp: Math.floor(p.exp.getTime() / 1000), kid: ACCESS_KID };
  const body = `BC1.${b64(Buffer.from(JSON.stringify(payload)))}`;
  return `${body}.${b64(sign(null, Buffer.from(body), privateKey))}`;
}

/** Charge utile d'un jeton à la signature valide, ou null (falsifié, illisible, autre clé). */
function readPassToken(token: string): PassTokenPayload | null {
  const [version, payload, sig] = token.split('.');
  if (version !== 'BC1' || !payload || !sig) return null;
  try {
    if (!verify(null, Buffer.from(`BC1.${payload}`), publicKey, Buffer.from(sig, 'base64url'))) return null;
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof p.pass !== 'string' || typeof p.site !== 'string' || typeof p.exp !== 'number') return null;
    return p.kid === ACCESS_KID ? p : null;
  } catch {
    return null;
  }
}

type PassAccessState = {
  status: string;
  startsAt: Date | null;
  endsAt: Date | null;
  accessRevokedAt: Date | null;
};

/** Le pass ouvre-t-il la porte à l'instant `at` ? Une révocation ne vaut que pour la suite. */
function entitled(p: PassAccessState, at: Date): boolean {
  return (
    ENTITLED.includes(p.status) &&
    (!p.accessRevokedAt || p.accessRevokedAt > at) &&
    !!p.startsAt &&
    !!p.endsAt &&
    p.startsAt <= at &&
    at < p.endsAt
  );
}

type Actor = { id: string; role: string };

/**
 * Personnel habilité sur un site : admin, hôte du site, ou membre (rôle listé) de
 * l'organisation non suspendue qui le porte. Relu en base à chaque appel, comme `requireOrgRole`.
 */
async function assertSiteRole(actor: Actor, siteId: string, roles: string[]) {
  const site = await prisma.conciergeService.findUnique({ where: { id: siteId }, select: { id: true, ownerId: true, orgId: true } });
  if (!site) throw new ApiError(404, 'Site introuvable');
  if (actor.role === 'admin' || site.ownerId === actor.id) return site;
  if (site.orgId) {
    const m = await prisma.organizationMember.findUnique({
      where: { orgId_userId: { orgId: site.orgId, userId: actor.id } },
      include: { org: { select: { status: true } } },
    });
    if (m && roles.includes(m.role) && m.org.status !== 'suspended') return site;
  }
  throw new ApiError(403, "Vous n'êtes pas habilité sur ce site");
}

/** Identifiants d'accès du cycliste pour son pass : jeton signé + secret TOTP (à garder hors ligne). */
export async function issueCredential(userId: string, passId: string) {
  const pass = await prisma.pass.findUnique({ where: { id: passId } });
  if (!pass || pass.userId !== userId || !pass.conciergeId) throw new ApiError(404, 'Pass introuvable');
  if (!entitled(pass, new Date())) throw new ApiError(409, 'Ce pass ne donne pas accès en ce moment');
  return {
    pass_id: pass.id,
    site_id: pass.conciergeId,
    token: signPassToken({ passId: pass.id, siteId: pass.conciergeId, exp: pass.endsAt! }),
    pin_secret: b64(passPinSecret(pass.conciergeId, pass.id, await pinKeyVersionAt(pass.conciergeId))),
    expires_at: pass.endsAt,
    step_seconds: STEP_SECONDS,
    digits: 6,
  };
}

export interface VerifyInput {
  siteId: string;
  qr?: string;
  pin?: string;
  /** Présent pour une entrée acceptée hors ligne puis resynchronisée. */
  occurredAt?: Date;
}

/**
 * Seule voie d'écriture d'une entrée (`access_entries`). Refus : 400 QR falsifié ou
 * illisible, 404 PIN inconnu, 409 mauvais site / expiré / pass révoqué ou inactif / code
 * périmé / rejeu.
 */
export async function verifyAccess(input: VerifyInput, actor: Actor) {
  await assertSiteRole(actor, input.siteId, SITE_STAFF);
  const now = Date.now();
  const at = input.occurredAt ?? new Date(now);
  if (at.getTime() > now + 60_000 || now - at.getTime() > OFFLINE_SYNC_MAX_MS) {
    throw new ApiError(400, 'Horodatage hors de la fenêtre de synchronisation');
  }

  let passId: string;
  let counter: number | null;
  // Lot K : la clé valable au moment du passage (une entrée hors ligne d'avant une rotation
  // se vérifie avec l'ancienne version, une entrée d'après avec la nouvelle seulement).
  const keyVersion = await pinKeyVersionAt(input.siteId, at);
  if (input.qr) {
    const parts = input.qr.trim().split('.');
    const payload = parts.length === 4 ? readPassToken(parts.slice(0, 3).join('.')) : null;
    if (!payload) throw new ApiError(400, 'QR code invalide');
    if (payload.site !== input.siteId) throw new ApiError(409, "Ce pass n'est pas valable sur ce site");
    if (payload.exp * 1000 <= at.getTime()) throw new ApiError(409, 'QR code expiré');
    passId = payload.pass;
    counter = matchTotpCounter(passTotpSecret(input.siteId, passId, keyVersion), parts[3], at.getTime());
  } else {
    // ponytail: un HMAC par pass valide du site et par PIN tapé — à indexer si un site
    // dépasse quelques milliers de pass actifs.
    const candidates = await prisma.pass.findMany({
      where: {
        conciergeId: input.siteId,
        status: { in: ENTITLED },
        startsAt: { lte: at },
        endsAt: { gt: at },
        OR: [{ accessRevokedAt: null }, { accessRevokedAt: { gt: at } }],
      },
      select: { id: true },
    });
    const matches = candidates
      .map((p) => ({
        id: p.id,
        counter: matchTotpCounter(passTotpSecret(input.siteId, p.id, keyVersion), input.pin ?? '', at.getTime()),
      }))
      .filter((m) => m.counter !== null);
    if (matches.length === 0) throw new ApiError(404, 'Code PIN inconnu ou expiré');
    if (matches.length > 1) throw new ApiError(409, 'Ce PIN correspond à plusieurs pass : scannez le QR code');
    passId = matches[0].id;
    counter = matches[0].counter;
  }

  const pass = await prisma.pass.findUnique({ where: { id: passId } });
  if (!pass || pass.conciergeId !== input.siteId || !entitled(pass, at)) {
    throw new ApiError(409, 'Pass révoqué ou inactif');
  }
  if (counter === null) throw new ApiError(409, 'Code périmé : le cycliste doit rafraîchir son QR code');

  try {
    return await prisma.accessEntry.create({
      data: {
        passId,
        conciergeId: input.siteId,
        verifiedById: actor.id,
        method: input.qr ? 'qr' : 'pin',
        offline: Boolean(input.occurredAt),
        totpCounter: counter,
        occurredAt: at,
      },
      include: { pass: { select: { endsAt: true } } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'Ce code a déjà servi (rejeu)');
    }
    throw err;
  }
}

/**
 * Ce que l'appareil de contrôle met en cache pour vérifier sans réseau : clé publique, clé
 * PIN du site, pass valides (pour retrouver un PIN tapé) et pass révoqués encore non expirés
 * (un QR signé reste lisible jusqu'à son `exp`). À rafraîchir avant `refresh_before`.
 */
export async function offlineBundle(siteId: string, actor: Actor) {
  await assertSiteRole(actor, siteId, SITE_STAFF);
  const now = new Date();
  const passes = await prisma.pass.findMany({
    where: { conciergeId: siteId, endsAt: { gt: now } },
    select: { id: true, status: true, startsAt: true, endsAt: true, accessRevokedAt: true },
  });
  const version = await pinKeyVersionAt(siteId, now);
  return {
    site_id: siteId,
    kid: ACCESS_KID,
    public_key: b64(publicKeyRaw),
    site_pin_key: b64(sitePinKey(siteId, version)),
    pin_key_version: version,
    step_seconds: STEP_SECONDS,
    digits: 6,
    passes: passes.filter((p) => entitled(p, now)).map((p) => ({ id: p.id, starts_at: p.startsAt, ends_at: p.endsAt })),
    revoked: passes.filter((p) => !entitled(p, now)).map((p) => p.id),
    generated_at: now,
    refresh_before: new Date(now.getTime() + BUNDLE_TTL_MS),
  };
}

/** Coupe (ou rétablit) l'accès d'un pass sur incident. Réservé aux gestionnaires du site. */
export async function setAccessRevoked(passId: string, revoked: boolean, actor: Actor) {
  const pass = await prisma.pass.findUnique({ where: { id: passId } });
  if (!pass || !pass.conciergeId) throw new ApiError(404, 'Pass introuvable');
  await assertSiteRole(actor, pass.conciergeId, SITE_MANAGERS);
  return prisma.pass.update({
    where: { id: pass.id },
    data: { accessRevokedAt: revoked ? (pass.accessRevokedAt ?? new Date()) : null },
  });
}

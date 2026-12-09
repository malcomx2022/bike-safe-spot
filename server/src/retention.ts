import { prisma } from './prisma.js';
import { env } from './env.js';
import { OFFLINE_SYNC_MAX_MS } from './access.js';
import { deleteEvidence, EVIDENCE_RETENTION_DAYS } from './evidence.js';
import { deleteImage } from './storage.js';
import { logger } from './logger.js';

const DAY_MS = 86_400_000;

/**
 * Marge après expiration avant de supprimer un jeton. Un refresh token tourné puis
 * présenté à nouveau révoque toute sa famille (`refreshTokens.ts`) : tant qu'il est en base,
 * ce signal de vol existe. Au-delà de l'expiration plus cette marge, le jeton serait de toute
 * façon refusé, et sa ligne n'a plus d'usage.
 */
export const TOKEN_PURGE_GRACE_DAYS = 30;

/**
 * Un passage reste nécessaire tant qu'une entrée hors ligne du même pas TOTP peut encore être
 * resynchronisée (`OFFLINE_SYNC_MAX_MS`, 7 jours) : `(pass_id, totp_counter)` unique y fait
 * barrage au rejeu. Une durée plus courte est relevée à ce plancher.
 */
export const ACCESS_ENTRY_RETENTION_MIN_DAYS = Math.ceil(OFFLINE_SYNC_MAX_MS / DAY_MS) + 1;

export interface TokenPurgeResult {
  refresh_tokens: number;
  password_reset_tokens: number;
  email_verification_tokens: number;
  /** Lot B — invitations aux organisations (adresse d'un tiers) expirées depuis 30 jours. */
  organization_invitations: number;
}

/** Supprime les jetons expirés depuis plus de `TOKEN_PURGE_GRACE_DAYS` (hachés, sans usage). */
export async function purgeExpiredTokens(now: Date = new Date()): Promise<TokenPurgeResult> {
  const where = { expiresAt: { lt: new Date(now.getTime() - TOKEN_PURGE_GRACE_DAYS * DAY_MS) } };
  const [refresh, reset, verification, invitations] = await Promise.all([
    prisma.refreshToken.deleteMany({ where }),
    prisma.passwordResetToken.deleteMany({ where }),
    prisma.emailVerificationToken.deleteMany({ where }),
    prisma.organizationInvitation.deleteMany({ where }),
  ]);
  return {
    refresh_tokens: refresh.count,
    password_reset_tokens: reset.count,
    email_verification_tokens: verification.count,
    organization_invitations: invitations.count,
  };
}

export interface RetentionPolicy {
  /** Passages sur les sites (`access_entries`) ; 0 = conservés jusqu'à la suppression du compte. */
  accessEntryDays: number;
  /** IP et email du journal d'audit ; 0 = conservés (la ligne, elle, reste toujours). */
  auditPersonalDataDays: number;
}

export interface RetentionResult {
  access_entries_deleted: number;
  audit_logs_cleared: number;
  /** Identité légale des hôtes effacés (`erased_account_archives`), durées légales fixes. */
  legal_archive_kyc_cleared: number;
  legal_archive_deleted: number;
  /** Photos de non-présentation purgées (Décision 2, 30 jours). */
  no_show_photos_deleted: number;
  orphan_uploads_deleted: number;
  policy: { access_entry_days: number; audit_personal_data_days: number };
}

export function retentionPolicyFromEnv(): RetentionPolicy {
  return {
    accessEntryDays: env.accessEntryRetentionDays,
    auditPersonalDataDays: env.auditPersonalDataRetentionDays,
  };
}

/**
 * Durées de conservation (RELECTURE_JURIDIQUE § 3, décision D5). Désactivées par défaut :
 * le juriste fixe les durées, le déploiement les renseigne. Le journal d'audit n'est jamais
 * supprimé (ajout seul, imposé par la base) : seules son adresse IP et la clé `email` de ses
 * metadata sont retirées — la seule modification que le trigger `audit_logs_append_only`
 * accepte.
 */
export async function applyRetention(
  now: Date = new Date(),
  policy: RetentionPolicy = retentionPolicyFromEnv(),
): Promise<RetentionResult> {
  const accessDays =
    policy.accessEntryDays > 0 ? Math.max(policy.accessEntryDays, ACCESS_ENTRY_RETENTION_MIN_DAYS) : 0;
  const auditDays = Math.max(0, policy.auditPersonalDataDays);

  let accessDeleted = 0;
  if (accessDays > 0) {
    const cutoff = new Date(now.getTime() - accessDays * DAY_MS);
    accessDeleted = (await prisma.accessEntry.deleteMany({ where: { occurredAt: { lt: cutoff } } })).count;
  }

  let auditCleared = 0;
  if (auditDays > 0) {
    const cutoff = new Date(now.getTime() - auditDays * DAY_MS);
    auditCleared = await prisma.$executeRaw`
      UPDATE audit_logs
      SET ip = NULL,
          metadata = CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata - 'email' ELSE metadata END
      WHERE created_at < ${cutoff}
        AND (ip IS NOT NULL OR (jsonb_typeof(metadata) = 'object' AND metadata ? 'email'))`;
  }

  // Toujours appliquée : ces durées sont fixées par la loi (DSA 6 mois, comptabilité 10 ans),
  // pas par le déploiement ; elles sont posées sur chaque ligne à l'effacement (`gdpr.ts`).
  const kycCleared = await prisma.erasedAccountArchive.updateMany({
    where: { kycRetainUntil: { lt: now }, OR: [{ phone: { not: null } }, { stripeAccountId: { not: null } }] },
    data: { phone: null, stripeAccountId: null },
  });
  const archiveDeleted = await prisma.erasedAccountArchive.deleteMany({ where: { accountingRetainUntil: { lt: now } } });

  const photosDeleted = await purgeNoShowPhotos(now);
  const uploadsDeleted = await purgeOrphanUploads(now);

  return {
    access_entries_deleted: accessDeleted,
    audit_logs_cleared: auditCleared,
    legal_archive_kyc_cleared: kycCleared.count,
    legal_archive_deleted: archiveDeleted.count,
    no_show_photos_deleted: photosDeleted,
    orphan_uploads_deleted: uploadsDeleted,
    policy: { access_entry_days: accessDays, audit_personal_data_days: auditDays },
  };
}

/**
 * Décision 2 : la photo d'un constat de non-présentation ne sert qu'à trancher une
 * contestation. Elle est supprimée `EVIDENCE_RETENTION_DAYS` (30) jours après le constat ; un
 * litige sur la réservation la retient tant qu'il est ouvert, puis 30 jours après sa clôture.
 * Toujours appliquée (durée fixée par la décision, pas par le déploiement). Le fichier est
 * supprimé avant la colonne : en cas d'échec, la ligne reste et le passage suivant réessaie
 * (lot AA : sans arrêter les autres).
 */
export async function purgeNoShowPhotos(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EVIDENCE_RETENTION_DAYS * DAY_MS);
  const due = await prisma.reservation.findMany({
    where: {
      noShowPhotoKey: { not: null },
      noShowPhotoAt: { lt: cutoff },
      disputes: {
        none: {
          OR: [
            { status: 'open' },
            { resolvedAt: { gte: cutoff } },
            { resolvedAt: null, updatedAt: { gte: cutoff } },
          ],
        },
      },
    },
    select: { id: true, noShowPhotoKey: true },
    take: 500,
  });
  let deleted = 0;
  for (const r of due) {
    // Lot AA : un fichier qui ne se supprime pas (stockage indisponible, droits) est sauté et
    // réessayé au passage suivant ; il n'arrête plus la purge des autres preuves ni des images.
    try {
      await deleteEvidence(r.noShowPhotoKey!);
    } catch (err) {
      logger.warn('retention.evidence_delete_failed', { error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const done = await prisma.reservation.updateMany({
      where: { id: r.id, noShowPhotoKey: r.noShowPhotoKey },
      data: { noShowPhotoKey: null },
    });
    deleted += done.count;
  }
  return deleted;
}

/** Lot N : délai laissé pour rattacher une image envoyée à une fiche (formulaire en cours). */
export const ORPHAN_UPLOAD_HOURS = 24;

/**
 * Lot N : supprime les images envoyées il y a plus de `ORPHAN_UPLOAD_HOURS` qu'aucune fiche
 * ne référence (jamais rattachées, retirées d'une fiche, fiche fermée). Le fichier part avant
 * la ligne : en cas d'échec, la ligne reste et le passage suivant réessaie. Toujours appliquée.
 */
export async function purgeOrphanUploads(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - ORPHAN_UPLOAD_HOURS * 3_600_000);
  const due = await prisma.$queryRaw<{ id: string; ref: string }[]>`
    SELECT u.id, u.ref FROM uploaded_images u
    WHERE u.created_at < ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM concierge_services c WHERE u.ref = ANY(c.images))
    ORDER BY u.created_at
    LIMIT 500`;
  let deleted = 0;
  for (const u of due) {
    try {
      await deleteImage(u.ref);
    } catch (err) {
      logger.warn('retention.upload_delete_failed', { error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    deleted += (await prisma.uploadedImage.deleteMany({ where: { id: u.id } })).count;
  }
  return deleted;
}

/** Lot AL (DSA) : durée de conservation du texte d'un signalement tranché et de l'adresse du signalant. */
export const DECIDED_REPORT_RETENTION_DAYS = 365;

/**
 * Un signalement tranché depuis un an garde sa catégorie, sa cible et sa décision (rapport de
 * transparence) ; son texte et l'adresse du signalant sont effacés.
 */
export async function purgeDecidedReports(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - DECIDED_REPORT_RETENTION_DAYS * 86_400_000);
  const purged = await prisma.contentReport.updateMany({
    where: { status: { not: 'open' }, decidedAt: { lt: cutoff }, OR: [{ description: { not: '' } }, { reporterEmail: { not: null } }] },
    data: { description: '', reporterEmail: null },
  });
  return purged.count;
}

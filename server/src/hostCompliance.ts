import { z } from 'zod';
import type { Profile, InsuranceCertificate } from '@prisma/client';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { ApiError } from './http.js';
import { sendEmail, insuranceExpiryEmailHtml } from './email.js';
import { deleteEvidence } from './evidence.js';
import { logger } from './logger.js';

/**
 * Lot AL — conformité de l'hôte.
 *
 * D3 : la plateforme est une place de marché. Elle dit au cycliste si l'hôte est un
 * professionnel ou un particulier (L111-7 et D111-8 C. conso. : face à un particulier, le droit
 * de la consommation ne s'applique pas) et collecte les données de déclaration DAC7
 * (directive 2021/514, art. 1649 ter A CGI ; la location d'un emplacement est une location de
 * bien immobilier au sens de DAC7). Seule la qualité de l'hôte est publique.
 *
 * D1 : l'hôte justifie d'une assurance (RC biens confiés ≥ 5 000 €/vélo et 50 000 €/sinistre,
 * RC exploitation ≥ 1 M€). L'attestation est un fichier privé, vérifié par un admin.
 */

export const HOST_STATUSES = ['professional', 'individual'] as const;
export type HostStatus = (typeof HOST_STATUSES)[number];

/** Seuils d'assurance exigés de l'hôte (D1) : un minimum, jamais une limite opposée au cycliste. */
export const INSURANCE_MINIMUMS = { perBike: 5000, perClaim: 50000, bodilyInjury: 1_000_000 } as const;

/** Un SIRET : 14 chiffres, clé de Luhn (La Poste, 356 000 552 xxxxx, fait exception). */
export function validSiret(value: string): boolean {
  if (!/^\d{14}$/.test(value)) return false;
  if (value.startsWith('356000000')) {
    return [...value].reduce((sum, d) => sum + Number(d), 0) % 5 === 0;
  }
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let d = Number(value[13 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');
const compact = (v: string) => v.replace(/\s+/g, '');

function age(birth: Date, now: Date): number {
  let years = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) years -= 1;
  return years;
}

const taxAddress = z.string().trim().min(10, 'Adresse complète attendue').max(300);

export const hostInfoSchema = z.discriminatedUnion('host_status', [
  z.object({
    host_status: z.literal('professional'),
    legal_name: z.string().trim().min(2).max(200),
    siret: z
      .string()
      .transform(compact)
      .refine(validSiret, 'SIRET invalide (14 chiffres)'),
    vat_number: z
      .string()
      .transform(compact)
      .refine((v) => v === '' || /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(v.toUpperCase()), 'Numéro de TVA invalide')
      .transform((v) => v.toUpperCase())
      .optional(),
    tax_address: taxAddress,
  }),
  z.object({
    host_status: z.literal('individual'),
    birth_date: isoDate.refine((v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && age(d, new Date()) >= 18 && age(d, new Date()) < 120;
    }, 'Vous devez avoir 18 ans ou plus'),
    tax_address: taxAddress,
    // Numéro fiscal (NIF, 13 chiffres en France) ; un autre État membre a son propre format.
    tax_id: z
      .string()
      .transform(compact)
      .refine((v) => /^[0-9A-Za-z]{8,20}$/.test(v), 'Numéro fiscal invalide'),
  }),
]);
export type HostInfoInput = z.infer<typeof hostInfoSchema>;

/** Données attendues pour la qualité déclarée : complètes, la fiche peut être approuvée. */
export function hostInfoComplete(p: Pick<Profile, 'hostStatus' | 'legalName' | 'siret' | 'taxAddress' | 'birthDate' | 'taxId' | 'fullName'> | null): boolean {
  if (!p?.hostStatus || !p.taxAddress) return false;
  if (p.hostStatus === 'professional') return Boolean(p.legalName && p.siret);
  return Boolean(p.birthDate && p.taxId && p.fullName);
}

export function serializeHostInfo(p: Profile | null) {
  return {
    host_status: (p?.hostStatus as HostStatus | null) ?? null,
    legal_name: p?.legalName ?? null,
    siret: p?.siret ?? null,
    vat_number: p?.vatNumber ?? null,
    birth_date: p?.birthDate ? p.birthDate.toISOString().slice(0, 10) : null,
    tax_address: p?.taxAddress ?? null,
    tax_id: p?.taxId ?? null,
    updated_at: p?.hostInfoUpdatedAt ? p.hostInfoUpdatedAt.toISOString() : null,
    complete: hostInfoComplete(p),
  };
}

/** Écrit la déclaration ; les champs de l'autre qualité sont vidés (pas de donnée périmée). */
export function hostInfoData(input: HostInfoInput, now: Date = new Date()) {
  if (input.host_status === 'professional') {
    return {
      hostStatus: 'professional',
      legalName: input.legal_name,
      siret: input.siret,
      vatNumber: input.vat_number || null,
      taxAddress: input.tax_address,
      birthDate: null,
      taxId: null,
      hostInfoUpdatedAt: now,
    };
  }
  return {
    hostStatus: 'individual',
    legalName: null,
    siret: null,
    vatNumber: null,
    taxAddress: input.tax_address,
    birthDate: new Date(`${input.birth_date}T00:00:00Z`),
    taxId: input.tax_id,
    hostInfoUpdatedAt: now,
  };
}

const startOfDayUtc = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Attestation acceptée et valide aujourd'hui (la date d'échéance est incluse). */
export function currentInsurance(ownerId: string, now: Date = new Date()): Promise<InsuranceCertificate | null> {
  return prisma.insuranceCertificate.findFirst({
    where: { ownerId, status: 'accepted', validUntil: { gte: startOfDayUtc(now) } },
    orderBy: { validUntil: 'desc' },
  });
}

export function serializeInsurance(c: InsuranceCertificate, opts: { withReview?: boolean } = {}) {
  return {
    id: c.id,
    insurer: c.insurer,
    policy_number: c.policyNumber,
    valid_until: c.validUntil.toISOString().slice(0, 10),
    status: c.status,
    has_file: Boolean(c.fileKey),
    rejection_reason: c.rejectionReason ?? null,
    reviewed_at: c.reviewedAt ? c.reviewedAt.toISOString() : null,
    created_at: c.createdAt.toISOString(),
    ...(opts.withReview ? { owner_id: c.ownerId } : {}),
  };
}

/**
 * Approbation d'une fiche (`HOST_COMPLIANCE_REQUIRED`) : hôte déclaré (qualité, données DAC7)
 * et assuré. 409 avec ce qui manque, pour que l'admin le dise à l'hôte.
 */
export async function assertHostCompliant(ownerId: string, now: Date = new Date()): Promise<void> {
  if (!env.hostComplianceRequired) return;
  const profile = await prisma.profile.findUnique({ where: { id: ownerId } });
  const missing: string[] = [];
  if (!hostInfoComplete(profile)) missing.push("statut d'hôte et informations fiscales");
  if (!(await currentInsurance(ownerId, now))) missing.push("attestation d'assurance acceptée et en cours de validité");
  if (missing.length) {
    throw new ApiError(409, `Fiche non approuvable : il manque à l'hôte ${missing.join(' et ')}`);
  }
}

const DAY_MS = 86_400_000;
export const INSURANCE_NOTICE_DAYS = 30;

/**
 * Tâche des rappels : prévient l'hôte 30 jours avant l'échéance de son attestation, puis à
 * l'échéance — une fois chacun, et seulement si aucune attestation plus récente n'est acceptée.
 * La date d'envoi n'est posée que si l'email est parti. Aucune fiche n'est retirée
 * automatiquement : c'est une décision admin (sanctions, § 7).
 */
export async function sendInsuranceExpiryNotices(now: Date = new Date()): Promise<{ insurance_notices_sent: number }> {
  const today = startOfDayUtc(now);
  const soon = new Date(today.getTime() + INSURANCE_NOTICE_DAYS * DAY_MS);
  const due = await prisma.insuranceCertificate.findMany({
    where: {
      status: 'accepted',
      OR: [
        { validUntil: { lte: soon, gte: today }, expirySoonNoticeAt: null },
        { validUntil: { lt: today }, expiredNoticeAt: null },
      ],
      owner: { deletedAt: null },
    },
    include: { owner: { select: { email: true, profile: { select: { fullName: true } } } } },
    take: 200,
  });
  let sent = 0;
  for (const cert of due) {
    // Une attestation plus récente déjà acceptée rend le rappel inutile.
    const newer = await prisma.insuranceCertificate.count({
      where: { ownerId: cert.ownerId, status: 'accepted', validUntil: { gt: cert.validUntil } },
    });
    const expired = cert.validUntil < today;
    const field = expired ? 'expiredNoticeAt' : 'expirySoonNoticeAt';
    if (newer > 0) {
      await prisma.insuranceCertificate.update({ where: { id: cert.id }, data: { expirySoonNoticeAt: now, expiredNoticeAt: expired ? now : null } });
      continue;
    }
    const ok = await sendEmail({
      to: cert.owner.email,
      subject: expired ? 'Votre attestation d\'assurance a expiré' : 'Votre attestation d\'assurance arrive à échéance',
      html: insuranceExpiryEmailHtml({
        customerName: cert.owner.profile?.fullName ?? '',
        validUntil: cert.validUntil.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
        expired,
        profileUrl: `${env.appUrl.replace(/\/$/, '')}/profile`,
      }),
    });
    if (!ok) continue;
    const marked = await prisma.insuranceCertificate.updateMany({
      where: { id: cert.id, [field]: null },
      data: expired ? { expiredNoticeAt: now, expirySoonNoticeAt: cert.expirySoonNoticeAt ?? now } : { expirySoonNoticeAt: now },
    });
    sent += marked.count;
  }
  return { insurance_notices_sent: sent };
}

/** Effacement RGPD : fichiers et lignes des attestations de la personne. */
export async function eraseInsuranceCertificates(ownerId: string): Promise<void> {
  const certs = await prisma.insuranceCertificate.findMany({ where: { ownerId }, select: { id: true, fileKey: true } });
  for (const c of certs) {
    if (!c.fileKey) continue;
    try {
      await deleteEvidence(c.fileKey);
    } catch (err) {
      logger.warn('insurance.file_delete_failed', { error: err instanceof Error ? err.message : String(err) });
    }
  }
  await prisma.insuranceCertificate.deleteMany({ where: { ownerId } });
}

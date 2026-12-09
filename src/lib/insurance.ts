import type { InsuranceCertificateDTO } from '@/lib/apiTypes';

/**
 * Lot AL (décision D1) : montants que la police de l'hôte doit couvrir au minimum, repris de
 * `INSURANCE_MINIMUMS` (`server/src/hostCompliance.ts`) — modifier les deux. Un minimum exigé de
 * l'hôte, jamais un plafond opposé au cycliste.
 */
export const INSURANCE_MINIMUMS = { perBike: 5000, perClaim: 50000, bodilyInjury: 1_000_000 } as const;

const eur = (n: number) => `${n.toLocaleString('fr-FR')} €`;

export const INSURANCE_MINIMUMS_TEXT =
  `Responsabilité civile couvrant les vélos qui vous sont confiés (au moins ${eur(INSURANCE_MINIMUMS.perBike)} par vélo ` +
  `et ${eur(INSURANCE_MINIMUMS.perClaim)} par sinistre) et responsabilité civile d’exploitation (au moins ` +
  `${eur(INSURANCE_MINIMUMS.bodilyInjury)}). Exigée pour que vos fiches soient publiées.`;

export const INSURANCE_STATUS_LABELS: Record<InsuranceCertificateDTO['status'], string> = {
  pending: 'En vérification',
  accepted: 'Acceptée',
  rejected: 'Refusée',
};

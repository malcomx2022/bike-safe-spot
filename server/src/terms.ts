/**
 * Opposabilité des sanctions (DECISIONS_JURIDIQUES § 7.0).
 *
 * Une mesure prévue par les CGU (blocage des réservations après un dépassement impayé,
 * blocage des nouveaux sites après une pénalité impayée, suspension pour annulations
 * répétées) ne s'applique qu'à l'utilisateur qui a accepté une version des CGU qui la
 * prévoit. `SANCTIONS_TERMS_VERSION` est la première de ces versions.
 */
export const SANCTIONS_TERMS_VERSION = '2026-12-04.1';

/** Compare deux versions `AAAA-MM-JJ.n` (n numérique : `.10` vient après `.9`). */
export function compareTermsVersions(a: string, b: string): number {
  const [dateA, revA = '0'] = a.split('.');
  const [dateB, revB = '0'] = b.split('.');
  if (dateA !== dateB) return dateA < dateB ? -1 : 1;
  return Number(revA) - Number(revB);
}

/** L'utilisateur a-t-il accepté une version des CGU qui prévoit les sanctions ? */
export function acceptedSanctions(termsVersion: string | null | undefined): boolean {
  return Boolean(termsVersion) && compareTermsVersions(termsVersion!, SANCTIONS_TERMS_VERSION) >= 0;
}

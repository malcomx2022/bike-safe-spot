import type { SanctionSiteDTO } from '@/lib/apiTypes';

/** Mêmes seuils et délais que le serveur (`server/src/sanctions.ts`) : à modifier des deux côtés. */
export const PROCEDURE_AT = 3;
export const OBSERVATION_DAYS = 7;
const DAY_MS = 86_400_000;

export type SanctionAction = 'notice' | 'suspend' | 'unsuspend';

/** Ce que l'admin peut décider sur ce site, dans l'ordre de la procédure (§ 7.3). */
export function availableActions(site: SanctionSiteDTO, now = new Date()): SanctionAction[] {
  const suspended = Boolean(site.suspended_until && new Date(site.suspended_until) > now);
  if (suspended) return ['unsuspend'];
  if (site.sanction_notice_at) {
    const observed = new Date(site.sanction_notice_at).getTime() + OBSERVATION_DAYS * DAY_MS <= now.getTime();
    return observed && site.owner_accepted_terms ? ['suspend', 'unsuspend'] : ['unsuspend'];
  }
  return site.cancellations >= PROCEDURE_AT && site.owner_accepted_terms ? ['notice'] : [];
}

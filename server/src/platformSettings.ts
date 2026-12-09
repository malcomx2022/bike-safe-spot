import { z } from 'zod';
import { prisma } from './prisma.js';

/**
 * Réglages plateforme modifiables par un admin sans redéploiement : feature flags
 * et tarifs proposés aux propriétaires. Une clé absente de `platform_settings`
 * vaut sa valeur par défaut ci-dessous.
 *
 * Servis publiquement par `GET /api/config` : n'y ajouter aucun secret.
 * La commission reste dans `commission_settings` (versionnée, copiée sur chaque ligne).
 */
export const settingsSchema = z.object({
  /** Parcours « pass » (accueil, page /pass). */
  passes_enabled: z.boolean(),
  /** Accès ponctuel au tarif horaire (< 24 h). Désactivé : l'API refuse ces réservations. */
  hourly_enabled: z.boolean(),
  /** Tarifs proposés à la création d'un site ; le propriétaire reste libre de les changer. */
  suggested_monthly_rate: z.number().min(0).max(10000),
  suggested_daily_rate: z.number().min(1).max(200),
  /** Offre employeur (landing /employeurs) : prix mensuel par salarié et effectif minimum facturé. */
  employer_per_employee_price: z.number().min(0).max(1000),
  employer_min_employees: z.number().int().min(1).max(100000),
  /**
   * Pénalité de l'hôte qui annule une réservation payée : taux du montant payé, minimum
   * et plafond en euros. Taux et minimum à 0 : aucune pénalité.
   */
  host_cancel_penalty_rate: z.number().min(0).max(1),
  host_cancel_penalty_min: z.number().min(0).max(1000),
  host_cancel_penalty_max: z.number().min(0).max(1000),
  /**
   * Lot AK (D7) : médiateur de la consommation auquel la plateforme adhère (Code de la
   * consommation L612-1, L616-1). Information publique, affichée au pied de page, sur la page
   * des litiges et dans l'email de décision d'un litige. Vide tant que l'adhésion n'est pas faite
   * (la liste « prêt pour la mise en ligne » le signale).
   */
  mediator_name: z.string().trim().max(200),
  mediator_url: z.union([
    z.literal(''),
    z.string().trim().max(300).url().refine((u) => u.startsWith('https://'), 'Adresse https attendue'),
  ]),
  mediator_address: z.string().trim().max(300),
});

export type PlatformSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: PlatformSettings = {
  passes_enabled: true,
  hourly_enabled: true,
  suggested_monthly_rate: 24.9,
  suggested_daily_rate: 6,
  employer_per_employee_price: 3,
  employer_min_employees: 50,
  host_cancel_penalty_rate: 0.15,
  host_cancel_penalty_min: 10,
  host_cancel_penalty_max: 50,
  mediator_name: '',
  mediator_url: '',
  mediator_address: '',
};

/** Lot AK (D7) : le médiateur est renseigné (nom et site), sinon rien n'est affiché. */
export function mediatorConfigured(s: Pick<PlatformSettings, 'mediator_name' | 'mediator_url'>): boolean {
  return Boolean(s.mediator_name && s.mediator_url);
}

/**
 * Réglages effectifs : valeurs en base par-dessus les défauts. Une valeur stockée qui
 * ne respecte plus le schéma (bornes resserrées depuis) retombe sur le défaut au lieu
 * de casser la configuration entière.
 */
export async function getSettings(now: Date = new Date()): Promise<PlatformSettings> {
  const settings = { ...DEFAULT_SETTINGS };
  let scheduled: ScheduledPenalty | null = null;
  for (const { key, value } of await prisma.platformSetting.findMany()) {
    if (key === SCHEDULED_PENALTY_KEY) {
      const parsed = scheduledPenaltySchema.safeParse(value);
      if (parsed.success) scheduled = parsed.data;
      continue;
    }
    const parsed = settingsSchema.shape[key as keyof PlatformSettings]?.safeParse(value);
    if (parsed?.success) Object.assign(settings, { [key]: parsed.data });
  }
  // Lot AL : un barème de pénalité programmé s'applique dès sa date, avant même que la tâche
  // des rappels ne le range (`promoteDueHostTerms`).
  if (scheduled && new Date(scheduled.effective_from) <= now) {
    for (const k of PENALTY_KEYS) settings[k] = scheduled[k];
  }
  return settings;
}

/**
 * Lot AL (P2B art. 3) : hausse du barème de pénalité de l'hôte annoncée et programmée
 * (clé `host_cancel_penalty_scheduled`, hors des réglages modifiables directement).
 */
export const SCHEDULED_PENALTY_KEY = 'host_cancel_penalty_scheduled';
export const PENALTY_KEYS = ['host_cancel_penalty_rate', 'host_cancel_penalty_min', 'host_cancel_penalty_max'] as const;
export const scheduledPenaltySchema = z.object({
  host_cancel_penalty_rate: settingsSchema.shape.host_cancel_penalty_rate,
  host_cancel_penalty_min: settingsSchema.shape.host_cancel_penalty_min,
  host_cancel_penalty_max: settingsSchema.shape.host_cancel_penalty_max,
  effective_from: z.string().datetime(),
});
export type ScheduledPenalty = z.infer<typeof scheduledPenaltySchema>;

/** La hausse programmée (échue ou non : échue, `getSettings` l'applique déjà), ou null. */
export async function getScheduledPenalty(): Promise<ScheduledPenalty | null> {
  const row = await prisma.platformSetting.findUnique({ where: { key: SCHEDULED_PENALTY_KEY } });
  const parsed = row ? scheduledPenaltySchema.safeParse(row.value) : null;
  return parsed?.success ? parsed.data : null;
}

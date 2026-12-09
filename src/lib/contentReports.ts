import type { ReportCategory, ReportStatus } from '@/lib/apiTypes';

/** Lot AL (DSA art. 16) : motifs de signalement, mêmes valeurs que `REPORT_CATEGORIES` (serveur). */
export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  illegal: 'Contenu illicite',
  fraud: 'Arnaque ou fraude',
  misleading: 'Annonce trompeuse',
  offensive: 'Propos injurieux ou haineux',
  personal_data: 'Données personnelles exposées',
  other: 'Autre',
};

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: 'En cours d’examen',
  actioned: 'Mesure prise',
  dismissed: 'Sans suite',
};

export const REPORT_DESCRIPTION_MIN = 10;
export const REPORT_DESCRIPTION_MAX = 2000;

import type { HostBusinessType, HostLeadStatus } from '@/lib/apiTypes';

/**
 * Funnel d'acquisition des hôtes. Les clés suivent `server/src/routes/hostLeads.ts`
 * (`HOST_BUSINESS_TYPES`, `HOST_LEAD_STATUSES`) et la contrainte `CHECK` de `host_leads` :
 * modifier les deux côtés.
 */
export const HOST_BUSINESS_TYPE_LABELS: Record<HostBusinessType, string> = {
  hotel: 'Hôtel',
  shop: 'Commerce',
  cafe: 'Café, restaurant',
  bike_shop: 'Vélociste',
  parking: 'Parking',
  building: 'Immeuble, bureaux',
  other: 'Autre',
};

/** Étapes du pipeline « Hôtes » ; la suite (fiche soumise, approuvée) se lit dans l'espace admin. */
export const HOST_LEAD_STATUS_LABELS: Record<HostLeadStatus, string> = {
  new: 'Nouveau',
  contacted: 'Contacté',
  meeting: 'Rendez-vous',
  signed_up: 'Compte hôte créé',
  lost: 'Perdu',
};

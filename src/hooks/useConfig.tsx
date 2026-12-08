import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Réglages plateforme publics (flags, tarifs proposés), partagés via react-query.
 * `undefined` pendant le chargement ou après un échec : les appelants traitent alors
 * un flag comme actif (`config?.passes_enabled !== false`) — le serveur reste juge.
 */
export function useConfig() {
  return useConfigQuery().data;
}

/**
 * Lot U : la requête elle-même, pour un écran qui ne peut rien afficher sans les tarifs
 * (estimation Employeurs) — il distingue le chargement d'un échec et propose « Réessayer ».
 */
export function useConfigQuery() {
  return useQuery({ queryKey: ['config'], queryFn: () => api.getConfig(), staleTime: 5 * 60_000 });
}

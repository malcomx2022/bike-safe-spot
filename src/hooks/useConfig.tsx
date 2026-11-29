import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Réglages plateforme publics (flags, tarifs proposés), partagés via react-query.
 * `undefined` pendant le chargement ou après un échec : les appelants traitent alors
 * un flag comme actif (`config?.passes_enabled !== false`) — le serveur reste juge.
 */
export function useConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api.getConfig(), staleTime: 5 * 60_000 }).data;
}

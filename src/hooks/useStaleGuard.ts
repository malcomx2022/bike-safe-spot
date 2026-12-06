import { useCallback, useRef } from 'react';

/**
 * Lot H — garde contre les réponses périmées. Une liste filtrée ou paginée relance
 * son chargement à chaque changement (onglet, page, recherche, organisation) : une
 * réponse lente de la vue quittée ne doit pas écraser celle de la vue affichée.
 *
 * Chaque appel de `begin()` ouvre une nouvelle requête et renvoie `stale()`, vrai dès
 * qu'une requête plus récente a été ouverte. Même principe que `loadSeq` dans
 * `OwnerAgenda.tsx`.
 */
export function useStaleGuard() {
  const seq = useRef(0);
  return useCallback(() => {
    const mine = ++seq.current;
    return () => mine !== seq.current;
  }, []);
}

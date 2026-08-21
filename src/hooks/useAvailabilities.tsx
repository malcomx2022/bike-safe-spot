import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface AvailabilityWindow {
  start: string; // ISO
  end: string; // ISO
}

/**
 * Live availability for a set of concierges over a booking window.
 *
 * Fetches the free-spot count for each id and keeps it fresh via a SINGLE
 * Server-Sent Events stream that reports which concierge changed (one connection
 * for the whole list — opening one stream per concierge would exhaust the browser's
 * per-host connection limit and stall further requests). Returns `null` counts
 * (feature off) when no window is provided.
 *
 * Une requête en échec vaut `null` dans la table, pas `0` : le hook écrivait
 * auparavant zéro, ce que l'interface lisait « complet sur ce créneau ». Une
 * conciergerie aux dix places libres passait pour pleine et disparaissait des
 * résultats sous le filtre « uniquement les disponibles ». Un décompte inconnu
 * n'est pas un décompte nul, et c'est le serveur qui tranche à la réservation.
 */
export function useAvailabilities(ids: string[], window: AvailabilityWindow | null) {
  // `null` pour une conciergerie dont le décompte n'a pas pu être obtenu.
  const [counts, setCounts] = useState<Record<string, number | null> | null>(null);
  const [loading, setLoading] = useState(false);
  // Stable key so an identical id set doesn't reopen the stream on every render.
  const idsKey = [...ids].sort().join(',');

  useEffect(() => {
    if (!window || ids.length === 0) {
      setCounts(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const watched = new Set(ids);
    setLoading(true);

    const fetchOne = async (id: string) => {
      try {
        const a = await api.getAvailability(id, window.start, window.end);
        if (!cancelled) setCounts((prev) => ({ ...(prev ?? {}), [id]: a.available }));
      } catch {
        if (!cancelled) setCounts((prev) => ({ ...(prev ?? {}), [id]: null }));
      }
    };

    Promise.all(ids.map(fetchOne)).finally(() => {
      if (!cancelled) setLoading(false);
    });

    // One stream for the whole list; refetch only the concierge that changed.
    const es = new EventSource(api.availabilityStreamAllUrl());
    es.addEventListener('changed', (ev) => {
      try {
        const { concierge_id } = JSON.parse((ev as MessageEvent).data);
        if (concierge_id && watched.has(concierge_id)) fetchOne(concierge_id);
      } catch {
        /* ignore malformed event */
      }
    });

    return () => {
      cancelled = true;
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, window?.start, window?.end]);

  return { counts, loading };
}

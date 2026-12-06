import { useEffect, useRef, useState } from 'react';
import { api, AVAILABILITY_BATCH_MAX } from '@/lib/api';

export interface AvailabilityWindow {
  start: string; // ISO
  end: string; // ISO
}

/**
 * Live availability for a set of concierges over a booking window.
 *
 * Chargement groupé : `GET /concierges/availability?ids=…` (par paquets de
 * AVAILABILITY_BATCH_MAX) au lieu d'une requête par site — cinquante sites sur la carte
 * faisaient cinquante requêtes à chaque changement de créneau.
 *
 * Kept fresh via a SINGLE Server-Sent Events stream that reports which concierge changed
 * (one connection for the whole list — opening one stream per concierge would exhaust the
 * browser's per-host connection limit and stall further requests) ; seul le site changé
 * est relu. Après une coupure, `EventSource` se reconnecte seul mais les événements émis
 * entre-temps sont perdus : à la réouverture, tout est rechargé.
 *
 * Returns `null` counts (feature off) when no window is provided.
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
  // Lot H : créneau des décomptes affichés. Un nouveau créneau efface les anciens chiffres
  // (sinon la carte et le filtre « disponibles » montrent les places du créneau précédent
  // jusqu'à la réponse) ; un simple ajout de sites les garde.
  const windowKey = window ? `${window.start}|${window.end}` : '';
  const shownWindow = useRef(windowKey);

  useEffect(() => {
    if (!window || ids.length === 0) {
      setCounts(null);
      setLoading(false);
      return;
    }

    if (shownWindow.current !== windowKey) {
      shownWindow.current = windowKey;
      setCounts(null);
    }

    let cancelled = false;
    const all = [...new Set(ids)];
    const watched = new Set(all);
    setLoading(true);

    const fetchChunk = async (chunk: string[]) => {
      let found: Record<string, { available: number }> = {};
      try {
        found = await api.getAvailabilities(chunk, window.start, window.end);
      } catch {
        /* décompte inconnu pour tout le paquet */
      }
      if (cancelled) return;
      setCounts((prev) => {
        const next = { ...(prev ?? {}) };
        for (const id of chunk) next[id] = found[id] ? found[id].available : null;
        return next;
      });
    };

    const fetchAll = () => {
      const chunks: string[][] = [];
      for (let i = 0; i < all.length; i += AVAILABILITY_BATCH_MAX) chunks.push(all.slice(i, i + AVAILABILITY_BATCH_MAX));
      return Promise.all(chunks.map(fetchChunk));
    };

    const fetchOne = async (id: string) => {
      try {
        const a = await api.getAvailability(id, window.start, window.end);
        if (!cancelled) setCounts((prev) => ({ ...(prev ?? {}), [id]: a.available }));
      } catch {
        if (!cancelled) setCounts((prev) => ({ ...(prev ?? {}), [id]: null }));
      }
    };

    fetchAll().finally(() => {
      if (!cancelled) setLoading(false);
    });

    // One stream for the whole list; refetch only the concierge that changed.
    const es = new EventSource(api.availabilityStreamAllUrl());
    let interrupted = false;
    es.addEventListener('changed', (ev) => {
      try {
        const { concierge_id } = JSON.parse((ev as MessageEvent).data);
        if (concierge_id && watched.has(concierge_id)) fetchOne(concierge_id);
      } catch {
        /* ignore malformed event */
      }
    });
    es.onerror = () => {
      interrupted = true;
    };
    es.onopen = () => {
      if (!interrupted) return;
      interrupted = false;
      void fetchAll();
    };

    return () => {
      cancelled = true;
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, window?.start, window?.end]);

  return { counts, loading };
}

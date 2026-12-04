import { useEffect, useRef } from 'react';
import { api, ApiError } from '@/lib/api';

export interface ApprovalEvent {
  concierge_id: string;
  owner_id: string;
  approval_status: 'pending' | 'approved' | 'rejected';
}

/** Délai avant la première reconnexion ; il double à chaque échec, jusqu'au plafond. */
export const APPROVAL_STREAM_RETRY_MIN_MS = 1_000;
export const APPROVAL_STREAM_RETRY_MAX_MS = 30_000;

/**
 * Subscribes to the concierge-approval SSE stream and invokes `onChange` for each event
 * (admins receive every change; owners only their own concierges — filtered server-side).
 * Pass `enabled=false` (e.g. while auth is loading) to hold off connecting.
 *
 * Reconnexion : le flux s'ouvre avec un ticket à usage unique. La reconnexion automatique
 * d'`EventSource` réutiliserait ce ticket déjà consommé (refusé : 401) et le flux resterait
 * mort jusqu'au rechargement de la page. En cas d'erreur, on ferme donc le flux et on en
 * rouvre un avec un **nouveau** ticket, après un délai croissant. Les événements émis
 * pendant la coupure sont perdus : une fois rétabli, `onChange(null)` demande à la page de
 * recharger ses données. Un refus d'authentification (401/403) arrête les tentatives.
 */
export function useApprovalStream(onChange: (event: ApprovalEvent | null) => void, enabled = true) {
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let delay = APPROVAL_STREAM_RETRY_MIN_MS;
    let interrupted = false;

    const scheduleRetry = () => {
      if (cancelled || retryTimer) return;
      interrupted = true;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
      delay = Math.min(delay * 2, APPROVAL_STREAM_RETRY_MAX_MS);
    };

    const connect = () => {
      api
        .approvalsStreamTicket()
        .then(({ ticket }) => {
          if (cancelled) return;
          const source = new EventSource(api.approvalsStreamUrl(ticket));
          es = source;
          source.addEventListener('ready', () => {
            delay = APPROVAL_STREAM_RETRY_MIN_MS;
            if (interrupted) {
              interrupted = false;
              cb.current(null);
            }
          });
          source.addEventListener('changed', (ev) => {
            try {
              cb.current(JSON.parse((ev as MessageEvent).data) as ApprovalEvent);
            } catch {
              /* ignore malformed event */
            }
          });
          source.onerror = () => {
            source.close();
            if (es === source) es = null;
            scheduleRetry();
          };
        })
        .catch((err) => {
          // Session refusée : inutile d'insister. Réseau ou serveur indisponible : on réessaie.
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return;
          scheduleRetry();
        });
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [enabled]);
}

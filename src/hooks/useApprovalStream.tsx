import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';

export interface ApprovalEvent {
  concierge_id: string;
  owner_id: string;
  approval_status: 'pending' | 'approved' | 'rejected';
}

/**
 * Subscribes to the concierge-approval SSE stream and invokes `onChange` for each event
 * (admins receive every change; owners only their own concierges — filtered server-side).
 * Opens a single EventSource, kept in sync with the latest callback without reconnecting.
 * Pass `enabled=false` (e.g. while auth is loading) to hold off connecting.
 */
export function useApprovalStream(onChange: (event: ApprovalEvent) => void, enabled = true) {
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let cancelled = false;

    // Fetch a single-use ticket (authenticated request), then open the stream with it.
    api
      .approvalsStreamTicket()
      .then(({ ticket }) => {
        if (cancelled) return;
        es = new EventSource(api.approvalsStreamUrl(ticket));
        es.addEventListener('changed', (ev) => {
          try {
            cb.current(JSON.parse((ev as MessageEvent).data) as ApprovalEvent);
          } catch {
            /* ignore malformed event */
          }
        });
      })
      .catch(() => {
        /* not authenticated / transient — the stream simply stays closed */
      });

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [enabled]);
}

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Lot AF (F8) : le gestionnaire de clic du service worker (`public/push-listener.js`) ne redirige
// jamais un onglet ouvert (paiement ou saisie en cours) : il met au premier plan l'onglet déjà sur
// la page visée, sinon il ouvre une nouvelle fenêtre.

type Handler = (event: unknown) => void;
function loadListener(clients: { url: string; focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> }[]) {
  const handlers: Record<string, Handler> = {};
  const openWindow = vi.fn(async () => null);
  const self = {
    location: { origin: 'https://app.example.com' },
    addEventListener: (type: string, h: Handler) => (handlers[type] = h),
    registration: { showNotification: vi.fn() },
    clients: { matchAll: async () => clients, openWindow },
  };
  new Function('self', readFileSync(join(process.cwd(), 'public/push-listener.js'), 'utf8'))(self);
  return { click: handlers.notificationclick, openWindow };
}

async function click(listener: ReturnType<typeof loadListener>, url: string) {
  let done: Promise<unknown> = Promise.resolve();
  listener.click({ notification: { close: vi.fn(), data: { url } }, waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
}

const tab = (url: string) => ({ url, focus: vi.fn(async () => null), navigate: vi.fn(async () => null) });

describe('push-listener notificationclick', () => {
  it('ouvre une nouvelle fenêtre sans toucher à l’onglet en cours de paiement', async () => {
    const paying = tab('https://app.example.com/payments');
    const listener = loadListener([paying]);
    await click(listener, '/reservations');
    expect(paying.navigate).not.toHaveBeenCalled();
    expect(paying.focus).not.toHaveBeenCalled();
    expect(listener.openWindow).toHaveBeenCalledWith('/reservations');
  });

  it('met au premier plan l’onglet déjà sur la page visée', async () => {
    const other = tab('https://app.example.com/payments');
    const same = tab('https://app.example.com/reservations');
    const listener = loadListener([other, same]);
    await click(listener, '/reservations');
    expect(same.focus).toHaveBeenCalled();
    expect(other.navigate).not.toHaveBeenCalled();
    expect(listener.openWindow).not.toHaveBeenCalled();
  });
});

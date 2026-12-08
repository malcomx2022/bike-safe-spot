import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, tokenStore, ApiError } from './api';

/**
 * Lot U : toute requête authentifiée renouvelle le jeton d'accès sur 401 — l'envoi de photos,
 * les exports CSV et les reçus PDF le contournaient et échouaient en « Session invalide ».
 */
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
/** Le serveur n'accepte que le jeton `neuf` ; `/auth/refresh` le délivre. */
function server(handler: (url: string, init: RequestInit) => Response) {
  fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'neuf' });
    const authz = (init.headers as Record<string, string> | undefined)?.Authorization;
    if (authz !== 'Bearer neuf') return json(401, { error: 'Session invalide ou expirée' });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
}

beforeEach(() => {
  tokenStore.set('expire');
});
afterEach(() => {
  vi.unstubAllGlobals();
  tokenStore.clear();
});

const refreshCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/refresh')).length;

describe('renouvellement du jeton (lot U)', () => {
  it('envoi de photos', async () => {
    server(() => json(201, { urls: ['/uploads/a.jpg'] }));
    const urls = await api.uploadImages([new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    expect(urls).toEqual(['/uploads/a.jpg']);
    expect(refreshCalls()).toBe(1);
    expect(tokenStore.access).toBe('neuf');
  });

  it('export CSV', async () => {
    server(() => new Response('a;b\n1;2', { status: 200 }));
    const blob = await api.exportCommissionsCsv('admin');
    expect(await blob.text()).toBe('a;b\n1;2');
    expect(refreshCalls()).toBe(1);
  });

  it('reçu PDF', async () => {
    server(() => new Response('%PDF', { status: 200 }));
    const blob = await api.downloadReceipt('r1');
    expect(await blob.text()).toBe('%PDF');
    expect(refreshCalls()).toBe(1);
  });

  it('une page d’erreur du proxy (413) donne un message lisible, pas une erreur de lecture JSON', async () => {
    server(() => new Response('<html>413 Request Entity Too Large</html>', { status: 413 }));
    const err = await api.uploadImages([new File(['x'], 'a.jpg')]).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(413);
    expect(err.message).toMatch(/trop volumineux/);
  });

  it('un refus autre que 401 (mot de passe faux à la suppression : 400) n’est jamais rejoué', async () => {
    tokenStore.set('neuf');
    server(() => json(400, { error: 'Mot de passe incorrect' }));
    await expect(api.deleteMyAccount('faux')).rejects.toMatchObject({ status: 400 });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/profiles/me'))).toHaveLength(1);
    expect(refreshCalls()).toBe(0);
  });
});

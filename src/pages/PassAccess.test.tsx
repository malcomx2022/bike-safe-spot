import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { randomBytes } from 'node:crypto';
import type { PassDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { fromB64url, parseQrInput, readCards, saveCards, totpCode } from '@/lib/access';
import PassAccess from './PassAccess';

const listMyPasses = vi.fn();
const getPassCredential = vi.fn();
const authState = vi.hoisted(() => ({ userId: 'u1' as string | null }));

const toDataURL = vi.hoisted(() => vi.fn(async (_text: string, _opts?: unknown) => 'data:image/png;base64,AAA'));
vi.mock('qrcode', () => ({ default: { toDataURL } }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.userId ? { id: authState.userId, email: 'c@example.com', role: 'cyclist' } : null,
    userRole: 'cyclist',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyPasses: (...a: unknown[]) => listMyPasses(...a),
      getPassCredential: (...a: unknown[]) => getPassCredential(...a),
    },
  };
});

const day = 86_400_000;
const secret = randomBytes(20).toString('base64url');
const pass: PassDTO = {
  id: 'p1',
  status: 'active',
  auto_renew: true,
  starts_at: new Date(Date.now() - day).toISOString(),
  ends_at: new Date(Date.now() + 29 * day).toISOString(),
  created_at: new Date(Date.now() - day).toISOString(),
  plan: { code: 'monthly', name: 'Pass mensuel', duration_days: 30 },
  concierge_services: { id: 's1', name: 'Abri Part-Dieu', address: '1 rue Test', city: 'Lyon' },
};
const credential = {
  pass_id: 'p1',
  site_id: 's1',
  token: 'BC1.charge.signature',
  pin_secret: secret,
  expires_at: pass.ends_at!,
  step_seconds: 30,
  digits: 6,
};

/** Code du moment, ou du pas suivant si la frontière des 30 s tombe pendant le test. */
const expectedCodes = async () => {
  const s = fromB64url(secret);
  return [await totpCode(s), await totpCode(s, Date.now() + 30_000)];
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <PassAccess />
    </MemoryRouter>,
  );

describe('PassAccess', () => {
  beforeEach(() => {
    localStorage.clear();
    authState.userId = 'u1';
    listMyPasses.mockReset().mockResolvedValue([pass]);
    getPassCredential.mockReset().mockResolvedValue(credential);
  });

  it('affiche le PIN tournant du pass et garde ses identifiants pour le hors ligne', async () => {
    renderPage();
    expect(await screen.findByText('Abri Part-Dieu')).toBeInTheDocument();
    const pin = await screen.findByText(/^\d{6}$/);
    expect(await expectedCodes()).toContain(pin.textContent);
    expect(screen.getByRole('img', { name: /QR code d’accès à Abri Part-Dieu/ })).toBeInTheDocument();
    expect(readCards()).toMatchObject({ user_id: 'u1', cards: [{ pass_id: 'p1', token: credential.token }] });
  });

  it('encode dans le QR un lien vers /controle, lisible par l’appareil photo d’un iPhone', async () => {
    renderPage();
    const pin = await screen.findByText(/^\d{6}$/);
    const text = toDataURL.mock.calls.at(-1)![0];
    expect(text.startsWith(`${window.location.origin}/controle#qr=`)).toBe(true);
    // Le contrôle en extrait exactement le jeton signé suivi du code affiché en PIN.
    expect(parseQrInput(text)).toBe(`${credential.token}.${pin.textContent}`);
  });

  it('présente le pass sans réseau, depuis les identifiants enregistrés', async () => {
    saveCards('u1', [{ ...credential, site_name: 'Abri Part-Dieu' }]);
    listMyPasses.mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage();
    expect(await screen.findByText(/Serveur injoignable/)).toBeInTheDocument();
    // Lot K : un code refusé après un départ du personnel se règle en rouvrant la page en ligne.
    expect(screen.getByText(/rouvrez cette page avec du réseau/)).toBeInTheDocument();
    expect(await screen.findByText(/^\d{6}$/)).toBeInTheDocument();
  });

  it('retire de l’appareil un pass dont l’accès est coupé', async () => {
    saveCards('u1', [{ ...credential, site_name: 'Abri Part-Dieu' }]);
    getPassCredential.mockRejectedValue(new ApiError(409, 'Ce pass ne donne pas accès en ce moment'));
    renderPage();
    expect(await screen.findByText('Aucun pass ne vous donne accès en ce moment.')).toBeInTheDocument();
    expect(readCards()?.cards).toEqual([]);
  });

  it('lot Z — garde la carte enregistrée quand le serveur est en panne (500, 429)', async () => {
    for (const status of [500, 429]) {
      localStorage.clear();
      saveCards('u1', [{ ...credential, site_name: 'Abri Part-Dieu' }]);
      getPassCredential.mockRejectedValue(new ApiError(status, 'Service indisponible'));
      const { unmount } = renderPage();
      expect(await screen.findByText('Abri Part-Dieu')).toBeInTheDocument();
      expect(readCards()?.cards).toMatchObject([{ pass_id: 'p1', token: credential.token }]);
      unmount();
    }
  });

  it('lot Z — retire la carte d’un pass introuvable (404)', async () => {
    saveCards('u1', [{ ...credential, site_name: 'Abri Part-Dieu' }]);
    getPassCredential.mockRejectedValue(new ApiError(404, 'Pass introuvable'));
    renderPage();
    expect(await screen.findByText('Aucun pass ne vous donne accès en ce moment.')).toBeInTheDocument();
    expect(readCards()?.cards).toEqual([]);
  });

  it('ne montre pas les accès enregistrés par un autre compte', async () => {
    saveCards('u2', [{ ...credential, site_name: 'Abri Part-Dieu' }]);
    listMyPasses.mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage();
    expect(await screen.findByText(/Ouvrez cette page une fois avec du réseau/)).toBeInTheDocument();
    expect(screen.queryByText('Abri Part-Dieu')).not.toBeInTheDocument();
  });
});

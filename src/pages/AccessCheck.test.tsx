import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { ApiError } from '@/lib/api';
import type { OfflineBundleDTO } from '@/lib/apiTypes';
import { readQueue, readRejects, saveQueue, totpCode } from '@/lib/access';
import AccessCheck from './AccessCheck';

const api = vi.hoisted(() => ({
  listMyConcierges: vi.fn(),
  listMyOrganizations: vi.fn(),
  listOperatorSites: vi.fn(),
  getOfflineBundle: vi.fn(),
  verifyAccess: vi.fn(),
  revokePassAccess: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'o1', email: 'o@example.com', role: 'owner' }, userRole: 'owner', loading: false, signOut: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api };
});

// Paquet et QR construits comme le serveur (`server/src/access.ts`).
const SITE = '11111111-1111-4111-8111-111111111111';
const PASS = '22222222-2222-4222-8222-222222222222';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const siteKey = randomBytes(32);
const b64 = (b: Buffer) => b.toString('base64url');
const day = 86_400_000;
const bundle: OfflineBundleDTO = {
  site_id: SITE,
  kid: 'k1',
  public_key: publicKey.export({ format: 'jwk' }).x!,
  site_pin_key: b64(siteKey),
  step_seconds: 30,
  digits: 6,
  passes: [{ id: PASS, starts_at: new Date(Date.now() - day).toISOString(), ends_at: new Date(Date.now() + day).toISOString() }],
  revoked: [],
  generated_at: new Date().toISOString(),
  refresh_before: new Date(Date.now() + day).toISOString(),
};
async function qrNow() {
  const body = `BC1.${b64(Buffer.from(JSON.stringify({ pass: PASS, site: SITE, exp: Math.floor((Date.now() + day) / 1000), kid: 'k1' })))}`;
  const secret = new Uint8Array(createHmac('sha256', siteKey).update(PASS).digest().subarray(0, 20));
  return `${body}.${b64(sign(null, Buffer.from(body), privateKey))}.${await totpCode(secret)}`;
}

const offline = () => new TypeError('Failed to fetch');
const renderPage = () =>
  render(
    <MemoryRouter>
      <AccessCheck />
    </MemoryRouter>,
  );
async function scan(qr: string) {
  const input = await screen.findByLabelText('QR code scanné');
  await userEvent.clear(input);
  await userEvent.click(input);
  await userEvent.paste(qr); // une douchette QR « tape » le texte d'un coup
  await userEvent.click(screen.getByRole('button', { name: /Vérifier le QR code/ }));
}

describe('AccessCheck', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.values(api).forEach((f) => f.mockReset());
    api.listMyConcierges.mockResolvedValue([{ id: SITE, name: 'Abri Test' }]);
    api.listMyOrganizations.mockResolvedValue([]);
    api.getOfflineBundle.mockResolvedValue(bundle);
  });

  it('laisse le serveur décider quand le réseau est là', async () => {
    api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: bundle.passes[0].ends_at });
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    await scan('BC1.a.b.123456');
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr: 'BC1.a.b.123456' });

    api.verifyAccess.mockRejectedValueOnce(new ApiError(409, 'Ce code a déjà servi (rejeu)'));
    await scan('BC1.a.b.123456');
    expect(await screen.findByText('Entrée refusée')).toBeInTheDocument();
    expect(screen.getByText('Ce code a déjà servi (rejeu)')).toBeInTheDocument();
  });

  it('vérifie aussitôt un QR code lu à la caméra', async () => {
    const stop = vi.fn();
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = async () => [{ rawValue: 'BC1.cam.era.654321' }];
      },
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
      configurable: true,
    });
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const ready = vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    try {
      api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: bundle.passes[0].ends_at });
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Scanner avec la caméra' }));
      expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
      expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr: 'BC1.cam.era.654321' });
      expect(stop).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      play.mockRestore();
      ready.mockRestore();
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    }
  });

  it('décide seul sans réseau, met l’entrée en file et refuse le même code une seconde fois', async () => {
    api.verifyAccess.mockRejectedValue(offline());
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    const qr = await qrNow();
    await scan(qr);
    expect(await screen.findByText(/Accès accordé hors ligne/)).toBeInTheDocument();
    expect(readQueue()).toMatchObject([{ site_id: SITE, qr, pass_id: PASS }]);

    await scan(qr);
    expect(await screen.findByText('Ce code a déjà servi (rejeu)')).toBeInTheDocument();
    expect(readQueue()).toHaveLength(1);
  });

  it('resynchronise la file et liste les entrées refusées après coup', async () => {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    saveQueue([
      { site_id: SITE, qr: 'BC1.a.b.111111', occurred_at: at, pass_id: PASS, counter: 1 },
      { site_id: SITE, pin: '222222', occurred_at: at, pass_id: 'p-revoque', counter: 2 },
    ]);
    api.verifyAccess.mockResolvedValueOnce({ granted: true }).mockRejectedValueOnce(new ApiError(409, 'Pass révoqué ou inactif'));
    renderPage();
    expect(await screen.findByText(/Pass révoqué ou inactif/)).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr: 'BC1.a.b.111111', pin: undefined, occurred_at: at });
    expect(readQueue()).toEqual([]);
    expect(readRejects()).toMatchObject([{ pass_id: 'p-revoque', method: 'pin', reason: 'Pass révoqué ou inactif' }]);
  });

  it('garde la file intacte si le réseau retombe pendant la synchronisation', async () => {
    saveQueue([{ site_id: SITE, pin: '222222', occurred_at: new Date().toISOString(), pass_id: PASS, counter: 2 }]);
    api.verifyAccess.mockRejectedValue(offline());
    renderPage();
    await waitFor(() => expect(api.verifyAccess).toHaveBeenCalled());
    expect(await screen.findByText(/1 entrée hors ligne à faire confirmer/)).toBeInTheDocument();
    expect(readQueue()).toHaveLength(1);
    expect(readRejects()).toEqual([]);
  });
});

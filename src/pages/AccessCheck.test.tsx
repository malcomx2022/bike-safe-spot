import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { ApiError } from '@/lib/api';
import type { OfflineBundleDTO } from '@/lib/apiTypes';
import { buildQrUrl, readBundle, readQueue, readRejects, saveBundle, saveQueue, totpCode } from '@/lib/access';
import AccessCheck from './AccessCheck';

const api = vi.hoisted(() => ({
  listMyConcierges: vi.fn(),
  listMyOrganizations: vi.fn(),
  listOperatorSites: vi.fn(),
  getOfflineBundle: vi.fn(),
  verifyAccess: vi.fn(),
  revokePassAccess: vi.fn(),
}));
const authState = vi.hoisted(() => ({ signedIn: true }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.signedIn ? { id: 'o1', email: 'o@example.com', role: 'owner' } : null,
    userRole: authState.signedIn ? 'owner' : null,
    loading: false,
    signOut: vi.fn(),
  }),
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
/** Adresse courante, et `state` transmis à /auth, pour vérifier ce que la page fait de l'URL. */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}${loc.hash}|${(loc.state as { from?: string } | null)?.from ?? ''}`}</output>;
}
/** Un autre lien scanné alors que la page est déjà ouverte : seul le fragment change. */
let openLink: (path: string) => void = () => {};
function LinkOpener() {
  const navigate = useNavigate();
  openLink = (path) => navigate(path);
  return null;
}
const renderPage = (path = '/controle') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/controle" element={<AccessCheck />} />
        <Route path="/auth" element={<p>Page de connexion</p>} />
      </Routes>
      <Where />
      <LinkOpener />
    </MemoryRouter>,
  );
/** Lien du QR tel que l'affiche « Mon accès » (`PassAccess`), relatif à l'origine de test. */
const linkPath = (qr: string) => buildQrUrl(qr).slice(window.location.origin.length);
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
    authState.signedIn = true;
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

  it('lot AF (F4) — la coupure d’accès est offerte à l’hôte, pas au personnel staff', async () => {
    api.verifyAccess.mockResolvedValue({ granted: true, pass_id: PASS, pass_ends_at: bundle.passes[0].ends_at });
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    await scan('BC1.a.b.123456');
    expect(await screen.findByRole('button', { name: 'Couper l’accès de ce pass' })).toBeInTheDocument();
    cleanup();

    // Site d'une organisation opérateur où ce compte n'est que `staff` : le serveur refuserait (403).
    const OTHER = '33333333-3333-4333-8333-333333333333';
    api.listMyConcierges.mockResolvedValue([]);
    api.listMyOrganizations.mockResolvedValue([{ id: 'org1', type: 'operator', status: 'active', role: 'staff' }]);
    api.listOperatorSites.mockResolvedValue({ sites: [{ id: OTHER, name: 'Site opérateur' }] });
    api.getOfflineBundle.mockResolvedValue({ ...bundle, site_id: OTHER });
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    await scan('BC1.a.b.123456');
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Couper l’accès de ce pass' })).not.toBeInTheDocument();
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

  it('lot Z — une erreur passagère du serveur (503, 429) n’est pas un refus : décision hors ligne', async () => {
    for (const status of [503, 429]) {
      api.verifyAccess.mockRejectedValueOnce(new ApiError(status, 'Service indisponible'));
      renderPage();
      expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
      await scan(await qrNow());
      expect(await screen.findByText(/Accès accordé hors ligne/)).toBeInTheDocument();
      expect(screen.queryByText('Entrée refusée')).not.toBeInTheDocument();
      cleanup();
      localStorage.clear();
    }
  });

  it('lot AD — un paquet refusé par le serveur (403) est retiré de l’appareil ; une panne le garde', async () => {
    saveBundle({ ...bundle, site_name: 'Abri Test' });
    api.getOfflineBundle.mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    renderPage();
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(readBundle(SITE)).not.toBeNull();
    cleanup();

    api.getOfflineBundle.mockRejectedValueOnce(new ApiError(403, "Vous n'êtes pas habilité sur ce site"));
    renderPage();
    expect(await screen.findByText("Vous n'êtes pas habilité sur ce site")).toBeInTheDocument();
    expect(readBundle(SITE)).toBeNull();
    api.verifyAccess.mockRejectedValue(offline());
    await scan(await qrNow());
    expect(await screen.findByText(/Aucun paquet hors ligne pour ce site/)).toBeInTheDocument();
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

  it('lot AF (F1) — une entrée ajoutée pendant la synchronisation reste en file', async () => {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const late = { site_id: SITE, pin: '333333', occurred_at: new Date().toISOString(), pass_id: PASS, counter: 3 };
    saveQueue([{ site_id: SITE, qr: 'BC1.a.b.111111', occurred_at: at, pass_id: PASS, counter: 1 }]);
    // Pendant l'appel au serveur, l'appareil accorde une autre entrée hors ligne.
    api.verifyAccess.mockImplementationOnce(async () => {
      saveQueue([...readQueue(), late]);
      return { granted: true };
    });
    renderPage();
    await waitFor(() => expect(api.verifyAccess).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(readQueue()).toEqual([late]));
  });

  it('lot AF (F1) — un 403 (compte non habilité sur ce site) garde l’entrée d’un collègue', async () => {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const other = { site_id: 'autre-site', pin: '444444', occurred_at: at, pass_id: 'p-collegue', counter: 4 };
    saveQueue([other, { site_id: SITE, qr: 'BC1.a.b.111111', occurred_at: at, pass_id: PASS, counter: 1 }]);
    api.verifyAccess
      .mockRejectedValueOnce(new ApiError(403, "Vous n'êtes pas habilité sur ce site"))
      .mockResolvedValueOnce({ granted: true });
    renderPage();
    expect(await screen.findByText(/ne peut être confirmée que par un compte habilité/)).toBeInTheDocument();
    expect(readQueue()).toEqual([other]);
    expect(readRejects()).toEqual([]);
  });

  it('vérifie aussitôt le QR ouvert par l’appareil photo, puis retire le jeton de l’adresse', async () => {
    api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: bundle.passes[0].ends_at });
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledTimes(1);
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr });
    // Un rechargement ne renverrait pas le code : le fragment est effacé.
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/controle|'));
  });

  it('vérifie aussi un lien ouvert dans l’onglet déjà affiché', async () => {
    api.verifyAccess
      .mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: null })
      .mockRejectedValueOnce(new ApiError(409, 'Ce code a déjà servi (rejeu)'));
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/controle|'));

    act(() => openLink(linkPath(qr)));
    expect(await screen.findByText('Ce code a déjà servi (rejeu)')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/controle|'));
  });

  it('se place sur le site du pass quand le compte en contrôle plusieurs', async () => {
    const OTHER = '33333333-3333-4333-8333-333333333333';
    api.listMyConcierges.mockResolvedValue([
      { id: OTHER, name: 'Autre abri' },
      { id: SITE, name: 'Abri Test' },
    ]);
    api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: null });
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr });
    // La navigation du routeur est une transition : l'adresse suit d'un rendu au plus.
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/controle?site=${SITE}|`));
    expect(screen.getByLabelText('Site')).toHaveValue(SITE);
  });

  it('vérifie hors ligne le QR ouvert par l’appareil photo', async () => {
    saveBundle({ ...bundle, site_name: 'Abri Test' }); // paquet gardé lors d'une visite en ligne
    api.verifyAccess.mockRejectedValue(offline());
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText(/Accès accordé hors ligne/)).toBeInTheDocument();
    expect(readQueue()).toMatchObject([{ site_id: SITE, qr, pass_id: PASS }]);
  });

  it('accepte un lien collé dans le champ, et refuse sans appel ce qui n’est pas un pass', async () => {
    api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: null });
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    await scan('https://ailleurs.example/controle?qr=BC1.a.b.123456');
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, qr: 'BC1.a.b.123456' });

    await scan('https://ailleurs.example/promo');
    expect(await screen.findByText('QR code invalide')).toBeInTheDocument();
    expect(screen.getByText('Entrée refusée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledTimes(1);
  });

  it('signale un lien illisible sans appeler le serveur', async () => {
    renderPage('/controle#qr=pas-un-jeton');
    expect(await screen.findByText('QR code invalide')).toBeInTheDocument();
    expect(api.verifyAccess).not.toHaveBeenCalled();
  });

  it('sans compte ni paquet, renvoie vers la connexion en gardant le lien scanné', async () => {
    authState.signedIn = false;
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText('Page de connexion')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/auth|${linkPath(qr)}`));
    expect(api.verifyAccess).not.toHaveBeenCalled();
  });

  it('sans compte mais avec le paquet du site, vérifie le lien sur l’appareil', async () => {
    authState.signedIn = false;
    saveBundle({ ...bundle, site_name: 'Abri Test' });
    api.verifyAccess.mockRejectedValue(offline());
    const qr = await qrNow();
    renderPage(linkPath(qr));
    expect(await screen.findByText(/Accès accordé hors ligne/)).toBeInTheDocument();
  });

  it('le code PIN reste vérifié en ligne et hors ligne', async () => {
    const pin = await totpCode(new Uint8Array(createHmac('sha256', siteKey).update(PASS).digest().subarray(0, 20)));
    api.verifyAccess.mockResolvedValueOnce({ granted: true, pass_id: PASS, pass_ends_at: null }).mockRejectedValue(offline());
    renderPage();
    expect(await screen.findByText(/Paquet hors ligne : 1 pass/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Code PIN/ }));
    await userEvent.type(screen.getByLabelText('Code PIN (6 chiffres)'), '123456');
    await userEvent.click(screen.getByRole('button', { name: /Vérifier le code PIN/ }));
    expect(await screen.findByText('Entrée autorisée')).toBeInTheDocument();
    expect(api.verifyAccess).toHaveBeenCalledWith({ site_id: SITE, pin: '123456' });

    await userEvent.type(screen.getByLabelText('Code PIN (6 chiffres)'), pin);
    await userEvent.click(screen.getByRole('button', { name: /Vérifier le code PIN/ }));
    expect(await screen.findByText(/Accès accordé hors ligne/)).toBeInTheDocument();
    expect(readQueue()).toMatchObject([{ site_id: SITE, pin, pass_id: PASS }]);
  });
});

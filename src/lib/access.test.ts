import { describe, it, expect } from 'vitest';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { buildQrUrl, checkOffline, parseQrInput, qrSiteId, totpCode } from './access';
import type { OfflineBundleDTO } from './apiTypes';

// Même construction que `server/src/access.ts` (signPassToken, passPinSecret, offlineBundle).
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const siteKey = randomBytes(32);
const SITE = '11111111-1111-4111-8111-111111111111';
const PASS = '22222222-2222-4222-8222-222222222222';
const b64 = (b: Buffer) => b.toString('base64url');
const now = Date.UTC(2026, 10, 30, 9, 0, 0);
const day = 86_400_000;

function token(claims: Record<string, unknown>) {
  const body = `BC1.${b64(Buffer.from(JSON.stringify({ pass: PASS, site: SITE, exp: (now + 30 * day) / 1000, kid: 'k1', ...claims })))}`;
  return `${body}.${b64(sign(null, Buffer.from(body), privateKey))}`;
}
const secretOf = (passId: string) => new Uint8Array(createHmac('sha256', siteKey).update(passId).digest().subarray(0, 20));
const code = (passId = PASS, at = now) => totpCode(secretOf(passId), at);

const bundle = (over: Partial<OfflineBundleDTO> = {}): OfflineBundleDTO => ({
  site_id: SITE,
  kid: 'k1',
  public_key: publicKey.export({ format: 'jwk' }).x!,
  site_pin_key: b64(siteKey),
  step_seconds: 30,
  digits: 6,
  passes: [{ id: PASS, starts_at: new Date(now - day).toISOString(), ends_at: new Date(now + 29 * day).toISOString() }],
  revoked: [],
  generated_at: new Date(now - 3_600_000).toISOString(),
  refresh_before: new Date(now + 20 * 3_600_000).toISOString(),
  ...over,
});

describe('TOTP (RFC 6238, SHA-1, 6 chiffres)', () => {
  it('reproduit les vecteurs de la RFC', async () => {
    const secret = new TextEncoder().encode('12345678901234567890');
    expect(await totpCode(secret, 59_000)).toBe('287082');
    expect(await totpCode(secret, 1_111_111_109_000)).toBe('081804');
    expect(await totpCode(secret, 1_234_567_890_000)).toBe('005924');
  });
});

describe('vérification hors ligne', () => {
  it('accepte le QR signé et le PIN, avec le pas TOTP comme clé anti-rejeu', async () => {
    const qr = await checkOffline(bundle(), { qr: `${token({})}.${await code()}` }, now);
    expect(qr).toEqual({ ok: true, passId: PASS, counter: Math.floor(now / 30_000), method: 'qr' });
    expect(await checkOffline(bundle(), { pin: await code() }, now)).toMatchObject({ ok: true, passId: PASS, method: 'pin' });
    // Pass souscrit après le téléchargement du paquet : le QR reste vérifiable sur signature.
    expect(await checkOffline(bundle({ passes: [] }), { qr: `${token({})}.${await code()}` }, now)).toMatchObject({ ok: true });
  });

  it('refuse un QR falsifié, d’une autre clé, d’un autre site ou expiré', async () => {
    const [v, , sig] = token({}).split('.');
    const forged = b64(Buffer.from(JSON.stringify({ pass: 'autre', site: SITE, exp: 9e9, kid: 'k1' })));
    const reason = async (qr: string) => {
      const r = await checkOffline(bundle(), { qr }, now);
      return 'reason' in r ? r.reason : 'accepté';
    };
    expect(await reason(`${v}.${forged}.${sig}.${await code()}`)).toBe('QR code invalide');
    expect(await reason('n-importe-quoi')).toBe('QR code invalide');
    expect(await reason(`${token({ kid: 'k0' })}.${await code()}`)).toBe('QR code invalide');
    expect(await reason(`${token({ site: 'autre-site' })}.${await code()}`)).toMatch(/pas valable sur ce site/);
    expect(await reason(`${token({ exp: (now - 1000) / 1000 })}.${await code()}`)).toBe('QR code expiré');
  });

  it('refuse un pass révoqué, un code périmé, un PIN inconnu et un paquet périmé', async () => {
    const qr = `${token({})}.${await code()}`;
    expect(await checkOffline(bundle({ revoked: [PASS], passes: [] }), { qr }, now)).toEqual({ ok: false, reason: 'Pass révoqué ou inactif' });
    const stale = `${token({})}.${await code(PASS, now - 600_000)}`;
    expect(await checkOffline(bundle(), { qr: stale }, now)).toMatchObject({ ok: false, reason: expect.stringMatching(/périmé/) });
    expect(await checkOffline(bundle(), { pin: await code('un-autre-pass') }, now)).toMatchObject({ ok: false, reason: 'Code PIN inconnu ou expiré' });
    expect(await checkOffline(bundle({ refresh_before: new Date(now).toISOString() }), { qr }, now)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/Paquet hors ligne périmé/),
    });
  });
});

describe('QR lisible par l’appareil photo (iPhone)', () => {
  const raw = `${token({})}.123456`;

  it('génère un lien vers /controle portant le jeton en fragment', () => {
    const url = buildQrUrl(raw, 'https://bikeconciergerie.example');
    expect(url).toBe(`https://bikeconciergerie.example/controle#qr=${encodeURIComponent(raw)}`);
    expect(buildQrUrl(raw)).toBe(`${window.location.origin}/controle#qr=${encodeURIComponent(raw)}`);
    // Aller-retour : ce que l'appareil de contrôle lit est exactement le jeton signé.
    expect(parseQrInput(url)).toBe(raw);
  });

  it('accepte le jeton brut, le lien en fragment et le lien en paramètre', () => {
    const enc = encodeURIComponent(raw);
    expect(parseQrInput(raw)).toBe(raw);
    expect(parseQrInput(`  ${raw}\n`)).toBe(raw);
    expect(parseQrInput(`https://bikeconciergerie.example/controle#qr=${enc}`)).toBe(raw);
    expect(parseQrInput(`https://bikeconciergerie.example/controle/?qr=${enc}`)).toBe(raw);
    expect(parseQrInput(`/controle#qr=${enc}`)).toBe(raw);
    expect(parseQrInput(`/controle?site=s1&qr=${raw}`)).toBe(raw);
  });

  it('refuse ce qui n’est pas un jeton de pass', () => {
    const enc = encodeURIComponent(raw);
    for (const bad of [
      '',
      '   ',
      '123456',
      'BC1.a.b',
      'BC1.a.b.12345',
      'BC2.a.b.123456',
      `${raw}<script>`,
      `https://bikeconciergerie.example/acces#qr=${enc}`,
      'https://bikeconciergerie.example/controle',
      'https://bikeconciergerie.example/controle#qr=pas-un-jeton',
      `javascript:alert(1)//controle#qr=${enc}`,
      'http://[::1',
    ]) {
      expect(parseQrInput(bad), bad).toBeNull();
    }
  });

  it('lit le site annoncé par le jeton, sans s’y fier pour décider', () => {
    expect(qrSiteId(raw)).toBe(SITE);
    expect(qrSiteId('BC1.%%%.x.123456')).toBeNull();
    expect(qrSiteId('n’importe quoi')).toBeNull();
  });

  it('le jeton extrait d’un lien se vérifie hors ligne comme le jeton brut', async () => {
    const qr = parseQrInput(buildQrUrl(`${token({})}.${await code()}`, 'https://x.example'))!;
    expect(await checkOffline(bundle(), { qr }, now)).toMatchObject({ ok: true, passId: PASS, method: 'qr' });
  });
});

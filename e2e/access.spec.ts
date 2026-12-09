import { test, expect, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { signup, createApprovedConcierge, ADMIN_CODE, TEST_PASSWORD } from './helpers';

// Lot C2 : le code calculé par le navigateur du cycliste (WebCrypto) doit être celui que le
// serveur attend, et le vérificateur doit savoir trancher seul (Ed25519) puis resynchroniser.

const API = process.env.E2E_API_URL || 'http://localhost:4000/api';
async function call(path: string, token: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

/** TOTP RFC 6238 (SHA-1, 30 s, 6 chiffres), comme `server/src/auth/totp.ts`. */
function totp(secretB64url: string, atMs: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const h = createHmac('sha1', Buffer.from(secretB64url, 'base64url')).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function login(page: Page, email: string) {
  await page.goto('/auth');
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
}

test('accès par pass : PIN du cycliste contrôlé en ligne, QR contrôlé hors ligne puis resynchronisé', async ({ browser }) => {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const site = await createApprovedConcierge(admin, owner, {
    name: `E2EA${Date.now()}`, address: '1 rue de l’Accès', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 8, monthly_rate: 25, capacity: 5,
  });
  const cyclist = await signup('cyclist');
  const { pass } = await call('/passes', cyclist.token, { plan_code: 'monthly', concierge_id: site.id, immediate_start: true });

  // Cycliste : « Mon accès » affiche le PIN du moment, calculé dans le navigateur.
  const cyclistPage = await (await browser.newContext()).newPage();
  await login(cyclistPage, cyclist.email);
  await cyclistPage.goto('/acces');
  const pinText = cyclistPage.getByTestId('access-pin');
  await expect(pinText).toHaveText(/^\d{6}$/);
  const pin = (await pinText.textContent())!;

  // Hôte : contrôle en ligne du PIN tapé — le serveur reconnaît le code du navigateur.
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await login(ownerPage, owner.email);
  await ownerPage.goto(`/controle?site=${site.id}`);
  await expect(ownerPage.getByText(/Paquet hors ligne : \d+ pass/)).toBeVisible();
  await ownerPage.getByRole('tab', { name: /Code PIN/ }).click();
  await ownerPage.getByLabel('Code PIN (6 chiffres)').fill(pin);
  await ownerPage.getByRole('button', { name: 'Vérifier le code PIN' }).click();
  await expect(ownerPage.getByText('Entrée autorisée')).toBeVisible();

  // Sans réseau : QR (jeton + code du pas suivant, encore inutilisé) vérifié par l'appareil seul.
  const cred = await call(`/access/passes/${pass.id}/credential`, cyclist.token);
  const qr = `${cred.token}.${totp(cred.pin_secret, Date.now() + 30_000)}`;
  await ownerContext.setOffline(true);
  await ownerPage.getByRole('tab', { name: /QR code/ }).click();
  await ownerPage.getByLabel('QR code scanné').fill(qr);
  await ownerPage.getByRole('button', { name: 'Vérifier le QR code' }).click();
  await expect(ownerPage.getByText(/Accès accordé hors ligne/)).toBeVisible();
  await expect(ownerPage.getByText('1 entrée hors ligne à faire confirmer par le serveur.')).toBeVisible();

  // Retour du réseau : l'entrée est revalidée par le serveur et sort de la file.
  await ownerContext.setOffline(false);
  await expect(ownerPage.getByText('Aucune entrée hors ligne en attente.')).toBeVisible();
  await expect(ownerPage.getByText(/refusées par le serveur/)).toHaveCount(0);
});

test('QR lu à l’appareil photo (iPhone) : le lien ouvre /controle, passe par la connexion puis vérifie seul', async ({ browser }) => {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const site = await createApprovedConcierge(admin, owner, {
    name: `E2EQ${Date.now()}`, address: '2 rue du Lien', city: 'Lyon', postal_code: '69002',
    hourly_rate: 2, daily_rate: 8, monthly_rate: 25, capacity: 5,
  });
  const cyclist = await signup('cyclist');
  const { pass } = await call('/passes', cyclist.token, { plan_code: 'monthly', concierge_id: site.id, immediate_start: true });

  // Ce que l'appareil photo ouvre : le lien encodé dans le QR de « Mon accès » (`buildQrUrl`).
  // Code du pas suivant : il reste valable le temps de la connexion.
  const cred = await call(`/access/passes/${pass.id}/credential`, cyclist.token);
  const qr = `${cred.token}.${totp(cred.pin_secret, Date.now() + 30_000)}`;

  // Téléphone du personnel, jamais connecté : le lien mène à la connexion, sans perdre le jeton.
  const staffPage = await (await browser.newContext()).newPage();
  await staffPage.goto(`/controle#qr=${encodeURIComponent(qr)}`);
  await staffPage.waitForURL((url) => url.pathname === '/auth');
  await staffPage.locator('#login-email').fill(owner.email);
  await staffPage.locator('#login-password').fill(TEST_PASSWORD);
  await staffPage.getByRole('button', { name: 'Se connecter' }).click();

  // Retour sur /controle : vérification immédiate, et le jeton quitte l'adresse.
  await staffPage.waitForURL((url) => url.pathname === '/controle');
  await expect(staffPage.getByText('Entrée autorisée')).toBeVisible();
  expect(new URL(staffPage.url()).hash).toBe('');

  // Le même lien rouvert ne fait pas entrer une seconde fois (anti-rejeu du serveur).
  await staffPage.goto(`/controle#qr=${encodeURIComponent(qr)}`);
  await expect(staffPage.getByText('Entrée refusée')).toBeVisible();
});

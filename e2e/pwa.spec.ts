import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, login, apiCall, ADMIN_CODE } from './helpers';

// PWA (build de prod servi par `vite preview`) : le manifeste rend l'application
// installable, et le service worker la relance sans réseau — c'est là que le cycliste
// doit encore pouvoir présenter son pass à l'entrée d'un site.

test('manifeste installable : nom, affichage autonome, icônes servies', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.ok()).toBe(true);
  const manifest = await res.json();

  expect(manifest).toMatchObject({
    name: 'BikeConciergerie',
    display: 'standalone',
    start_url: '/',
    scope: '/',
    lang: 'fr',
  });
  // La barre système de l'application installée suit la page.
  const themeColor = await page.locator('meta[name="theme-color"]').getAttribute('content');
  expect(manifest.theme_color.toLowerCase()).toBe(themeColor!.toLowerCase());

  const icons = manifest.icons as { src: string; sizes: string; purpose?: string }[];
  expect(icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(icons.some((i) => i.purpose === 'maskable')).toBe(true);

  const shortcutIcons = (manifest.shortcuts as { icons?: { src: string }[] }[]).flatMap((s) => s.icons ?? []);
  for (const icon of [...icons, ...shortcutIcons]) {
    const img = await request.get(new URL(icon.src, page.url()).toString());
    expect(img.ok(), icon.src).toBe(true);
    expect(img.headers()['content-type']).toContain('image/png');
  }
});

test('hors ligne : l’application redémarre, le pass reste présentable, la session survit', async ({ browser }) => {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const site = await createApprovedConcierge(admin, owner, {
    name: `E2EP${Date.now()}`, address: '1 rue du Hors-Ligne', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 8, monthly_rate: 25, capacity: 5,
  });
  const cyclist = await signup('cyclist');
  await apiCall('/passes', cyclist.token, { plan_code: 'monthly', concierge_id: site.id, immediate_start: true }); // actif d'emblée en mock

  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, cyclist.email);

  // En ligne : « Mon accès » enregistre les identifiants du pass sur l'appareil.
  await page.goto('/acces');
  await expect(page.getByTestId('access-pin')).toHaveText(/^\d{6}$/);

  // Le service worker s'installe (précache de l'application) et prend la main sur la page.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  // Sans réseau : la page est servie par le service worker, le PIN est recalculé sur place.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Mon accès' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Serveur injoignable : identifiants enregistrés');
  await expect(page.getByTestId('access-pin')).toHaveText(/^\d{6}$/);

  // Un autre écran s'ouvre aussi (repli de navigation sur l'application en cache).
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Aller au contenu' })).toBeAttached();

  // Retour du réseau : la session ouverte avant la coupure est toujours là.
  await context.setOffline(false);
  await page.goto('/acces');
  await expect(page.getByTestId('access-pin')).toHaveText(/^\d{6}$/);
  await expect(page.getByRole('status')).toHaveCount(0);
  await context.close();
});

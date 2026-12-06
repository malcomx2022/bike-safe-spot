import { test, expect } from '@playwright/test';
import { signup, createPaidReservation, login, apiCall, ADMIN_CODE } from './helpers';

// Parcours de l'admin : modération d'une fiche, suivi des annulations répétées de l'hôte
// (DECISIONS_JURIDIQUES § 7.3 : procédure ouverte, vue par l'hôte) et remise d'une pénalité.

const HOUR = 3_600_000;

test("admin : approbation, procédure pour annulations répétées, remise d'une pénalité", async ({ page, browser }) => {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner', { fullName: 'Hôte Annuleur' });
  const name = `E2EM${Date.now()}`;
  const site = await apiCall('/concierges', owner.token, {
    name, address: '1 rue de la Modération', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 15, capacity: 5,
  });

  // Modération : la fiche en attente est approuvée depuis l'espace admin.
  await login(page, admin.email);
  await page.goto('/admin/concierges');
  await page.getByLabel('Rechercher').fill(name);
  const card = page.locator('div.rounded-lg.border').filter({ has: page.getByText(name, { exact: true }) }).first();
  await card.getByRole('button', { name: 'Approuver' }).click();
  await expect(page.getByText('Conciergerie approuvée', { exact: true })).toBeVisible();
  expect((await apiCall(`/concierges/${site.id}`, admin.token)).approval_status).toBe('approved');

  // Trois réservations payées annulées par l'hôte lui-même : trois pénalités.
  const cyclist = await signup('cyclist');
  for (let i = 0; i < 3; i++) {
    const start = new Date(Date.now() + (48 + i * 4) * HOUR);
    const r = await createPaidReservation(cyclist, site.id, start, new Date(start.getTime() + 2 * HOUR));
    await apiCall(`/reservations/${r.id}/owner-cancel`, owner.token, { reason: 'Local indisponible' });
  }

  // Annulations répétées : à 3, l'admin peut ouvrir la procédure (motif écrit).
  await page.reload();
  const followed = page.locator('div.rounded-lg.border.p-4').filter({ hasText: name }).filter({ hasText: '3 annulation(s)' });
  await followed.getByRole('button', { name: 'Ouvrir la procédure' }).click();
  await followed.getByLabel(/Motif écrit/).fill('Trois annulations de réservations payées en 90 jours.');
  await followed.getByRole('button', { name: 'Confirmer' }).click();
  await expect(followed.getByText(/procédure ouverte le/)).toBeVisible();
  // Pas de suspension avant les 7 jours d'observations.
  await expect(followed.getByRole('button', { name: 'Suspendre 30 jours' })).toHaveCount(0);

  // L'hôte voit la procédure sur ses conciergeries.
  const ownerPage = await (await browser.newContext()).newPage();
  await login(ownerPage, owner.email);
  await ownerPage.goto('/owner/concierges');
  await expect(ownerPage.getByText('Procédure ouverte : annulations répétées')).toBeVisible();

  // Remise d'une pénalité par l'admin, motif tracé.
  await page.goto('/admin/payouts');
  const penalty = page.locator('div.rounded-lg.border.p-4').filter({ hasText: name }).filter({ hasText: 'Due' }).first();
  await penalty.getByRole('button', { name: 'Remettre' }).click();
  await penalty.getByLabel('Motif de la remise').fill('Force majeure : dégât des eaux');
  await penalty.getByRole('button', { name: 'Confirmer la remise' }).click();
  await expect(page.getByText('Pénalité remise', { exact: true })).toBeVisible();
  // Lot H : réponse paginée ; le site de ce test a 3 pénalités, dans la première page.
  const { penalties } = (await apiCall('/penalties?scope=admin&limit=200', admin.token)) as {
    penalties: Array<{ concierge_name: string; status: string }>;
  };
  const mine = penalties.filter((p) => p.concierge_name === name);
  expect(mine.map((p) => p.status).sort()).toEqual(['pending', 'pending', 'waived']);
});

import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, ADMIN_CODE, TEST_PASSWORD } from './helpers';

test('pass-first : du CTA de l’accueil à un pass mensuel souscrit, puis résilié', async ({ page }) => {
  const tag = `E2EP${Date.now()}`;
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  await createApprovedConcierge(admin, owner, {
    name: tag, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 8, monthly_rate: 25, capacity: 2,
  });

  const cyclist = await signup('cyclist');
  await page.goto('/auth');
  await page.locator('#login-email').fill(cyclist.email);
  await page.locator('#login-password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL('http://localhost:8080/');

  // Le CTA principal mène à la page des formules.
  await page.getByRole('button', { name: 'Prendre un pass' }).click();
  await page.waitForURL('**/pass');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('pass');

  // Choix du site, formule mensuelle proposée par défaut.
  await page.getByRole('button', { name: 'Choisir un site' }).first().click();
  await page.waitForURL('http://localhost:8080/#map-section');
  await page.getByLabel('Rechercher').fill(tag);
  await page.waitForTimeout(400);
  await page.locator('.cursor-pointer', { hasText: tag }).first().getByRole('button', { name: 'Réserver' }).click();
  await expect(page.getByRole('radio', { name: /Pass mensuel/ })).toBeChecked();

  // Abonnement : pas de date à choisir, le renouvellement est annoncé avant de payer.
  await expect(page.locator('#start-date')).toHaveCount(0);
  await expect(page.locator('form')).toContainText('25 €');
  await expect(page.locator('form')).toContainText('se renouvelle automatiquement chaque mois');
  await page.getByRole('button', { name: 'Prendre ce pass' }).click();

  // Stripe mocké en e2e : la première période est réglée à la souscription.
  await page.waitForURL('**/mon-pass');
  await expect(page.getByRole('heading', { level: 1, name: 'Mon pass' })).toBeVisible();
  await expect(page.getByText(tag)).toBeVisible();
  await expect(page.getByText('Actif', { exact: true })).toBeVisible();
  await expect(page.getByText(/Prochain prélèvement le/)).toBeVisible();

  // L'accès : le QR code de la période payée.
  await page.getByRole('button', { name: 'Voir mon QR code' }).click();
  await page.waitForURL('**/reservation/*/qr');
  await page.goBack();

  // Résiliation : la place reste acquise jusqu'à la fin de la période, sans nouveau prélèvement.
  await page.getByRole('button', { name: 'Résilier' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Résilier' }).click();
  await expect(page.getByText(/sans nouveau prélèvement/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Résilier' })).toHaveCount(0);
});

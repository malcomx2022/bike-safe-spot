import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, ADMIN_CODE, TEST_PASSWORD } from './helpers';

test('pass-first : du CTA de l’accueil à un pass mensuel payé', async ({ page }) => {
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

  await page.locator('#start-date').fill('2031-02-01T09:00');
  await expect(page.locator('form')).toContainText('25 €');
  await page.getByRole('button', { name: 'Prendre ce pass' }).click();

  // Le pass enchaîne sur le paiement (Stripe mocké en e2e).
  await page.waitForURL('**/payments');
  await page.getByRole('button', { name: 'Payer' }).first().click();
  await expect(page.getByText('Payé', { exact: true }).first()).toBeVisible();
});

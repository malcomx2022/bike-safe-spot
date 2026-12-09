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

  // Abonnement (lot B3) : pas de date à choisir, il démarre au paiement.
  await expect(page.locator('#start-date')).toHaveCount(0);
  await expect(page.locator('form')).toContainText(/Par mois\s*25,00\s€/);
  // Lot AM (L221-25) : demande de démarrage immédiat, non pré-cochée, exigée avant l'envoi.
  await expect(page.getByRole('button', { name: 'Souscrire ce pass' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /commence dès le paiement/ }).click();
  await page.getByRole('button', { name: 'Souscrire ce pass' }).click();

  // Stripe mocké en e2e : la 1re période est payée à la souscription, le pass est actif.
  await page.waitForURL('**/passes');
  await expect(page.getByText('Pass mensuel')).toBeVisible();
  await expect(page.getByText('Actif', { exact: true })).toBeVisible();

  // Lot AM : bouton de rétractation (directive 2023/2673), effet immédiat, part écoulée gardée.
  await page.getByRole('button', { name: 'Se rétracter du contrat ici' }).click();
  await page.getByRole('button', { name: 'Confirmer la rétractation' }).click();
  await expect(page.getByText('Résilié', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Se rétracter du contrat ici' })).toHaveCount(0);
});

import { test, expect } from '@playwright/test';
import { uniqueEmail, TEST_PASSWORD } from './helpers';

test('signup redirects home and persists the session across reload', async ({ page }) => {
  const email = uniqueEmail('cyclist');
  await page.goto('/auth');
  await page.getByRole('tab', { name: 'Inscription' }).click();
  await page.getByRole('button', { name: 'Cycliste' }).click();
  await page.locator('#signup-name').fill('E2E Cyclist');
  await page.locator('#signup-email').fill(email);
  await page.locator('#signup-password').fill(TEST_PASSWORD);
  await page.locator('#signup-confirm-password').fill(TEST_PASSWORD);
  await page.locator('#signup-terms').click();
  await page.getByRole('button', { name: "S'inscrire" }).click();

  await page.waitForURL('http://localhost:8080/');
  expect(await page.evaluate(() => localStorage.getItem('bsc_access_token'))).toBeTruthy();

  await page.reload();
  // Session restored via /auth/me after reload.
  expect(await page.evaluate(() => localStorage.getItem('bsc_access_token'))).toBeTruthy();
});

test('signup is refused until the terms are accepted', async ({ page }) => {
  await page.goto('/auth');
  await page.getByRole('tab', { name: 'Inscription' }).click();
  await page.getByRole('button', { name: 'Cycliste' }).click();
  await page.locator('#signup-name').fill('E2E No Consent');
  await page.locator('#signup-email').fill(uniqueEmail('noconsent'));
  await page.locator('#signup-password').fill(TEST_PASSWORD);
  await page.locator('#signup-confirm-password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: "S'inscrire" }).click();

  await expect(
    page.getByText('Vous devez certifier avoir 18 ans ou plus et accepter les CGU et la politique de confidentialité'),
  ).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('bsc_access_token'))).toBeNull();
});

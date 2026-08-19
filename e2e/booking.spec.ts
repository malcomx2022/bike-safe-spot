import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, createReservation, ADMIN_CODE, TEST_PASSWORD } from './helpers';

test('anti-overbooking in the booking modal, then mock payment', async ({ page }) => {
  const tag = `E2EB${Date.now()}`;
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const concierge = await createApprovedConcierge(admin, owner, {
    name: tag, address: '1 rue Booking', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 16, capacity: 1,
  });

  // Another cyclist fully books the 10:00–12:00 window via the API.
  const booker = await signup('cyclist');
  await createReservation(booker, concierge.id, '2031-01-01T10:00:00.000Z', '2031-01-01T12:00:00.000Z');

  // The viewer logs in through the UI.
  const viewer = await signup('cyclist');
  await page.goto('/auth');
  await page.locator('#login-email').fill(viewer.email);
  await page.locator('#login-password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL('http://localhost:8080/');

  // Open the booking modal for our concierge.
  await page.getByLabel('Rechercher').fill(tag);
  await page.waitForTimeout(400);
  await page.locator('.cursor-pointer', { hasText: tag }).first().getByRole('button', { name: 'Réserver' }).click();
  await page.locator('#start-date').waitFor();

  // Full window -> "Complet".
  await page.locator('#start-date').fill('2031-01-01T10:00');
  await page.locator('#end-date').fill('2031-01-01T12:00');
  await expect(page.locator('form')).toContainText('Complet');

  // Disjoint window -> bookable.
  await page.locator('#start-date').fill('2031-01-01T12:00');
  await page.locator('#end-date').fill('2031-01-01T14:00');
  const bookBtn = page.getByRole('button', { name: 'Réserver maintenant' });
  await expect(bookBtn).toBeEnabled();
  await bookBtn.click();
  await expect(page.locator('#start-date')).toHaveCount(0); // modal closed on success

  // Pay the pending reservation (mock Stripe) and see it move to paid history.
  await page.goto('/payments');
  await page.getByRole('button', { name: 'Payer' }).first().click();
  // L'historique porte le badge « Payé » et le montant réglé, formaté en euros.
  await expect(page.getByText('Payé', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Montant réglé/).first()).toBeVisible();
});

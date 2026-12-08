import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, ADMIN_CODE } from './helpers';

// Geolocation near Lyon so distance sort is deterministic.
test.use({ geolocation: { latitude: 45.75, longitude: 4.85 }, permissions: ['geolocation'] });

test.describe('discovery: search, filters, sort, geolocation', () => {
  let tag: string;

  test.beforeAll(async () => {
    tag = `E2E${Date.now()}`;
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const owner = await signup('owner');
    await createApprovedConcierge(admin, owner, {
      name: `${tag}-A`, address: '1 rue A', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 16, capacity: 5, amenities: ['Abri couvert', 'Surveillance 24/7'],
      latitude: 45.75, longitude: 4.85,
    });
    await createApprovedConcierge(admin, owner, {
      name: `${tag}-B`, address: '1 rue B', city: 'Paris', postal_code: '75001',
      hourly_rate: 5, daily_rate: 40, capacity: 2, amenities: ['Casiers'],
      latitude: 48.8566, longitude: 2.3522,
    });
    await createApprovedConcierge(admin, owner, {
      name: `${tag}-C`, address: '1 rue C', city: 'Lyon', postal_code: '69002',
      hourly_rate: 1, daily_rate: 8, capacity: 10, amenities: ['Abri couvert'],
      latitude: 45.76, longitude: 4.86,
    });
  });

  test('filters to the set, sorts by price and distance, filters by amenity', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Rechercher').fill(tag);
    await page.waitForTimeout(500);

    const letters = async () =>
      (await page.locator('h4').allTextContents())
        .filter((t) => t.includes(tag))
        .map((t) => t.split('-')[1]);

    expect(await letters()).toHaveLength(3);

    // Price ascending: C(1), A(2), B(5)
    await page.locator('[aria-label="Trier"]').click();
    await page.getByRole('option', { name: 'Prix croissant' }).click();
    await page.waitForTimeout(300);
    expect(await letters()).toEqual(['C', 'A', 'B']);

    // Geolocate -> distance sort; Paris (B) must be last.
    await page.getByRole('button', { name: 'Autour de moi' }).click();
    await page.waitForTimeout(600);
    const order = await letters();
    expect(order[order.length - 1]).toBe('B');
    // distance badges shown
    await expect(page.locator('text=/\\d+(\\.\\d+)?\\s*(m|km)/').first()).toBeVisible();

    // Amenity filter: only A has "Surveillance 24/7".
    await page.getByRole('button', { name: 'Filtres' }).click();
    await page.getByText('Surveillance 24/7', { exact: true }).first().click();
    await page.waitForTimeout(300);
    expect(await letters()).toEqual(['A']);
  });
});

import { test, expect } from '@playwright/test';

// `frame-ancestors` is ignored inside a <meta> CSP, so the anti-clickjacking rule
// has to arrive as an HTTP header. This checks the header the app is actually
// served with — in CI that is `vite preview`, mirroring the nginx config in
// docs/DEPLOIEMENT.md.
test('the app is served with anti-clickjacking headers', async ({ page }) => {
  const response = await page.goto('/');
  expect(response).not.toBeNull();

  const headers = response!.headers();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-frame-options']?.toUpperCase()).toBe('DENY');
});

test('framing the app is actually blocked', async ({ page }) => {
  await page.setContent('<iframe id="victim" src="http://localhost:8080/"></iframe>');
  const frame = page.frameLocator('#victim');
  // The browser refuses to render the document, so nothing of the app is reachable.
  await expect(frame.locator('#root')).toHaveCount(0, { timeout: 5_000 });
});

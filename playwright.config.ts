import { defineConfig } from '@playwright/test';

// Local runs point PLAYWRIGHT_EXECUTABLE_PATH at the preinstalled Chromium;
// CI uses the browser installed by `playwright install`.
const execPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // Tests share one backend + database, so keep them serial and deterministic.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:8080',
    headless: true,
    launchOptions: {
      args: ['--no-sandbox', '--headless=new'],
      ...(execPath ? { executablePath: execPath } : {}),
    },
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});

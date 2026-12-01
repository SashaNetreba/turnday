import { defineConfig, devices } from '@playwright/test';

const ci = process.env.CI !== undefined;

// Starts the built API and the built web page (`pnpm test:e2e` builds both first), then drives Chromium (ADR 0006).
export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  forbidOnly: ci,
  retries: 0, // a flaky E2E test is a bug to fix, not to retry away
  reporter: [
    ['list'],
    ['html', { open: 'never' }], // tests/e2e/playwright-report/, a CI artifact
    ['allure-playwright', { resultsDir: '../../allure-results' }],
  ],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node ../../apps/api/dist/main.js',
      env: { PORT: '3000' },
      port: 3000,
      reuseExistingServer: !ci,
    },
    {
      command: 'pnpm --filter @turnday/web preview',
      port: 4173,
      reuseExistingServer: !ci,
    },
  ],
});

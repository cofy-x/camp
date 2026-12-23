import { defineConfig } from '@playwright/test';
import { browserFixture } from './tests/browser/browser-fixture';

const { baseURL } = browserFixture();

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    {
      name: 'touch',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: {
    command: 'node tests/browser/e2e-server.mjs',
    // The launcher publishes its private manifest only after its Server is healthy.
    wait: {
      stdout:
        /^Camp browser fixture ready (?<camp_e2e_manifest>file:\/\/\S+)$/m,
    },
    timeout: 120_000,
    reuseExistingServer: false,
    // Let the server stop Go and remove its temporary database before exiting.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});

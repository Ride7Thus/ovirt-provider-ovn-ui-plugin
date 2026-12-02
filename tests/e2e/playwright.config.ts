// Playwright against the mock provider; ports are those inside the dev
// container. screenshots/ is both the review gallery and the visual baseline
// (taken with Chromium). PW_BROWSER=firefox|webkit runs the tests in another
// browser; its screenshots differ, so compare them only with --grep.
import { defineConfig, devices } from '@playwright/test';

export const MOCK_PORT = 9000;
export const BFF_PORT = 8099;
export const HARNESS_PORT = 8080;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const BROWSER = { chromium: 'Desktop Chrome', firefox: 'Desktop Firefox', webkit: 'Desktop Safari' }[process.env.PW_BROWSER ?? 'chromium'] ?? 'Desktop Chrome';

export default defineConfig({
  testDir: './specs',
  outputDir: '../../test-results',
  snapshotPathTemplate: '{testDir}/../../../screenshots/{arg}{ext}',
  fullyParallel: true,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 4,
  retries: 0,
  forbidOnly: true,
  reporter: [['list'], ['html', { outputFolder: '../../playwright-report', open: 'never' }]],
  globalTeardown: './global-teardown.ts',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  use: {
    ...devices[BROWSER],
    baseURL: `http://127.0.0.1:${HARNESS_PORT}`,
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `MOCK_PORT=${MOCK_PORT} npx tsx packages/mock-provider/src/main.ts`,
      cwd: '../..',
      url: `${MOCK}/__mock/healthz`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: [
        `BFF_PORT=${BFF_PORT}`,
        `PROVIDER_NETWORK_URL=${MOCK}/network/v2.0`,
        `PROVIDER_IDENTITY_URL=${MOCK}/identity/v2.0`,
        `PROVIDER_LB_URL=${MOCK}/lb/v2`,
        `ENGINE_URL=${MOCK}/engine/ovirt-engine`,
        'STATIC_DIR=packages/ui/dist',
        'APP_VERSION=0.1.0-test',
        'APP_COMMIT=1a2b3c4',
        'APP_BUILD_DATE=2026-11-29T10:00:00Z',
        'VM_CACHE_SECONDS=0',
        'LOG_LEVEL=warn',
        'node packages/bff/dist/server.js',
      ].join(' '),
      cwd: '../..',
      url: `http://127.0.0.1:${BFF_PORT}/healthz`,
      reuseExistingServer: false,
    },
    {
      command: `HARNESS_PORT=${HARNESS_PORT} BFF_URL=http://127.0.0.1:${BFF_PORT} npx tsx tests/e2e/harness/server.ts`,
      cwd: '../..',
      url: `http://127.0.0.1:${HARNESS_PORT}/ovirt-engine/webadmin/`,
      reuseExistingServer: false,
    },
  ],
});

import { defineConfig, devices } from '@playwright/test';

// e2e against a real ovirt-provider-ovn (compose: ovn + provider + this runner).
// The contract proxy stands in for the mock on :9000, so tests/e2e fixtures
// work unchanged. The provider is shared state: one worker, unique names.
const PROXY = 'http://127.0.0.1:9000';

export default defineConfig({
  testDir: './specs',
  outputDir: '../../test-results-real',
  snapshotPathTemplate: '{testDir}/../../../screenshots-real/{arg}{ext}',
  // ids differ on every run: screenshots are written for review, never compared
  updateSnapshots: 'all',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  reporter: [['list'], ['html', { outputFolder: '../../playwright-report-real', open: 'never' }]],
  globalSetup: './seed.ts',
  globalTeardown: './global-teardown.ts',
  expect: { timeout: 10_000, toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css' } },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:8080',
    viewport: { width: 1600, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npx tsx tests/e2e-real/contract-proxy.ts',
      cwd: '../..',
      url: `${PROXY}/__mock/healthz`,
      reuseExistingServer: false,
    },
    {
      command: [
        'BFF_PORT=8099',
        `PROVIDER_NETWORK_URL=${PROXY}/network/v2.0`,
        `PROVIDER_IDENTITY_URL=${PROXY}/identity/v2.0`,
        `PROVIDER_LB_URL=${PROXY}/lb/v2`,
        `ENGINE_URL=${PROXY}/engine/ovirt-engine`,
        'STATIC_DIR=packages/ui/dist',
        'APP_VERSION=0.1.0-e2e-real',
        'APP_COMMIT=1a2b3c4',
        'APP_BUILD_DATE=2026-11-29T10:00:00Z',
        'LOG_LEVEL=warn',
        'node packages/bff/dist/server.js',
      ].join(' '),
      cwd: '../..',
      url: 'http://127.0.0.1:8099/healthz',
      reuseExistingServer: false,
    },
    {
      command: 'HARNESS_PORT=8080 BFF_URL=http://127.0.0.1:8099 npx tsx tests/e2e/harness/server.ts',
      cwd: '../..',
      url: 'http://127.0.0.1:8080/ovirt-engine/webadmin/',
      reuseExistingServer: false,
    },
  ],
});

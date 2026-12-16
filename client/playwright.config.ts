import { defineConfig, devices } from '@playwright/test';
import { accountNumber, apiOrigin, webOrigin } from './e2e/environment';

const buildDir = 'node_modules/.cache/shuttlesync-e2e';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  globalSetup: './e2e/environment.ts',
  forbidOnly: true,
  workers: 1,
  timeout: 75_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: webOrigin,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    reducedMotion: 'reduce',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    actionTimeout: 20_000,
    navigationTimeout: 25_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `npm run build -- --outDir ${buildDir} && node node_modules/vite/bin/vite.js preview --outDir ${buildDir} --host 127.0.0.1 --port ${new URL(webOrigin).port} --strictPort`,
    url: webOrigin,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      VITE_API_URL: apiOrigin,
      VITE_VIETMAP_KEY: 'shuttlesync-e2e',
      VITE_SEPAY_BANK_ID: 'MBBank',
      VITE_SEPAY_BANK_ACC: accountNumber,
      VITE_SEPAY_BANK_HOLDER: 'SHUTTLESYNC E2E',
    },
  },
});

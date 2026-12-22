import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:15173',
    browserName: 'chromium',
    locale: 'en-US',
    viewport: { width: 1280, height: 800 },
    timezoneId: 'UTC',
    // Traces would include auth headers, cookies and public tokens.
    trace: 'off',
  },
});

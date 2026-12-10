import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://127.0.0.1:4173' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'node scripts/serve.js 4173',
    url: 'http://127.0.0.1:4173/test/browser/fixture.html',
    reuseExistingServer: !process.env.CI,
  },
});

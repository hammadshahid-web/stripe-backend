import { defineConfig, devices } from '@playwright/test';

const frontUrl = 'http://127.0.0.1:3000';
const apiUrl = 'http://127.0.0.1:3001';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  outputDir: 'test-results',
  use: {
    baseURL: frontUrl,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run start:dev',
      url: `${apiUrl}/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NODE_ENV: 'test',
        E2E_MODE: 'true',
        PORT: '3001',
        FRONTEND_URL: frontUrl,
        STRIPE_WEBHOOK_SECRET:
          process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_e2e_test_secret',
        JOBS_ENABLED: 'true',
        RUN_JOBS_IN_API_PROCESS: 'true',
      },
    },
    {
      command: 'npm run dev --prefix ../frontend',
      url: `${frontUrl}/products`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NODE_ENV: 'development',
        E2E_MODE: 'true',
        NEXT_PUBLIC_API_URL: apiUrl,
        NEXT_PUBLIC_SITE_URL: frontUrl,
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
          process.env.CLERK_PUBLISHABLE_KEY ||
          'pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk',
        CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY ?? '',
        E2E_ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL ?? '',
        E2E_ADMIN_CLERK_ID: process.env.E2E_ADMIN_CLERK_ID ?? '',
        E2E_SELLER_EMAIL: process.env.E2E_SELLER_EMAIL ?? '',
        E2E_SELLER_CLERK_ID: process.env.E2E_SELLER_CLERK_ID ?? '',
        E2E_BUYER_EMAIL: process.env.E2E_BUYER_EMAIL ?? '',
        E2E_BUYER_CLERK_ID: process.env.E2E_BUYER_CLERK_ID ?? '',
      },
    },
  ],
});

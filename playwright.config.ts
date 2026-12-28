import { defineConfig, devices } from '@playwright/test'
import { config as loadEnv } from 'dotenv'

// Fixture credentials for the authenticated specs: E2E_EMAIL and E2E_PASSWORD
// (optional; see tests/e2e/auth.setup.ts). Never committed: .env*.local is gitignored.
loadEnv({ path: '.env.e2e.local' })

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false, // specs share one user's data; keep them serial
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3111',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command: 'bunx next dev --port 3111',
    url: 'http://localhost:3111',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
})

import { test as setup, expect } from '@playwright/test'
import { AUTH_FILE, hasCreds } from './helpers'

setup('authenticate', async ({ page }) => {
  setup.skip(!hasCreds, 'No E2E credentials — set E2E_EMAIL/E2E_PASSWORD in .env.e2e.local')

  await page.goto('/sign-in')
  await page.getByLabel(/email/i).fill(process.env.E2E_EMAIL!)
  await page.getByLabel(/password/i).fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: /sign in/i }).click()

  // Successful sign-in redirects into the app shell.
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 })
  await page.context().storageState({ path: AUTH_FILE })
})

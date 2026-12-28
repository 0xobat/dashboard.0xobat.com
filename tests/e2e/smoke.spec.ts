import { test, expect } from '@playwright/test'

// Always-on smoke coverage — no session required.

test('unauthenticated /settings/accounts redirects to sign-in', async ({ page }) => {
  await page.goto('/settings/accounts')
  await expect(page).toHaveURL(/\/sign-in/)
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
})

test('sign-in page renders the auth form', async ({ page }) => {
  await page.goto('/sign-in')
  await expect(page.getByLabel(/email/i)).toBeVisible()
  await expect(page.getByLabel(/password/i)).toBeVisible()
})

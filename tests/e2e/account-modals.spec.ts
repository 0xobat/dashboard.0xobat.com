import { test, expect, type Page } from '@playwright/test'
import { AUTH_FILE, EMPTY_STATE, hasCreds } from './helpers'

/**
 * Institution dropdown in the account modals — a plain select fed by the
 * signed-in user's existing institutions, mirroring the Subtype select.
 * Read-only: no data is created or mutated.
 */

test.describe('account modals — institution dropdown', () => {
  test.skip(!hasCreds, 'No E2E credentials — set E2E_EMAIL/E2E_PASSWORD in .env.e2e.local')
  test.use({ storageState: hasCreds ? AUTH_FILE : EMPTY_STATE })

  const openAccounts = async (page: Page) => {
    await page.goto('/settings/accounts')
    await expect(page.getByRole('heading', { name: /all accounts/i })).toBeVisible()
  }

  test('add modal offers "— none —" plus each saved institution', async ({ page }) => {
    await openAccounts(page)

    // Institutions visible in the list rows.
    const rowInstitutions = new Set(
      (await page.locator('main [data-institution]').allTextContents()).map((t) => t.trim())
    )

    await page.getByRole('button', { name: 'Add' }).click()
    const institution = page.getByRole('dialog').getByLabel('Institution')
    await expect(institution.locator('option').first()).toHaveText('— none —')
    for (const name of rowInstitutions) {
      await expect(institution.locator('option', { hasText: name })).toHaveCount(1)
    }
    await expect(institution).toHaveValue('') // defaults to none
  })

  test('edit modal preselects the account institution', async ({ page }) => {
    await openAccounts(page)
    const row = page
      .locator('main div.divide-y > div')
      .filter({ has: page.locator('[data-institution]') })
      .first()
    test.skip((await row.count()) === 0, 'user has no accounts with an institution')

    const shownInstitution = (await row.locator('[data-institution]').first().textContent())!.trim()
    await row.getByRole('button').nth(1).click() // Active | edit | delete

    await expect(page.getByRole('dialog').getByLabel('Institution')).toHaveValue(shownInstitution)
  })

  test('subtype select clears when the type changes (parity behavior)', async ({ page }) => {
    await openAccounts(page)
    await page.getByRole('button', { name: 'Add' }).click()
    const dialog = page.getByRole('dialog')

    await dialog.getByRole('button', { name: 'Investment' }).click()
    await dialog.getByLabel('Subtype').selectOption('tfsa')
    await dialog.getByRole('button', { name: 'Debt' }).click()
    await expect(dialog.getByLabel('Subtype')).toHaveValue('')
  })
})

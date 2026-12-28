import { execFileSync } from 'node:child_process'
import { chromium, expect, test, type Browser, type Page } from '@playwright/test'

/**
 * What counts as "outside" an open dialog or picker only shows with real
 * pointer events, so these few specs use headless Chromium. They need no
 * server, and are skipped where neither Playwright's browser nor Chrome is
 * installed.
 */
test.describe.configure({ mode: 'default' })

let browser: Browser | null
let script: string

test.beforeAll(async () => {
  browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
    .catch(() => null)
  test.skip(!browser, 'No Chromium or Chrome to run in')
  script = execFileSync(
    'bun',
    [
      '--no-env-file',
      'build',
      'tests/unit/browser/overlays-page.tsx',
      '--target=browser',
      '--production',
      '--tsconfig-override=tests/unit/browser/tsconfig.page.json',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' }
  )
})
test.afterAll(async () => browser?.close())

async function open(show: string, hasTouch = false): Promise<Page> {
  const page = await browser!.newPage({ hasTouch })
  await page.route('**/*', (route) =>
    route.request().url().endsWith('/page.js')
      ? route.fulfill({ contentType: 'text/javascript', body: script })
      : route.fulfill({
          contentType: 'text/html',
          // The page has no stylesheet; these are the overlay's own classes.
          body: `<!doctype html><style>.fixed{position:fixed}.inset-0{inset:0}.z-50{z-index:50}
            .pointer-events-auto{pointer-events:auto}</style>
            <div id="root"></div><script>process = { env: {} }</script>
            <script type="module" src="/page.js"></script>`,
        })
  )
  await page.goto(`http://overlays.test/#${show}`)
  return page
}

test('clearing the category of a row being edited clears it', async () => {
  const page = await open('row')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.getByRole('button', { name: 'Clear Groceries' }).click()
  await expect(page.getByText('Uncategorized')).toBeVisible()
  expect(await page.title()).toBe('change:null')
})

test('a press elsewhere still closes the picker without a change', async () => {
  const page = await open('row')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.mouse.click(900, 600)
  await expect(page).toHaveTitle('dismiss')
})

test('clearing from an open picker closes it and leaves focus on it', async () => {
  const page = await open('picker')
  const trigger = page.getByRole('button', { name: 'Groceries', exact: true })
  await trigger.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.getByRole('button', { name: 'Clear Groceries' }).click()
  await expect(page.getByRole('listbox')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Choose a category' })).toBeFocused()
})

for (const show of ['link', 'settings']) {
  for (const touch of [false, true]) {
    test(`${touch ? 'tapping' : 'clicking'} a toast leaves the ${show} dialog open`, async () => {
      const page = await open(show, touch)
      const toast = page.locator('[data-sonner-toast]')
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      await page.waitForTimeout(500) // it slides in
      const box = (await toast.boundingBox())!
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      if (touch) await page.touchscreen.tap(x, y)
      else await page.mouse.click(x, y)
      await page.waitForTimeout(50)
      expect(await page.title()).toBe('')
      // Outside both, the dialog still closes.
      if (touch) await page.touchscreen.tap(5, 700)
      else await page.mouse.click(5, 700)
      await expect(page).toHaveTitle('cancel')
    })
  }
}

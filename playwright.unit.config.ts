import { register } from 'node:module'
import { defineConfig } from '@playwright/test'

register('./tests/unit/helpers/next-resolve.mjs', import.meta.url)

/**
 * Pure-node specs — no browser, no dev server, no auth fixture.
 *
 * Deliberately a separate file rather than a project in playwright.config.ts:
 * `webServer` there is top-level and has no per-project scoping, so Playwright
 * boots `next dev` for any run of that config regardless of `--project`
 * filtering. These specs exercise library code over a local HTTP fixture and
 * need none of it.
 *
 * overlays.spec.ts is the exception: it opens its own headless browser, and is
 * skipped where there is none.
 */
export default defineConfig({
  testDir: './tests/unit',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
})

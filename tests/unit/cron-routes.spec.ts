import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Read as text: the routes need a Next request and a database to run.
for (const name of ['sync', 'notify']) {
  test(`the ${name} cron answers a failure with fixed words`, () => {
    const source = readFileSync(`app/api/cron/${name}/route.ts`, 'utf8')
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    // A thrown error's text (a driver or Prisma message) is logged, not returned.
    expect(code).not.toMatch(/error\.message|String\(error\)/)
    expect(code).toMatch(/console\.error\(/)
    expect(code).toMatch(/\{ error: '[^']+' \},\s*\{ status: 500 \}/)
    expect(code).toContain('guardCronRequest(request)')
  })
}

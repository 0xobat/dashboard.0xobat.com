import { test, expect } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'

const FILE = '.github/workflows/checks.yml'

test('pull requests run every check that verify runs, except the build', () => {
  expect(existsSync(FILE)).toBe(true)
  const yml = readFileSync(FILE, 'utf8')
  expect(yml).toMatch(/^on:\n {2}pull_request:/m)
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>
  }
  const steps = scripts.verify!.split(' && ').filter((s) => s !== 'bun run build')
  expect(steps.length).toBeGreaterThan(3)
  for (const step of steps) expect(yml).toContain(`run: ${step}\n`)
})

test('the checks need no secrets and write nothing', () => {
  const yml = readFileSync(FILE, 'utf8')
  expect(yml).not.toMatch(/\$\{\{\s*secrets/)
  expect(yml).not.toMatch(/pull_request_target|: write/)
  expect(yml).not.toMatch(/migrate|continue-on-error/)
  // The placeholder database is on the runner itself, where nothing listens.
  for (const [, host] of yml.matchAll(/postgresql:\/\/[^@\s]*@([^:/\s]+)/g)) {
    expect(host).toBe('127.0.0.1')
  }
})

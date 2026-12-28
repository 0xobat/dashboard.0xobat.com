import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { SPLASH, SPLASH_PATH, showsSplash } from '@/lib/splash'

test('only a bare first visit to / gets the splash', () => {
  expect(showsSplash('/', '', false)).toBe(true)
  // Signed in here before: an expired session goes to sign-in.
  expect(showsSplash('/', '', true)).toBe(false)
  // A link to a page, or to / with a query, keeps its way back through sign-in.
  expect(showsSplash('/accounts', '', false)).toBe(false)
  expect(showsSplash('/oauth/consent', '?authorization_id=x', false)).toBe(false)
  expect(showsSplash('/', '?x=1', false)).toBe(false)
})

test('splash links are https and labelled', () => {
  expect(SPLASH.repo).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/)
  for (const link of SPLASH.links) {
    expect(link.href).toMatch(/^https:\/\/[a-z0-9.-]+$/)
    expect(link.label.length).toBeGreaterThan(0)
  }
})

test('the splash is a public page with a way to sign in', () => {
  const middleware = readFileSync('lib/supabase/middleware.ts', 'utf8')
  expect(middleware).toMatch(/publicPaths = \[[^\]]*SPLASH_PATH\]/)
  expect(SPLASH_PATH).toBe('/welcome')
  const page = readFileSync('app/welcome/page.tsx', 'utf8')
  expect(page).toContain('href="/sign-in"')
})

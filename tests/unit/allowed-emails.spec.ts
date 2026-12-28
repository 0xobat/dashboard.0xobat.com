import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { isEmailAllowed, parseAllowedEmails } from '../../lib/auth/allowed-emails'

test('no list means everyone is allowed', () => {
  for (const raw of [undefined, null, '', '   ', ',', ' , ,']) {
    expect(parseAllowedEmails(raw)).toEqual([])
    expect(isEmailAllowed('anyone@example.com', raw)).toBe(true)
    // Even an account with no address: nothing changes for a server without a list.
    expect(isEmailAllowed(null, raw)).toBe(true)
  }
})

test('the list is comma-separated, trimmed and not case-sensitive', () => {
  const raw = ' Owner@Example.com ,friend@example.com,, owner@example.com '
  expect(parseAllowedEmails(raw)).toEqual(['owner@example.com', 'friend@example.com'])
  expect(isEmailAllowed('owner@example.com', raw)).toBe(true)
  expect(isEmailAllowed('  FRIEND@example.COM ', raw)).toBe(true)
})

test('with a list, anyone not on it is refused', () => {
  const raw = 'owner@example.com'
  expect(isEmailAllowed('stranger@example.com', raw)).toBe(false)
  // Whole addresses only: no prefix, suffix or domain match.
  expect(isEmailAllowed('owner@example.com.evil.test', raw)).toBe(false)
  expect(isEmailAllowed('notowner@example.com', raw)).toBe(false)
  expect(isEmailAllowed('example.com', raw)).toBe(false)
  // An account with no address cannot be on the list.
  expect(isEmailAllowed(null, raw)).toBe(false)
  expect(isEmailAllowed(undefined, raw)).toBe(false)
  expect(isEmailAllowed('', raw)).toBe(false)
})

test('the list is read from ALLOWED_EMAILS when none is passed', () => {
  const saved = process.env.ALLOWED_EMAILS
  try {
    delete process.env.ALLOWED_EMAILS
    expect(isEmailAllowed('stranger@example.com')).toBe(true)
    process.env.ALLOWED_EMAILS = 'owner@example.com'
    expect(isEmailAllowed('stranger@example.com')).toBe(false)
    expect(isEmailAllowed('OWNER@example.com')).toBe(true)
  } finally {
    if (saved === undefined) delete process.env.ALLOWED_EMAILS
    else process.env.ALLOWED_EMAILS = saved
  }
})

// Read as text: these files need a Next request and a Supabase session to run.
test('every place that reads the signed-in user checks the list', () => {
  for (const file of [
    'actions/finance/auth.ts',
    'lib/supabase/middleware.ts',
    'app/(auth-pages)/sign-up/actions.ts',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toMatch(/isEmailAllowed\(/)
  }
  // The sign-up page asks the server before it calls Supabase.
  const signUp = readFileSync('app/(auth-pages)/sign-up/page.tsx', 'utf8')
  expect(signUp.indexOf('signUpAllowed(')).toBeGreaterThan(-1)
  expect(signUp.indexOf('signUpAllowed(')).toBeLessThan(signUp.indexOf('supabase.auth.signUp('))
  // The sign-in page has words for the reason the proxy sends.
  expect(readFileSync('app/(auth-pages)/sign-in/page.tsx', 'utf8')).toContain("'not-allowed'")
})

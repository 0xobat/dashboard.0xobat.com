import { test, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'

/**
 * Which paths the proxy (sign-in check) runs for. Read as text, because
 * next/server does not load outside Next; the matcher is one string literal,
 * which is also all Next itself accepts there.
 */
const source = readFileSync('proxy.ts', 'utf8')
const literal = source.match(/matcher: \[\s*'((?:[^'\\]|\\.)+)',?\s*\]/)
const pattern = literal ? literal[1]!.replace(/\\\\/g, '\\') : ''
const matcher = new RegExp(`^${pattern}$`)
const guarded = (path: string) => matcher.test(path)

test('there is one matcher', () => {
  expect(literal).not.toBeNull()
})

test('pages are behind sign-in, whatever their address ends in', () => {
  for (const path of [
    '/',
    '/accounts',
    '/review/2026-11',
    '/settings',
    '/oauth/consent',
    // A page address that only looks like a file.
    '/review/x.png',
    '/review/2026-11.svg',
    '/transactions/a.ico',
    '/settings/robots.txt',
    '/accounts/sw.js',
    '/goals/site.webmanifest',
    '/oauth/consent.xml',
  ]) {
    expect(guarded(path), path).toBe(true)
  }
})

test('every file in public/ is served without a session', () => {
  const files = readdirSync('public', { withFileTypes: true })
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    // A folder in public/ would need its own entry in the matcher.
    expect(file.isFile(), file.name).toBe(true)
    expect(guarded(`/${file.name}`), file.name).toBe(false)
  }
})

test('build output, the manifest, the auth pages and the API are left alone', () => {
  for (const path of [
    '/_next/static/chunks/main.js',
    '/_next/static/media/font.woff2',
    '/_next/image',
    '/manifest.webmanifest',
    '/sw.js',
    '/robots.txt',
    '/favicon.ico',
    '/sign-in',
    '/sign-up',
    '/auth/callback',
    '/forgot-password',
    '/api/health',
    '/api/cron/sync',
    '/api/plaid/webhook',
    '/api/finance/accounts',
  ]) {
    expect(guarded(path), path).toBe(false)
  }
})

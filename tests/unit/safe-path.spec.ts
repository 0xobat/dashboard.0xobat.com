import { test, expect } from '@playwright/test'
import { safePath } from '../../lib/safe-path'

const ORIGIN = 'https://dashboard.example'

test('keeps a path on this site, with its query and hash', () => {
  for (const path of [
    '/',
    '/transactions?category=a%2Fb&from=2026-01-01#top',
    '/oauth/consent?authorization_id=3f0c9a52-6d1e-4b7a-9c2f-0a1b2c3d4e5f',
    '/reports?next=https://evil.com',
  ]) {
    expect(safePath(path), path).toBe(path)
  }
})

test('falls back to the dashboard for anything that leaves this site', () => {
  for (const bad of [
    null,
    '',
    'transactions',
    'https://evil.com',
    'javascript:alert(1)',
    '//evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r\\evil.com',
    ' //evil.com',
    // Same origin, but the path itself comes out as //evil.com.
    '/.//evil.com',
    '/a/..//evil.com',
    '/%2e//evil.com',
    '//[',
  ]) {
    expect(safePath(bad), JSON.stringify(bad)).toBe('/')
  }
})

test('the result never resolves to another site', () => {
  for (const input of ['/\\evil.com', '/\t/evil.com', '/.//evil.com', '/x\\y', '/a\t/b']) {
    expect(new URL(safePath(input), ORIGIN).origin, JSON.stringify(input)).toBe(ORIGIN)
  }
})

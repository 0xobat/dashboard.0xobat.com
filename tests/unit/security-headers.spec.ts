import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import nextConfig from '../../next.config'
import { contentSecurityPolicy } from '../../lib/security-headers'

const SUPABASE = 'https://project.supabase.co'

function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split('; ').map((part) => {
      const [name, ...values] = part.split(' ')
      return [name!, values]
    })
  )
}

test('every route gets the security headers', async () => {
  const rules = (await nextConfig.headers?.()) ?? []
  const all = rules.find((r) => r.source === '/:path*')
  const headers = Object.fromEntries((all?.headers ?? []).map((h) => [h.key, h.value]))
  expect(headers['X-Frame-Options']).toBe('DENY')
  expect(headers['X-Content-Type-Options']).toBe('nosniff')
  expect(directives(headers['Content-Security-Policy']!)['frame-ancestors']).toEqual(["'none'"])
  const referrer = rules.find((r) => r.headers.some((h) => h.key === 'Referrer-Policy'))
  // /oauth/ sets its own, stricter one in proxy.ts.
  expect(referrer?.source).toBe('/((?!oauth/).*)')
})

test('scripts can only talk to this site, Supabase and Plaid', () => {
  const csp = directives(contentSecurityPolicy({ supabaseUrl: `${SUPABASE}/`, dev: false }))
  expect(csp['default-src']).toEqual(["'self'"])
  expect(csp['connect-src']).toEqual([
    "'self'",
    SUPABASE,
    'https://production.plaid.com',
    'https://sandbox.plaid.com',
  ])
  expect(csp['script-src']).toEqual(["'self'", "'unsafe-inline'", 'https://cdn.plaid.com'])
  expect(csp['frame-src']).toEqual(['https://cdn.plaid.com'])
  expect(csp['img-src']).toEqual(["'self'", 'data:', 'blob:'])
  expect(csp['object-src']).toEqual(["'none'"])
  expect(csp['base-uri']).toEqual(["'self'"])
})

test('only development allows eval and the reload socket', () => {
  const dev = directives(contentSecurityPolicy({ supabaseUrl: SUPABASE, dev: true }))
  expect(dev['script-src']).toContain("'unsafe-eval'")
  expect(dev['connect-src']).toContain('ws:')
})

test('a missing or malformed Supabase address still gives a valid policy', () => {
  for (const supabaseUrl of [undefined, '', 'not a url']) {
    const csp = contentSecurityPolicy({ supabaseUrl, dev: false })
    expect(csp).not.toContain('undefined')
    expect(directives(csp)['connect-src']![1]).toBe('https://production.plaid.com')
  }
})

test('the consent page keeps its own headers and leaves the full policy in place', () => {
  // Read as text: next/server does not load outside Next.
  const source = readFileSync('proxy.ts', 'utf8')
  expect(source).toContain("headers.set('X-Frame-Options', 'DENY')")
  expect(source).toContain("headers.set('Cache-Control', 'no-store')")
  expect(source).toContain("headers.set('Referrer-Policy', 'same-origin')")
  // A CSP here would replace the site-wide one with a weaker policy.
  expect(source).not.toContain("headers.set('Content-Security-Policy'")
})

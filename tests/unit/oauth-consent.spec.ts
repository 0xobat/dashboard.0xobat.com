import { test, expect } from '@playwright/test'
import {
  checkRedirectUrl,
  clientDisplayName,
  parseAuthorizationId,
  parseScopes,
  redirectHost,
  scopeLabel,
  signInPathFor,
} from '../../lib/oauth/consent'

const ID = '3f0c9a52-6d1e-4b7a-9c2f-0a1b2c3d4e5f'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

test.describe('parseAuthorizationId', () => {
  test('accepts a uuid and a url-safe random id', () => {
    expect(parseAuthorizationId(ID)).toEqual({ ok: true, id: ID })
    expect(parseAuthorizationId('aB3_x-9QzLmN0pR7')).toEqual({ ok: true, id: 'aB3_x-9QzLmN0pR7' })
  })

  test('refuses missing, repeated and empty values', () => {
    expect(parseAuthorizationId(undefined).ok).toBe(false)
    expect(parseAuthorizationId(null).ok).toBe(false)
    expect(parseAuthorizationId('').ok).toBe(false)
    expect(parseAuthorizationId([ID, ID]).ok).toBe(false)
  })

  test('refuses anything that could change the request path', () => {
    for (const bad of [
      '../../admin/users',
      `${ID}/consent`,
      `${ID}?x=1`,
      `${ID}#x`,
      '%2e%2e%2fusers',
      `${ID} `,
      '<script>alert(1)</script>',
      'short',
      'a'.repeat(129),
    ]) {
      expect(parseAuthorizationId(bad).ok, bad).toBe(false)
    }
  })
})

test('signInPathFor keeps the authorization id through sign-in', () => {
  const path = signInPathFor(ID)
  const url = new URL(path, 'https://dashboard.example')
  expect(url.pathname).toBe('/sign-in')
  expect(url.searchParams.get('reason')).toBe('auth-required')
  const back = url.searchParams.get('redirectTo')!
  expect(back.startsWith('/')).toBe(true)
  expect(back.startsWith('//')).toBe(false)
  expect(new URL(back, 'https://dashboard.example').searchParams.get('authorization_id')).toBe(ID)
})

test.describe('checkRedirectUrl', () => {
  test('allows the registered callback with a code and state', () => {
    const url = `${CALLBACK}?code=abc&state=xyz`
    expect(checkRedirectUrl(url, CALLBACK)).toBe(url)
    expect(checkRedirectUrl(`${CALLBACK}?error=access_denied&state=xyz`, CALLBACK)).not.toBeNull()
  })

  test('allows any https url when no registered uri is known', () => {
    expect(checkRedirectUrl(`${CALLBACK}?code=abc`)).not.toBeNull()
  })

  test('allows http only on loopback hosts', () => {
    expect(checkRedirectUrl('http://localhost:33418/callback?code=a')).not.toBeNull()
    expect(checkRedirectUrl('http://127.0.0.1/callback?code=a')).not.toBeNull()
    expect(checkRedirectUrl('http://claude.ai/api/mcp/auth_callback?code=a')).toBeNull()
  })

  test('refuses dangerous schemes, relative urls and credentials', () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '/oauth/consent',
      '//evil.example/cb',
      'https://user:pass@claude.ai/api/mcp/auth_callback',
      '',
      'not a url',
    ]) {
      expect(checkRedirectUrl(bad), bad).toBeNull()
    }
    expect(checkRedirectUrl(undefined)).toBeNull()
    expect(checkRedirectUrl(42)).toBeNull()
  })

  test('refuses a different origin or path than the registered uri', () => {
    expect(
      checkRedirectUrl('https://evil.example/api/mcp/auth_callback?code=a', CALLBACK)
    ).toBeNull()
    expect(
      checkRedirectUrl('https://claude.ai.evil.example/api/mcp/auth_callback', CALLBACK)
    ).toBeNull()
    expect(checkRedirectUrl('https://claude.ai:8443/api/mcp/auth_callback', CALLBACK)).toBeNull()
    expect(checkRedirectUrl('https://claude.ai/other?code=a', CALLBACK)).toBeNull()
  })

  test('refuses when the registered uri itself is not allowed', () => {
    expect(checkRedirectUrl(`${CALLBACK}?code=a`, 'javascript:alert(1)')).toBeNull()
  })
})

test('redirectHost shows only the host of an allowed uri', () => {
  expect(redirectHost(CALLBACK)).toBe('claude.ai')
  expect(redirectHost('http://localhost:3000/cb')).toBe('localhost:3000')
  expect(redirectHost('javascript:alert(1)')).toBeNull()
  expect(redirectHost(undefined)).toBeNull()
})

test('parseScopes splits, trims and dedupes', () => {
  expect(parseScopes('openid  email openid\tprofile ')).toEqual(['openid', 'email', 'profile'])
  expect(parseScopes('')).toEqual([])
  expect(parseScopes(undefined)).toEqual([])
  expect(parseScopes(Array.from({ length: 30 }, (_, i) => `s${i}`).join(' '))).toHaveLength(20)
})

test('scopeLabel names the standard scopes only', () => {
  expect(scopeLabel('email')).toBe('See your email address')
  expect(scopeLabel('finance:write')).toBeNull()
})

test('clientDisplayName strips control characters and caps length', () => {
  expect(clientDisplayName('Claude')).toBe('Claude')
  expect(clientDisplayName('  Cla\u0000ude\n ')).toBe('Claude')
  expect(clientDisplayName('')).toBe('An unnamed app')
  expect(clientDisplayName(null)).toBe('An unnamed app')
  expect(clientDisplayName('x'.repeat(200))).toHaveLength(80)
})

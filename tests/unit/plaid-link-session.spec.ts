import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  clearLinkSession,
  resumableSession,
  saveLinkSession,
  type LinkSession,
} from '../../lib/plaid/link-session'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
}

const BACK = '?oauth_state_id=7f3c'
const reconnect: LinkSession = { token: 'update-token', mode: 'reconnect', plaidItemId: 'amex' }

test('back from the bank, Reconnect resumes with its own token', () => {
  const storage = fakeStorage()
  saveLinkSession(storage, reconnect)
  expect(resumableSession(storage, BACK, 'reconnect', 'amex')).toEqual(reconnect)
  // Not another bank, another button, or Connect with a new-connection token.
  expect(resumableSession(storage, BACK, 'reconnect', 'cibc')).toBeNull()
  expect(resumableSession(storage, BACK, 'accounts', 'amex')).toBeNull()
  expect(resumableSession(storage, BACK, 'connect')).toBeNull()
})

test('nothing resumes on an ordinary visit, after it finished, or from bad data', () => {
  const storage = fakeStorage()
  saveLinkSession(storage, reconnect)
  expect(resumableSession(storage, '', 'reconnect', 'amex')).toBeNull()
  clearLinkSession(storage)
  expect(resumableSession(storage, BACK, 'reconnect', 'amex')).toBeNull()
  storage.data.set('plaid-link-session', '{nope')
  expect(resumableSession(storage, BACK, 'connect')).toBeNull()
})

test('Connect still resumes its own session', () => {
  const storage = fakeStorage()
  saveLinkSession(storage, { token: 't', mode: 'connect' })
  expect(resumableSession(storage, BACK, 'connect')).toMatchObject({ token: 't' })
})

test('every Plaid Link opener saves its session and passes the redirect back', () => {
  const launcher = readFileSync('components/finance/plaid-update-launcher.tsx', 'utf8')
  expect(launcher).toMatch(/usePlaidLink\(\{[^}]*receivedRedirectUri/)
  for (const [file, mode] of [
    ['components/finance/reconnect-button.tsx', 'reconnect'],
    ['components/settings/plaid-settings.tsx', 'accounts'],
  ]) {
    const src = readFileSync(file!, 'utf8')
    expect(src, file).toContain(`usePlaidUpdateSession(plaidItemId, '${mode}')`)
    expect(src, file).toContain('receivedRedirectUri={')
  }
})

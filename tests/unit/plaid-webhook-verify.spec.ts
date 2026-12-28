import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createKeyStore } from '../../lib/plaid/webhook-verify'

const KID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function store(fetchPem: (kid: string) => Promise<string>) {
  let now = Date.parse('2026-12-26T12:00:00Z')
  const calls: string[] = []
  const keys = createKeyStore(
    (kid) => {
      calls.push(kid)
      return fetchPem(kid)
    },
    () => now
  )
  return { keys, calls, wait: (ms: number) => (now += ms) }
}

test('a key id that is not a UUID never reaches Plaid', async () => {
  const { keys, calls } = store(async () => 'pem')
  await expect(keys.pemFor('../../made-up')).rejects.toThrow('malformed kid')
  expect(calls).toEqual([])
})

test('an id Plaid rejected is not looked up again for a while', async () => {
  const { keys, calls, wait } = store(() => Promise.reject(new Error('no such key')))
  await expect(keys.pemFor(KID(1))).rejects.toThrow('no such key')
  await expect(keys.pemFor(KID(1))).rejects.toThrow('recently failed')
  expect(calls).toHaveLength(1)
  wait(61_000)
  await expect(keys.pemFor(KID(1))).rejects.toThrow('no such key')
  expect(calls).toHaveLength(2)
})

test('random ids are capped per minute, and a cached key keeps working', async () => {
  const { keys, calls, wait } = store((kid) =>
    kid === KID(0) ? Promise.resolve('real') : Promise.reject(new Error('no such key'))
  )
  expect(await keys.pemFor(KID(0))).toBe('real')
  for (let i = 1; i <= 100; i++) await keys.pemFor(KID(i)).catch(() => {})
  expect(calls.length).toBeLessThanOrEqual(10)
  expect(await keys.pemFor(KID(0))).toBe('real')
  // The next minute has its own allowance.
  wait(61_000)
  const before = calls.length
  await keys.pemFor(KID(500)).catch(() => {})
  expect(calls).toHaveLength(before + 1)
})

test('the route turns away a request without a token before reading its body', () => {
  const src = readFileSync('app/api/plaid/webhook/route.ts', 'utf8')
  expect(src.indexOf('request.text()')).toBeGreaterThan(src.indexOf('Missing Plaid-Verification'))
})

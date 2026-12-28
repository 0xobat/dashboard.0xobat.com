import { randomBytes } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { decrypt, encrypt } from '../../lib/crypto'

// A made-up key per test; the real one is put back.
const savedKey = process.env.TOKEN_ENCRYPTION_KEY
test.beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('hex')
})
test.afterEach(() => {
  if (savedKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY
  else process.env.TOKEN_ENCRYPTION_KEY = savedKey
})

test('a token comes back as it was, and never encrypts the same way twice', () => {
  const token = 'access-sandbox-sample-é'
  const packed = encrypt(token)
  expect(packed).not.toContain('sample')
  expect(encrypt(token)).not.toBe(packed)
  expect(decrypt(packed)).toBe(token)
})

test('a changed or foreign token is refused, not decrypted to something else', () => {
  const [iv, tag, body] = encrypt('access-sandbox-sample').split(':') as [string, string, string]
  const flipped = Buffer.from(body, 'base64')
  flipped[0]! ^= 1
  expect(() => decrypt([iv, tag, flipped.toString('base64')].join(':'))).toThrow()
  expect(() => decrypt('access-sandbox-sample')).toThrow('Invalid encrypted data format')
  // The key was replaced since.
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('hex')
  expect(() => decrypt([iv, tag, body].join(':'))).toThrow()
})

test('a missing or malformed key stops the write', () => {
  for (const key of [undefined, '', 'abc', 'z'.repeat(64)]) {
    if (key === undefined) delete process.env.TOKEN_ENCRYPTION_KEY
    else process.env.TOKEN_ENCRYPTION_KEY = key
    expect(() => encrypt('x')).toThrow(/TOKEN_ENCRYPTION_KEY/)
  }
})

import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { revokeItem } from '../../lib/plaid/revoke'

// Shaped like the axios error the Plaid client throws.
const plaidError = (code: string) =>
  Object.assign(new Error('Request failed with status code 400'), {
    response: { data: { error_code: code } },
  })

const revoke = (remove: () => Promise<unknown>) =>
  revokeItem('encrypted', { decrypt: () => 't', remove })

test('a revoked Item, or one Plaid no longer has, may be deleted', async () => {
  expect(await revoke(async () => ({}))).toBe(true)
  for (const code of ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN']) {
    expect(await revoke(() => Promise.reject(plaidError(code))), code).toBe(true)
  }
})

test('a timeout or an outage keeps the token: the Item is still live at Plaid', async () => {
  for (const error of [
    new Error('timeout of 0ms exceeded'),
    plaidError('INTERNAL_SERVER_ERROR'),
    plaidError('RATE_LIMIT_EXCEEDED'),
  ]) {
    expect(await revoke(() => Promise.reject(error))).toBe(false)
  }
  const unreadable = () => {
    throw new Error('bad key')
  }
  expect(await revokeItem('encrypted', { decrypt: unreadable, remove: async () => ({}) })).toBe(
    false
  )
})

test('both places that delete a connection revoke it first', () => {
  for (const file of ['actions/finance/plaid.ts', 'app/api/plaid/exchange-token/route.ts']) {
    const src = readFileSync(file, 'utf8')
    const remove = src.indexOf('tx.plaidItem.delete(')
    expect(remove, file).toBeGreaterThan(-1)
    expect(src.slice(remove - 500, remove), file).toMatch(/if \(!\(await revokeItem\(/)
    expect(src, file).not.toContain('itemRemove(')
  }
})

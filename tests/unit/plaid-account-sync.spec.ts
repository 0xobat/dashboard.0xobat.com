import { test, expect } from '@playwright/test'
import { partitionPlaidAccounts } from '../../lib/plaid/account-sync'

const local = [
  { plaidAccountId: 'linked', isActive: true },
  { plaidAccountId: 'dropped-earlier', isActive: false },
  { plaidAccountId: 'gone-now', isActive: true },
]

test('a known Plaid account is never new, even when its link was inactive', () => {
  const got = partitionPlaidAccounts(local, ['linked', 'dropped-earlier', 'brand-new'])
  expect(got.newIds).toEqual(['brand-new'])
  expect(got.reactivate.map((a) => a.plaidAccountId)).toEqual(['dropped-earlier'])
  expect(got.removed.map((a) => a.plaidAccountId)).toEqual(['gone-now'])
})

test('nothing changes when Plaid lists exactly what is linked', () => {
  const got = partitionPlaidAccounts(local.slice(0, 1), ['linked'])
  expect(got).toEqual({ newIds: [], reactivate: [], removed: [] })
})

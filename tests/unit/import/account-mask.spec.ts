import { test, expect } from '@playwright/test'
import {
  maskMatch,
  monarchMaskCandidates,
  type AccountWithPlaid,
} from '../../../lib/import/accounts'
import type { SourceKeyInfo } from '../../../lib/import/sources'

// Made-up accounts, numbers and masks.
const account = (
  id: string,
  institution: string | null,
  mask: string,
  itemInstitution: string | null = null
): AccountWithPlaid =>
  ({
    id,
    institution,
    plaidAccounts: [{ mask, plaidItem: { institutionName: itemInstitution } }],
  }) as unknown as AccountWithPlaid

const wsKey: SourceKeyInfo = {
  source: 'wealthsimple',
  key: 'WS0001234',
  displayName: 'Chequing',
  accountNumber: 'WS0001234',
  institution: 'wealthsimple',
  kind: 'cash',
  balanceOnly: false,
}

test('mask match: a last four shared with another bank is not taken', () => {
  const cibc = account('acc-cibc', 'CIBC', '1234')
  expect(maskMatch(wsKey, [cibc], new Set())).toBeNull()
})

test('mask match: the same-bank account wins over another bank sharing the last four', () => {
  const cibc = account('acc-cibc', 'CIBC', '1234')
  const ws = account('acc-ws', 'Wealthsimple', '1234')
  expect(maskMatch(wsKey, [cibc, ws], new Set())?.id).toBe('acc-ws')
})

test('mask match: the Plaid item names the bank when the account does not', () => {
  const ws = account('acc-ws', null, '1234', 'Wealthsimple')
  const unknown = account('acc-x', null, '1234')
  expect(maskMatch(wsKey, [ws, unknown], new Set())?.id).toBe('acc-ws')
})

test('mask match: a claimed account is skipped', () => {
  const ws = account('acc-ws', 'Wealthsimple', '1234')
  expect(maskMatch(wsKey, [ws], new Set(['acc-ws']))).toBeNull()
})

test('Monarch mask: a name that names its bank only matches that bank', () => {
  const cibc = account('acc-cibc', 'CIBC', '1234')
  const ws = account('acc-ws', null, '1234', 'Wealthsimple')
  const ids = (name: string) => monarchMaskCandidates(name, [cibc, ws]).map((a) => a.id)
  expect(ids('Wealthsimple Chequing (0001234)')).toEqual(['acc-ws'])
  expect(ids('CIBC Smart Account 5551234')).toEqual(['acc-cibc'])
  // No bank in the name: both stay candidates for the row-overlap tie-break.
  expect(ids('Chequing 0001234')).toEqual(['acc-cibc', 'acc-ws'])
})

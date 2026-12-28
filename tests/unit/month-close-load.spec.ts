import { test, expect } from '@playwright/test'
import type { Prisma } from '@prisma/client'
import { readMonthClose } from '../../lib/finance/month-close-load'
import { stubPrisma } from './stub-prisma'

const NOW = new Date('2027-01-01T15:00:00Z')

// The exchange-rate loader reads the shared client; every account here is CAD.
test.beforeEach(() => {
  stubPrisma({
    account: { value: { findMany: async () => [] } },
    fxRate: { value: { findMany: async () => [] } },
  })
})

/** One cash account fed by two banks, each with a balance and the time it is from. */
function twoBanks(updated: { a: string; b: string }) {
  const item = (id: string) => ({
    id,
    institutionName: `Bank ${id}`,
    status: 'ACTIVE',
    lastSyncedAt: NOW,
  })
  const link = (plaidItemId: string, balanceCurrent: number, at: string) => ({
    plaidItemId,
    type: 'depository',
    balanceCurrent,
    balanceLastUpdated: new Date(at),
  })
  return {
    monthlyReview: { findUnique: async () => null },
    // No settings row: the default time zone.
    settings: { findUnique: async () => null },
    plaidItem: { findMany: async () => [item('A'), item('B')] },
    account: {
      findMany: async () => [
        {
          id: 'joint',
          name: 'Joint',
          type: 'CASH',
          currency: 'CAD',
          isActive: true,
          closedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          plaidAccounts: [link('A', 100, updated.a), link('B', 500, updated.b)],
        },
      ],
    },
    nWSnapshot: { findMany: async () => [] },
    accountBalanceDay: { findMany: async () => [] },
  } as unknown as Prisma.TransactionClient
}

test('a stalled bank blocks the close of an account another bank also feeds', async () => {
  const db = twoBanks({ a: '2027-01-01T12:00:00Z', b: '2026-12-10T12:00:00Z' })
  const close = await readMonthClose(db, 'u1', '2026-12', NOW)
  expect(close.writes).toEqual([])
  // Only the bank that is behind is asked to sync.
  expect(close.blockers).toEqual([{ kind: 'not-synced', id: 'B', name: 'Bank B' }])
})

test('both banks updated since the month ended: the sum closes the month', async () => {
  const db = twoBanks({ a: '2027-01-01T12:00:00Z', b: '2027-01-01T09:00:00Z' })
  const close = await readMonthClose(db, 'u1', '2026-12', NOW)
  expect(close.blockers).toEqual([])
  expect(close.writes).toMatchObject([{ accountId: 'joint', balance: 600 }])
})

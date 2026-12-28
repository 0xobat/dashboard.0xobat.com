import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { stubPrisma } from './stub-prisma'
import { listApiAccounts, loadAccounts, loadLiveNetWorth } from '../../lib/finance/accounts'
import { loadNetWorth } from '../../lib/finance/net-worth'
import { loadPersonalRunway } from '../../lib/finance/personal-runway'
import { listGoalViews } from '../../lib/finance/goals'

/**
 * One balance per account for Accounts, net worth, goals and Runway, run
 * against a stand-in for the database. Figures are made up.
 */

interface FakeAccount {
  id: string
  name: string
  type: string
  isActive?: boolean
  closedAt?: Date | null
  /** Newest first. */
  snapshots: { month: string; balance: number }[]
  plaid?: { balance: number; type: string }[]
  itemStatus?: string
}

const dec = (n: number) => new Prisma.Decimal(n)

/** Replaces the client's tables with reads over `accounts`; anything else throws. */
function useAccountsTable(accounts: FakeAccount[]) {
  const rows = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    subtype: null,
    role: 'SPENDING',
    institution: null,
    currency: 'CAD',
    isActive: a.isActive ?? true,
    closedAt: a.closedAt ?? null,
    tracksCashflow: true,
    countsAsRunway: true,
    all: a,
  }))
  const table = (value: Record<string, unknown>) => ({ configurable: true, value })
  stubPrisma({
    account: table({
      findMany: async (args: {
        where: { isActive?: boolean; type?: { in: string[] }; currency?: unknown }
        include?: { plaidAccounts?: { take?: number } }
      }) =>
        // The exchange-rate loader asks for foreign currencies; every account here is CAD.
        (args.where.currency ? [] : rows)
          .filter((r) => args.where.isActive === undefined || r.isActive === args.where.isActive)
          .filter((r) => !args.where.type || args.where.type.in.includes(r.type))
          .map(({ all, ...r }) => ({
            ...r,
            snapshots: all.snapshots.slice(0, 1).map((s) => ({ ...s, balance: dec(s.balance) })),
            plaidAccounts: (all.plaid ?? [])
              .slice(0, args.include?.plaidAccounts?.take)
              .map((p, i) => ({
                id: `${r.id}-${i}`,
                type: p.type,
                balanceCurrent: dec(p.balance),
                balanceLastUpdated: new Date('2026-12-20T12:00:00Z'),
              })),
          })),
    }),
    plaidAccount: table({
      findMany: async () =>
        accounts
          .filter((a) => (a.itemStatus ?? 'ACTIVE') === 'ACTIVE')
          .flatMap((a) =>
            (a.plaid ?? []).map((p) => ({
              accountId: a.id,
              type: p.type,
              balanceCurrent: dec(p.balance),
            }))
          ),
    }),
    nWSnapshot: table({
      findMany: async (args: { distinct?: string[] }) =>
        accounts.flatMap((a) =>
          (args.distinct ? a.snapshots.slice(0, 1) : a.snapshots).map((s) => ({
            accountId: a.id,
            month: s.month,
            balance: dec(s.balance),
            account: {
              type: a.type,
              currency: 'CAD',
              isActive: a.isActive ?? true,
              closedAt: a.closedAt ?? null,
            },
          }))
        ),
    }),
    plaidItem: table({ findMany: async () => [] }),
    // Runway's fixed costs read the budget categories; there are none here.
    transaction: table({ findMany: async () => [], groupBy: async () => [] }),
    categoryGroup: table({ findMany: async () => [] }),
    category: table({ findMany: async () => [] }),
    settings: table({ findUnique: async () => null }),
    businessSnapshot: table({ findFirst: async () => null }),
    goal: table({
      findMany: async () => [
        {
          id: 'g1',
          title: 'Cottage',
          kind: 'SAVINGS',
          priority: 0,
          scope: 'LINKED',
          horizon: 'YEAR',
          status: 'NOT_STARTED',
          targetValue: dec(40000),
          targetDate: null,
          accounts: [{ account: { id: 'manual', name: 'Cottage fund', type: 'CASH' } }],
          progress: [],
        },
      ],
    }),
  })
}

// These specs replace tables on the one shared client, so they take turns.
test.describe.configure({ mode: 'default' })

const CHEQUING: FakeAccount = {
  id: 'chq',
  name: 'Chequing',
  type: 'CASH',
  // December was saved without the manual account.
  snapshots: [
    { month: '2026-12', balance: 5000 },
    { month: '2026-11', balance: 4000 },
  ],
}
const MANUAL: FakeAccount = {
  id: 'manual',
  name: 'Cottage fund',
  type: 'CASH',
  snapshots: [{ month: '2026-11', balance: 20000 }],
}

test('an account missing from the newest snapshot month keeps its own latest balance', async () => {
  useAccountsTable([CHEQUING, MANUAL])
  const live = await loadLiveNetWorth('u1')
  expect(live.total).toBe(25000)
  // What a savings goal linked to the manual account reads.
  expect(live.allBalances.get('manual')).toBe(20000)
  expect((await listGoalViews('u1'))[0]).toMatchObject({
    current: 20000,
    progress: { pct: 50 },
  })
  const listed = await listApiAccounts('u1')
  expect(listed.find((a) => a.id === 'manual')).toMatchObject({ balance: 20000, balanceCad: 20000 })
  const runway = await loadPersonalRunway('u1')
  expect(runway.runwayCash).toBe(25000)
})

const JANUARY = new Date('2027-01-05T15:00:00Z')

test('a month-end that is only partly entered does not read as a gain', async () => {
  // The review of December has chequing so far, not the manual account.
  useAccountsTable([CHEQUING, MANUAL])
  expect(await loadNetWorth('u1', JANUARY)).toMatchObject({
    month: '2027-01',
    total: 25000,
    previousMonth: '2026-12',
    previousTotal: 25000,
    changeAmount: 0,
    changePercent: 0,
  })
})

test('a partly entered month-end carries debts too, but no hidden or closed account', async () => {
  useAccountsTable([
    CHEQUING,
    { ...MANUAL, id: 'loan', type: 'DEBT', snapshots: [{ month: '2026-10', balance: 3000 }] },
    { ...MANUAL, id: 'hidden', isActive: false },
    { ...MANUAL, id: 'closed', isActive: false, closedAt: new Date('2026-11-30T00:00:00Z') },
  ])
  expect(await loadNetWorth('u1', JANUARY)).toMatchObject({
    total: 2000,
    previousTotal: 2000,
    changeAmount: 0,
  })
})

test('a connection that needs reconnecting shows one balance everywhere', async () => {
  useAccountsTable([
    {
      ...CHEQUING,
      snapshots: [{ month: '2026-11', balance: 4000 }],
      plaid: [{ balance: 1500, type: 'depository' }],
      itemStatus: 'REAUTH_REQUIRED',
    },
  ])
  expect((await loadLiveNetWorth('u1')).total).toBe(1500)
  const runway = await loadPersonalRunway('u1')
  expect(runway.accounts[0]).toMatchObject({ balance: 1500, source: 'live' })
  expect(runway.chequing.balance).toBe(1500)
})

test('two bank accounts linked to one account are added on every screen', async () => {
  useAccountsTable([
    {
      ...CHEQUING,
      plaid: [
        { balance: 1000, type: 'depository' },
        { balance: 500, type: 'depository' },
      ],
    },
  ])
  expect((await loadLiveNetWorth('u1')).total).toBe(1500)
  expect((await listApiAccounts('u1'))[0]!.balance).toBe(1500)
  expect((await loadPersonalRunway('u1')).runwayCash).toBe(1500)
})

test('a deactivated account still feeds its goal; a closed one no longer does', async () => {
  useAccountsTable([
    CHEQUING,
    { ...MANUAL, id: 'hidden', isActive: false },
    { ...MANUAL, id: 'closed', isActive: false, closedAt: new Date('2026-01-15T00:00:00Z') },
  ])
  const live = await loadLiveNetWorth('u1')
  expect(live.total).toBe(5000)
  expect(live.allBalances.get('hidden')).toBe(20000)
  expect(live.allBalances.has('closed')).toBe(false)
})

test('accounts carry their recorded balance as a plain number for the browser', async () => {
  useAccountsTable([MANUAL])
  const [account] = await loadAccounts('u1')
  expect(account!.recordedBalance).toBe(20000)
  expect(account).not.toHaveProperty('snapshots')
})

test('no screen looks a balance up in one snapshot month only', () => {
  for (const file of [
    'lib/finance/accounts.ts',
    'lib/finance/net-worth.ts',
    'components/finance/net-worth-tracker.tsx',
    'components/dashboard/net-worth-widget.tsx',
  ]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/snapshots\??\.find\(/)
  }
  // Saving a balance refreshes the accounts, which carry the recorded one
  // (BALANCE_KEYS, pinned in report-queries.spec.ts).
  for (const file of [
    'components/finance/balance-editor.tsx',
    'components/review/review-steps.tsx',
    'hooks/use-monthly-review.ts',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toContain('invalidateBalances(')
  }
})

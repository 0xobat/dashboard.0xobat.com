import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import { stubPrisma } from './stub-prisma'
import { loadPersonalRunway } from '../../lib/finance/personal-runway'
import { RUNWAY_BLOCKERS, runwayBlocker } from '../../lib/finance/runway-blocker'
import { completeMonthsBefore } from '../../lib/finance/runway'

/**
 * Why runway has no answer, run against a stand-in for the database. Figures
 * are made up.
 */

test.describe.configure({ mode: 'default' })

const dec = (n: number) => new Prisma.Decimal(n)

interface FakeAccount {
  id: string
  name: string
  type: 'CASH' | 'INVESTMENT' | 'DEBT'
  balance: number | null
  countsAsRunway?: boolean
}

interface FakeRow {
  amount: number
  category: { id: string; name: string } | null
}

const LAST_MONTH = completeMonthsBefore(new Date(), 1, 'America/Toronto')[0]!

function useTables(accounts: FakeAccount[], rows: FakeRow[] = [], fixedIds: string[] = []) {
  const table = (value: Record<string, unknown>) => ({ value })
  const date = new Date(`${LAST_MONTH}-15T00:00:00Z`)
  stubPrisma({
    account: table({
      findMany: async (args: { where: { currency?: unknown } }) =>
        args.where.currency
          ? []
          : accounts.map((a) => ({
              id: a.id,
              name: a.name,
              type: a.type,
              subtype: null,
              role: 'SPENDING',
              institution: null,
              currency: 'CAD',
              isActive: true,
              closedAt: null,
              tracksCashflow: true,
              countsAsRunway: a.countsAsRunway ?? true,
              snapshots: a.balance === null ? [] : [{ month: LAST_MONTH, balance: dec(a.balance) }],
              plaidAccounts: [],
            })),
    }),
    plaidAccount: table({ findMany: async () => [] }),
    nWSnapshot: table({ findMany: async () => [] }),
    plaidItem: table({ findMany: async () => [] }),
    transaction: table({
      // The fixed-cost rows name their category; the "any row at all" check does not.
      findMany: async (args: { select: { category?: unknown }; take?: number }) =>
        args.select.category
          ? rows
              .filter((r) => r.category)
              .map((r) => ({
                date,
                accountId: accounts[0]?.id ?? 'a',
                ...r,
                amount: dec(r.amount),
              }))
          : rows.slice(0, args.take).map((_, i) => ({ id: `t${i}` })),
      groupBy: async () => [],
    }),
    categoryGroup: table({ findMany: async () => [] }),
    category: table({
      findMany: async () =>
        fixedIds.map((id, i) => ({
          id,
          name: id,
          type: 'FIXED',
          groupId: null,
          variability: 'FIXED',
          bucket: null,
          rollover: false,
          excludeFromBudget: false,
          sortOrder: i,
          isActive: true,
        })),
    }),
    settings: table({ findUnique: async () => null }),
  })
}

const CHEQUING: FakeAccount = { id: 'chq', name: 'Chequing', type: 'CASH', balance: 6000 }
const RENT: FakeRow = { amount: -1000, category: { id: 'rent', name: 'Rent' } }

test('a new hub says there is no finished month yet, not that categories are wrong', async () => {
  useTables([CHEQUING])
  const view = await loadPersonalRunway('u1')
  expect(view.runway.months).toBeNull()
  expect(view.blocker).toBe('no-transactions')
  expect(RUNWAY_BLOCKERS[view.blocker!].href).not.toBe('/settings/categories')
})

test('finished months with no fixed costs point at the categories', async () => {
  useTables([CHEQUING], [{ amount: -40, category: { id: 'food', name: 'Food' } }])
  const view = await loadPersonalRunway('u1')
  expect(view.fixedMonths).toEqual([])
  expect(view.blocker).toBe('no-fixed-costs')
  expect(RUNWAY_BLOCKERS[view.blocker!].href).toBe('/settings/categories')
})

test('rows with no category still count as a finished month', async () => {
  useTables([CHEQUING], [{ amount: -40, category: null }])
  expect((await loadPersonalRunway('u1')).blocker).toBe('no-fixed-costs')
})

test('runway accounts with no balance give no answer, not zero months', async () => {
  useTables([{ ...CHEQUING, balance: null }], [RENT], ['rent'])
  const view = await loadPersonalRunway('u1')
  expect(view.runway).toEqual({ months: null, avgFixed: 1000 })
  expect(view.blocker).toBe('no-balances')
  expect(view.noBalance).toEqual(['Chequing'])
  expect(view.guardrails.find((g) => g.key === 'runway')!.pass).toBeNull()
  expect(RUNWAY_BLOCKERS['no-balances']).toMatchObject({
    action: 'Enter balances',
    href: '/accounts',
  })
})

test('an account with no balance is left out of the sum and named', async () => {
  useTables(
    [CHEQUING, { id: 'sav', name: 'Savings', type: 'CASH', balance: null }],
    [RENT],
    ['rent']
  )
  const view = await loadPersonalRunway('u1')
  expect(view.runwayCash).toBe(6000)
  expect(view.runway.months).toBe(6)
  expect(view.blocker).toBeNull()
  expect(view.noBalance).toEqual(['Savings'])
})

test('no account marked as runway asks for one', async () => {
  useTables([{ ...CHEQUING, countsAsRunway: false }], [RENT], ['rent'])
  const view = await loadPersonalRunway('u1')
  expect(view.blocker).toBe('no-accounts')
  expect(view.noBalance).toEqual([])
})

test('the line of credit check is left out when there is no debt account', async () => {
  useTables([CHEQUING], [RENT], ['rent'])
  const none = await loadPersonalRunway('u1')
  expect(none.hasDebtAccount).toBe(false)
  expect(none.guardrails.map((g) => g.key)).toEqual(['runway', 'chequing'])

  useTables(
    [CHEQUING, { id: 'loc', name: 'Line of credit', type: 'DEBT', balance: 250 }],
    [RENT],
    ['rent']
  )
  const owing = await loadPersonalRunway('u1')
  expect(owing.hasDebtAccount).toBe(true)
  expect(owing.guardrails.find((g) => g.key === 'credit')).toMatchObject({
    pass: false,
    value: 250,
  })
})

test('the first thing missing is the one named', () => {
  const ready = { hasCompleteMonth: true, avgFixed: 1000, flagged: [500] }
  expect(runwayBlocker(ready)).toBeNull()
  expect(runwayBlocker({ ...ready, hasCompleteMonth: false, avgFixed: 0, flagged: [] })).toBe(
    'no-transactions'
  )
  expect(runwayBlocker({ ...ready, avgFixed: 0, flagged: [] })).toBe('no-fixed-costs')
  expect(runwayBlocker({ ...ready, flagged: [] })).toBe('no-accounts')
  expect(runwayBlocker({ ...ready, flagged: [null, null] })).toBe('no-balances')
  expect(runwayBlocker({ ...ready, flagged: [null, 0] })).toBeNull()
  // Every cause has its own words and one next action.
  const short = Object.values(RUNWAY_BLOCKERS).map((b) => b.short)
  expect(new Set(short).size).toBe(4)
  for (const b of Object.values(RUNWAY_BLOCKERS)) expect(b.href).toMatch(/^[/#]/)
})

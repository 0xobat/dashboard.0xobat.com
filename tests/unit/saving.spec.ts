import { test, expect } from '@playwright/test'
import type { AccountRole } from '@prisma/client'
import {
  investmentDepositsByAccount,
  investmentGrowth,
  marketGrowth,
  savingFlowRows,
  savingFlows,
  savingTotals,
  toSavingRows,
  type SavingRow,
} from '../../lib/finance/saving'

const row = (
  date: string,
  accountId: string,
  amount: number,
  categoryType: SavingRow['categoryType'],
  isTransfer = false
): SavingRow => ({
  date: new Date(`${date}T00:00:00Z`),
  accountId,
  amount,
  categoryId: categoryType ? `cat-${categoryType}` : null,
  categoryType,
  isTransfer,
})

const roles = new Map<string, AccountRole>([
  ['chq', 'SPENDING'],
  ['card', 'SPENDING'],
  ['loc', 'SPENDING'],
  ['trip', 'SAVINGS'],
  ['tfsa', 'INVESTMENT'],
  ['rrsp', 'INVESTMENT'],
])

test('a transfer from chequing to savings is saved, not spent', () => {
  const rows = [
    row('2026-03-01', 'chq', 4000, 'INCOME'),
    row('2026-03-02', 'chq', -1000, 'FIXED'),
    row('2026-03-05', 'chq', -500, 'TRANSFER', true),
    row('2026-03-05', 'trip', 500, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-03'])
  expect(m).toEqual({
    month: '2026-03',
    income: 4000,
    spending: 1000,
    savingsRate: 75,
    saved: 500,
    invested: 0,
    withdrawnFromSavings: 0,
    withdrawnFromInvestments: 0,
  })
})

test('a paycheque straight into a savings account is income and saved', () => {
  const [m] = savingFlows([row('2026-03-15', 'trip', 1200, 'INCOME')], roles, ['2026-03'])
  expect(m!.income).toBe(1200)
  expect(m!.saved).toBe(1200)
})

test('spending from savings is a withdrawal, and saved goes negative', () => {
  const rows = [
    row('2026-04-03', 'trip', -800, 'PERSONAL'),
    row('2026-04-10', 'trip', -200, 'TRANSFER', true),
    row('2026-04-10', 'chq', 200, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-04'])
  expect(m!.saved).toBe(-1000)
  expect(m!.withdrawnFromSavings).toBe(1000)
  expect(m!.spending).toBe(800)
})

test('savings to investments nets to zero overall but moves between buckets', () => {
  const rows = [
    row('2026-05-01', 'trip', -1000, 'TRANSFER', true),
    row('2026-05-02', 'tfsa', 1000, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-05'])
  expect(m!.saved).toBe(-1000)
  expect(m!.invested).toBe(1000)
  expect(m!.saved + m!.invested).toBe(0)
  expect(m!.withdrawnFromSavings).toBe(1000)
  expect(m!.withdrawnFromInvestments).toBe(0)
})

test('paying down a card or line of credit is never saving', () => {
  const rows = [
    row('2026-05-01', 'chq', -900, 'TRANSFER', true),
    row('2026-05-01', 'card', 900, 'TRANSFER', true),
    row('2026-05-03', 'chq', -2000, 'TRANSFER', true),
    row('2026-05-03', 'loc', 2000, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-05'])
  expect(m!.saved).toBe(0)
  expect(m!.invested).toBe(0)
})

test('a contribution to an investment account with no ledger counts from the chequing side', () => {
  const rows = [
    row('2026-06-01', 'chq', -750, 'INVESTMENT'),
    row('2026-06-20', 'chq', 300, 'INVESTMENT'),
  ]
  const [m] = savingFlows(rows, roles, ['2026-06'])
  expect(m!.invested).toBe(450)
  expect(m!.withdrawnFromInvestments).toBe(300)
  // Investing is neither income nor spending.
  expect(m!.income).toBe(0)
  expect(m!.spending).toBe(0)
  expect(m!.savingsRate).toBeNull()
})

test('a contribution paired with the investment account row counts once', () => {
  const rows = [
    row('2026-06-01', 'chq', -750, 'INVESTMENT'),
    row('2026-06-03', 'tfsa', 750, 'INVESTMENT'),
  ]
  const [m] = savingFlows(rows, roles, ['2026-06'])
  expect(m!.invested).toBe(750)
  const flows = savingFlowRows(rows, roles)
  expect(flows).toEqual([
    { month: '2026-06', bucket: 'INVESTMENT', accountId: 'tfsa', amount: 750 },
  ])
})

test('pairing needs the dates within three days', () => {
  const rows = [
    row('2026-06-01', 'chq', -750, 'INVESTMENT'),
    row('2026-06-09', 'tfsa', 750, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-06'])
  expect(m!.invested).toBe(1500)
})

test('each ledger row pairs with one inferred row only', () => {
  const rows = [
    row('2026-06-01', 'chq', -100, 'INVESTMENT'),
    row('2026-06-01', 'chq', -100, 'INVESTMENT'),
    row('2026-06-01', 'tfsa', 100, 'TRANSFER', true),
  ]
  const [m] = savingFlows(rows, roles, ['2026-06'])
  expect(m!.invested).toBe(200)
})

test('months come back in the order asked, empty ones zeroed', () => {
  const rows = [row('2026-02-01', 'chq', 1000, 'INCOME'), row('2026-02-02', 'trip', 100, null)]
  const out = savingFlows(rows, roles, ['2026-03', '2026-02'])
  expect(out.map((m) => m.month)).toEqual(['2026-03', '2026-02'])
  expect(out[0]).toMatchObject({ income: 0, spending: 0, savingsRate: null, saved: 0 })
  expect(out[1]).toMatchObject({ income: 1100, saved: 100 })
})

test('accounts with no role are spending accounts', () => {
  const [m] = savingFlows([row('2026-02-02', 'unknown', 100, 'TRANSFER', true)], roles, ['2026-02'])
  expect(m!.saved).toBe(0)
})

test('the savings rate over months is summed then divided, never averaged', () => {
  const rows = [
    // 90% kept on a small month, 10% on a big one.
    row('2026-01-01', 'chq', 1000, 'INCOME'),
    row('2026-01-02', 'chq', -100, 'PERSONAL'),
    row('2026-02-01', 'chq', 9000, 'INCOME'),
    row('2026-02-02', 'chq', -8100, 'PERSONAL'),
  ]
  const months = savingFlows(rows, roles, ['2026-01', '2026-02'])
  expect(months[0]!.savingsRate).toBeCloseTo(90)
  expect(months[1]!.savingsRate).toBeCloseTo(10)
  const t = savingTotals(months)
  expect(t.savingsRate).toBeCloseTo(18) // (10000 − 8200) ÷ 10000, not (90 + 10) ÷ 2
  expect(t.income).toBe(10000)
  expect(t.spending).toBe(8200)
})

test('a month that spends more than it earns has a negative rate; no income is null', () => {
  const rows = [
    row('2026-01-01', 'chq', 1000, 'INCOME'),
    row('2026-01-02', 'chq', -1500, 'PERSONAL'),
    row('2026-02-02', 'chq', -50, 'PERSONAL'),
  ]
  const [jan, feb] = savingFlows(rows, roles, ['2026-01', '2026-02'])
  expect(jan!.savingsRate).toBeCloseTo(-50)
  expect(feb!.savingsRate).toBeNull()
})

const balances = new Map([
  [
    'tfsa',
    new Map([
      ['2026-01', 10000],
      ['2026-02', 10800],
      ['2026-03', 10700],
    ]),
  ],
  [
    'rrsp',
    new Map([
      ['2026-01', 5000],
      ['2026-03', 5600],
    ]),
  ],
])

test('market growth is the balance change less net deposits', () => {
  const flows = savingFlowRows(
    [
      row('2026-02-01', 'tfsa', 500, 'TRANSFER', true),
      row('2026-03-01', 'tfsa', 200, 'TRANSFER', true),
      row('2026-03-10', 'tfsa', -100, 'TRANSFER', true),
    ],
    roles
  )
  const deposits = investmentDepositsByAccount(flows)
  expect(marketGrowth('tfsa', balances, deposits, ['2026-02', '2026-03'])).toEqual([300, -200])
})

test('market growth is null when either snapshot is missing', () => {
  const deposits = new Map<string, Map<string, number>>()
  expect(marketGrowth('rrsp', balances, deposits, ['2026-02', '2026-03'])).toEqual([null, null])
  expect(marketGrowth('nope', balances, deposits, ['2026-02'])).toEqual([null])
})

test('window growth compares the combined balance change against everything invested', () => {
  const g = investmentGrowth(700, ['tfsa', 'rrsp'], balances, ['2026-02', '2026-03'])
  // tfsa +700, rrsp +600 from Jan to Mar.
  expect(g).toEqual({ deposits: 700, balanceChange: 1300, growth: 600 })
})

test('window growth is null when a snapshot is missing mid-history', () => {
  const g = investmentGrowth(0, ['rrsp'], balances, ['2026-02'])
  expect(g.balanceChange).toBeNull()
  expect(g.growth).toBeNull()
})

test('an account opened in the window starts at zero; a closed one ends at zero', () => {
  const b = new Map([
    ['new', new Map([['2026-03', 1000]])],
    ['old', new Map([['2026-01', 400]])],
  ])
  const g = investmentGrowth(
    1000,
    ['new', 'old'],
    b,
    ['2026-02', '2026-03'],
    new Map([['old', '2026-02']])
  )
  expect(g).toEqual({ deposits: 1000, balanceChange: 600, growth: -400 })
})

test('closing an account is not a loss: it is measured up to its closing month', () => {
  const b = new Map([
    [
      'tfsa',
      new Map([
        ['2025-12', 10000],
        ['2026-10', 10400],
        // Saved before the account was closed as of October: counts nowhere.
        ['2026-11', 10900],
      ]),
    ],
  ])
  const closed = new Map([['tfsa', '2026-10']])
  const window = (from: number) =>
    Array.from({ length: 12 - from }, (_, i) => `2026-${String(from + i).padStart(2, '0')}`)
  // Growth to October only.
  expect(investmentGrowth(0, ['tfsa'], b, window(1), closed)).toEqual({
    deposits: 0,
    balanceChange: 400,
    growth: 400,
  })
  // The window starts at or after the close: nothing left to measure.
  expect(investmentGrowth(0, ['tfsa'], b, ['2026-11'], closed).growth).toBe(0)
  expect(investmentGrowth(0, ['tfsa'], b, ['2026-12'], closed).growth).toBe(0)
})

test('money its ledger shows leaving after the close is a withdrawal, not growth', () => {
  const rows = [row('2026-03-04', 'tfsa', -400, 'TRANSFER', true)]
  const b = new Map([
    [
      'tfsa',
      new Map([
        ['2026-01', 400],
        ['2026-02', 400],
      ]),
    ],
  ])
  const months = ['2026-02', '2026-03']
  const invested = savingTotals(savingFlows(rows, roles, months)).invested
  expect(
    investmentGrowth(
      invested,
      ['tfsa'],
      b,
      months,
      new Map([['tfsa', '2026-02']]),
      savingFlowRows(rows, roles)
    )
  ).toEqual({ deposits: -400, balanceChange: -400, growth: 0 })
})

test('deposits are converted to the base currency before growth subtracts them', () => {
  // Made-up rate: 1 USD = 1.4 CAD.
  const rates = { USD: [{ month: '2026-04', rate: 1.4 }] }
  const rows = toSavingRows(
    [
      {
        date: new Date('2026-04-10T00:00:00Z'),
        accountId: 'us-brokerage',
        amount: 100,
        categoryId: null,
        isTransfer: true,
        category: null,
      },
    ],
    new Map([['us-brokerage', 'USD']]),
    rates
  )
  expect(rows[0]!.amount).toBeCloseTo(140)
  const invested = savingFlows(rows, new Map([['us-brokerage', 'INVESTMENT']]), ['2026-04'])[0]!
    .invested
  // Balances are CAD: 1400 → 1540 is the USD 100 deposit and no market gain.
  const balances = new Map([
    [
      'us-brokerage',
      new Map([
        ['2026-03', 1400],
        ['2026-04', 1540],
      ]),
    ],
  ])
  const g = investmentGrowth(invested, ['us-brokerage'], balances, ['2026-04'])
  expect(g.growth).toBeCloseTo(0)
})

import type { AccountRole, CategoryType, Prisma } from '@prisma/client'
import { cashflowByMonth, savingsRateOf, type CashflowRow } from './cashflow'
import { BASE_CURRENCY, convertWithRates, type FxRates } from './currency'

/**
 * Saving and investing by month. Pure, pinned by tests/unit/saving.spec.ts.
 *
 * An account's role (SPENDING, SAVINGS, INVESTMENT) says what money in it is
 * for. Money arriving in a SAVINGS or INVESTMENT account, from a spending
 * account or from outside (a paycheque paid straight into it, interest), is a
 * deposit; money leaving it, to a spending account or out as a purchase, is a
 * withdrawal. Saved and invested are the net of the two, so they go negative
 * in a month that drew down more than it put away.
 *
 * Each row counts in its own account's bucket. A move between two
 * saving accounts therefore leaves "saved + invested" unchanged while moving
 * money from one bucket to the other. Paying down a card or loan is a
 * transfer between spending accounts and never counts.
 *
 * Some investment accounts have no ledger of their own: the only trace of a
 * contribution is the spending-side row filed under an INVESTMENT category.
 * Such a row counts as invested (money out) or withdrawn from investments
 * (money in), unless it pairs with a row in a saving account's own ledger
 * (same amount, opposite sign, within PAIR_DAYS days), which already counts.
 *
 * Income, spending and the savings rate follow Reports cash flow
 * (lib/finance/cashflow.ts): transfers and INVESTMENT rows are neither, and
 * the rate is (income − spending) ÷ income as a percent, null when income is
 * zero or less. Over several months the rate is summed then divided, never an
 * average of monthly rates.
 *
 * Callers pass countedInReports, non-excluded rows, transfers included, in
 * the base currency (toSavingRows), the same currency as the month-end
 * balances that market growth subtracts deposits from.
 */

export interface SavingRow extends CashflowRow {
  accountId: string
}

export interface SavingMonth {
  month: string
  income: number
  /** Spent, positive. */
  spending: number
  /** Percent of income kept. Null when income is zero or less. */
  savingsRate: number | null
  /** Net deposits into SAVINGS accounts; negative when more was withdrawn. */
  saved: number
  /** Net deposits into INVESTMENT accounts; negative when more was withdrawn. */
  invested: number
  /** Money out of SAVINGS accounts, positive. */
  withdrawnFromSavings: number
  /** Money out of INVESTMENT accounts, positive. */
  withdrawnFromInvestments: number
}

export const PAIR_DAYS = 3

/** A transaction as loaded for saving and investing, in its account's currency. */
export interface SavingTxn {
  date: Date
  accountId: string
  amount: Prisma.Decimal | number
  categoryId: string | null
  isTransfer: boolean
  category: { type: CategoryType } | null
}

/**
 * Transactions as SavingRows in the base currency: each amount converted from
 * its account's currency at its month's rate, the same rates the balances use.
 */
export function toSavingRows(
  txns: readonly SavingTxn[],
  currencyOf: ReadonlyMap<string, string | null>,
  rates: FxRates
): SavingRow[] {
  return txns.map((t) => ({
    date: t.date,
    accountId: t.accountId,
    amount: convertWithRates(
      Number(t.amount),
      currencyOf.get(t.accountId) ?? BASE_CURRENCY,
      BASE_CURRENCY,
      rates,
      t.date.toISOString().slice(0, 7)
    ),
    categoryId: t.categoryId,
    categoryType: t.category?.type ?? null,
    isTransfer: t.isTransfer,
  }))
}

type Bucket = 'SAVINGS' | 'INVESTMENT'

/** One signed movement in a bucket: positive is a deposit, negative a withdrawal. */
export interface SavingFlow {
  month: string
  bucket: Bucket
  /** The saving account it moved in, or null when the account has no ledger here. */
  accountId: string | null
  amount: number
}

const round2 = (n: number) => Math.round(n * 100) / 100
const monthOf = (d: Date) => d.toISOString().slice(0, 7)
const DAY_MS = 86_400_000

const roleOf = (roles: ReadonlyMap<string, AccountRole>, id: string): AccountRole =>
  roles.get(id) ?? 'SPENDING'

/**
 * Every deposit and withdrawal in the rows, in row order. Rows outside the
 * months a caller reports still help pair the rows inside them.
 */
export function savingFlowRows(
  rows: readonly SavingRow[],
  roles: ReadonlyMap<string, AccountRole>
): SavingFlow[] {
  // Rows filed under an INVESTMENT category outside an investment account's own ledger.
  const inferred = rows
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        r.categoryType === 'INVESTMENT' &&
        r.amount !== 0 &&
        roleOf(roles, r.accountId) !== 'INVESTMENT'
    )
  // Rows in a saving account's own ledger that may be the other half of one.
  const ledger = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.amount !== 0 && roleOf(roles, r.accountId) !== 'SPENDING')

  const candidates: { a: number; b: number; days: number }[] = []
  for (const { r: a, i } of inferred) {
    for (const { r: b, i: j } of ledger) {
      if (a.accountId === b.accountId) continue
      if (Math.sign(a.amount) === Math.sign(b.amount)) continue
      if (Math.abs(a.amount + b.amount) >= 0.005) continue
      const days = Math.abs(a.date.getTime() - b.date.getTime()) / DAY_MS
      if (days <= PAIR_DAYS) candidates.push({ a: i, b: j, days })
    }
  }
  candidates.sort((x, y) => x.days - y.days || x.a - y.a || x.b - y.b)
  const paired = new Set<number>()
  const used = new Set<number>()
  for (const c of candidates) {
    if (paired.has(c.a) || used.has(c.b)) continue
    paired.add(c.a)
    used.add(c.b)
  }

  const flows: SavingFlow[] = []
  rows.forEach((r, i) => {
    if (r.amount === 0) return
    const month = monthOf(r.date)
    const role = roleOf(roles, r.accountId)
    if (role !== 'SPENDING') {
      flows.push({ month, bucket: role, accountId: r.accountId, amount: r.amount })
    }
    if (r.categoryType === 'INVESTMENT' && role !== 'INVESTMENT' && !paired.has(i)) {
      // The other half lands in an investment account we hold no ledger for.
      flows.push({ month, bucket: 'INVESTMENT', accountId: null, amount: -r.amount })
    }
  })
  return flows
}

/** Saving and investing for each of `months` ('YYYY-MM'), in the order given. */
export function savingFlows(
  rows: readonly SavingRow[],
  roles: ReadonlyMap<string, AccountRole>,
  months: readonly string[]
): SavingMonth[] {
  const cash = new Map(cashflowByMonth([...rows]).map((m) => [m.month, m]))
  const sums = new Map<string, { sIn: number; sOut: number; iIn: number; iOut: number }>()
  for (const f of savingFlowRows(rows, roles)) {
    const s = sums.get(f.month) ?? { sIn: 0, sOut: 0, iIn: 0, iOut: 0 }
    if (f.bucket === 'SAVINGS') {
      if (f.amount > 0) s.sIn += f.amount
      else s.sOut -= f.amount
    } else if (f.amount > 0) s.iIn += f.amount
    else s.iOut -= f.amount
    sums.set(f.month, s)
  }

  return months.map((month) => {
    const c = cash.get(month)
    const s = sums.get(month) ?? { sIn: 0, sOut: 0, iIn: 0, iOut: 0 }
    const income = c?.income ?? 0
    const spending = c?.expense ?? 0
    return {
      month,
      income,
      spending,
      savingsRate: savingsRateOf(income, spending),
      saved: round2(s.sIn - s.sOut),
      invested: round2(s.iIn - s.iOut),
      withdrawnFromSavings: round2(s.sOut),
      withdrawnFromInvestments: round2(s.iOut),
    }
  })
}

export interface SavingTotals {
  income: number
  spending: number
  /** Summed over the months, then divided. */
  savingsRate: number | null
  saved: number
  invested: number
  withdrawnFromSavings: number
  withdrawnFromInvestments: number
}

/** Totals over several months. The rate is total kept over total income. */
export function savingTotals(months: readonly SavingMonth[]): SavingTotals {
  const t = {
    income: 0,
    spending: 0,
    saved: 0,
    invested: 0,
    withdrawnFromSavings: 0,
    withdrawnFromInvestments: 0,
  }
  for (const m of months) {
    t.income += m.income
    t.spending += m.spending
    t.saved += m.saved
    t.invested += m.invested
    t.withdrawnFromSavings += m.withdrawnFromSavings
    t.withdrawnFromInvestments += m.withdrawnFromInvestments
  }
  const income = round2(t.income)
  const spending = round2(t.spending)
  return {
    income,
    spending,
    savingsRate: savingsRateOf(income, spending),
    saved: round2(t.saved),
    invested: round2(t.invested),
    withdrawnFromSavings: round2(t.withdrawnFromSavings),
    withdrawnFromInvestments: round2(t.withdrawnFromInvestments),
  }
}

// ----------------------------------------------------------------------------
// Market growth
// ----------------------------------------------------------------------------

/** Month-end balances (base currency) per account: accountId → month → balance. */
export type MonthEndBalances = ReadonlyMap<string, ReadonlyMap<string, number>>

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
}

/** Net deposits per investment account per month: accountId → month → amount. */
export function investmentDepositsByAccount(
  flows: readonly SavingFlow[]
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  for (const f of flows) {
    if (f.bucket !== 'INVESTMENT' || f.accountId === null) continue
    const byMonth = out.get(f.accountId) ?? new Map<string, number>()
    byMonth.set(f.month, (byMonth.get(f.month) ?? 0) + f.amount)
    out.set(f.accountId, byMonth)
  }
  return out
}

/**
 * One investment account's market growth per month: the month-end balance
 * change less the month's net deposits. Null when either month-end snapshot
 * is missing.
 */
export function marketGrowth(
  accountId: string,
  balances: MonthEndBalances,
  deposits: ReadonlyMap<string, ReadonlyMap<string, number>>,
  months: readonly string[]
): (number | null)[] {
  const bal = balances.get(accountId)
  const dep = deposits.get(accountId)
  return months.map((m) => {
    const end = bal?.get(m)
    const start = bal?.get(previousMonth(m))
    if (end === undefined || start === undefined) return null
    return round2(end - start - (dep?.get(m) ?? 0))
  })
}

export interface InvestmentGrowth {
  /** Net invested over the window, including contributions to unledgered accounts. */
  deposits: number
  /** Combined month-end balance change of every investment account. Null when a snapshot is missing. */
  balanceChange: number | null
  /** balanceChange − deposits. Null with balanceChange. */
  growth: number | null
}

/**
 * Growth against deposits across every INVESTMENT account over `months`
 * (ascending or not): balances from the month-end before the first month to
 * the last month's. An account with no snapshot at or before a month did not
 * exist yet and holds 0. One closed before it (`closed`: the month it closed
 * in, as isOpenInMonth reads closedAt) is measured only up to that month: it
 * keeps its closing balance, less what its own ledger (`flows`) shows leaving
 * later, so closing is never a loss or a gain. With no closing balance it holds
 * 0. A balance saved after the closing month counts nowhere, as in net worth.
 * Any other missing snapshot makes the change unknowable, so it is null.
 */
export function investmentGrowth(
  invested: number,
  accountIds: readonly string[],
  balances: MonthEndBalances,
  months: readonly string[],
  closed: ReadonlyMap<string, string> = new Map(),
  flows: readonly SavingFlow[] = []
): InvestmentGrowth {
  const deposits = round2(invested)
  if (months.length === 0) return { deposits, balanceChange: null, growth: null }
  const sorted = [...months].sort()
  const startMonth = previousMonth(sorted[0]!)
  const endMonth = sorted[sorted.length - 1]!

  const balanceAt = (id: string, month: string): number | null => {
    const bal = balances.get(id)
    const closedMonth = closed.get(id)
    if (closedMonth !== undefined && closedMonth < month) {
      const last = bal?.get(closedMonth)
      if (last === undefined) return 0
      return flows
        .filter((f) => f.accountId === id && f.month > closedMonth && f.month <= month)
        .reduce((sum, f) => sum + f.amount, last)
    }
    const v = bal?.get(month)
    if (v !== undefined) return v
    const earlier = bal ? [...bal.keys()].some((k) => k <= month) : false
    return earlier ? null : 0
  }

  let change = 0
  for (const id of accountIds) {
    const start = balanceAt(id, startMonth)
    const end = balanceAt(id, endMonth)
    if (start === null || end === null) return { deposits, balanceChange: null, growth: null }
    change += end - start
  }
  const balanceChange = round2(change)
  return { deposits, balanceChange, growth: round2(balanceChange - deposits) }
}

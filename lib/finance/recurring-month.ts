import { prisma } from '@/lib/prisma'
import { countedInReports } from '@/lib/finance/queries'
import { normaliseName } from '@/lib/import/normalise'
import { addMonths, monthOf } from '@/lib/finance/budget'
import { dueThisMonth, recurringSummary, streamAmountInBase } from '@/lib/finance/recurring'
import { baseAmountConverter } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'

/**
 * The Recurring screen's month, session-free (moved from
 * actions/finance/recurring.ts). The screen, the dashboard's bills card and
 * the finance API's get_overview all call it.
 */

/** One stream as the screens see it (money as numbers, dates as 'YYYY-MM-DD'). */
export interface RecurringItem {
  id: string
  name: string
  accountId: string | null
  accountName: string | null
  categoryId: string | null
  categoryName: string | null
  /** Signed: money out negative. In BASE_CURRENCY. */
  amount: number
  dayOfMonth: number | null
  expectedDate: string
  paid: boolean
}

export interface RecurringMonth {
  month: string
  income: RecurringItem[]
  expenses: RecurringItem[]
  /** Unpaid expense streams this month, as a positive amount. */
  stillDue: number
  /** Paid expense streams this month (bills only, as "Still due" counts). */
  paidCount: number
  /** Expense streams this month; income streams are not counted. */
  totalCount: number
}

const MONTH_RE = /^\d{4}-\d{2}$/
export const DAY = 86_400_000

export const iso = (d: Date) => d.toISOString().slice(0, 10)

export function monthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, 1))
}

/** Counted, non-transfer rows in [from, to) as detector rows, plus the raw fields. */
export async function loadRows(userId: string, from: Date, to: Date) {
  const txns = await prisma.transaction.findMany({
    where: {
      userId,
      ...countedInReports(),
      isExcluded: false,
      isTransfer: false,
      date: { gte: from, lt: to },
    },
    select: { date: true, amount: true, description: true, accountId: true, categoryId: true },
    orderBy: { date: 'asc' },
  })
  return txns.map((t) => ({
    date: t.date,
    amount: Number(t.amount),
    merchantKey: normaliseName(t.description),
    accountId: t.accountId,
    description: t.description,
    categoryId: t.categoryId,
  }))
}

/** Account and category names, and a converter from an account's currency to BASE_CURRENCY. */
export async function nameMaps(userId: string) {
  const [accounts, categories, rates] = await Promise.all([
    prisma.account.findMany({
      where: { userId },
      select: { id: true, name: true, currency: true },
    }),
    prisma.category.findMany({ where: { userId }, select: { id: true, name: true } }),
    getExchangeRates(),
  ])
  return {
    account: new Map(accounts.map((a) => [a.id, a.name])),
    category: new Map(categories.map((c) => [c.id, c.name])),
    toBase: baseAmountConverter(accounts, rates),
  }
}

/** Active monthly streams for a month, each marked Paid or Due. */
export async function loadRecurringMonth(userId: string, month: string): Promise<RecurringMonth> {
  if (!MONTH_RE.test(month)) throw new Error('Invalid month format')

  const start = monthStart(month)
  const next = monthStart(addMonths(month, 1))
  const now = new Date()
  // dueThisMonth reads "this month" from `today`; any day inside `month` works.
  const today = monthOf(now) === month ? now : new Date(next.getTime() - DAY)

  const [streams, rows, names] = await Promise.all([
    prisma.recurringStream.findMany({
      where: { userId, status: 'ACTIVE' },
      orderBy: { name: 'asc' },
    }),
    // A payment can land a few days either side of its expected date.
    loadRows(userId, new Date(start.getTime() - 6 * DAY), new Date(next.getTime() + 6 * DAY)),
    nameMaps(userId),
  ])

  // Matching compares native amounts; the screen shows and sums them in BASE_CURRENCY.
  const due = dueThisMonth(
    streams.map((s) => ({ ...s, amount: Number(s.amount) })),
    rows,
    today
  )

  const items: RecurringItem[] = due.map(({ stream, expectedDate, paid }) => ({
    id: stream.id,
    name: stream.name,
    accountId: stream.accountId,
    accountName: stream.accountId ? (names.account.get(stream.accountId) ?? null) : null,
    categoryId: stream.categoryId,
    categoryName: stream.categoryId ? (names.category.get(stream.categoryId) ?? null) : null,
    amount: streamAmountInBase(stream, names.toBase),
    dayOfMonth: stream.dayOfMonth,
    expectedDate: iso(expectedDate),
    paid,
  }))

  return {
    month,
    income: items.filter((i) => i.amount > 0),
    expenses: items.filter((i) => i.amount < 0),
    ...recurringSummary(items),
  }
}

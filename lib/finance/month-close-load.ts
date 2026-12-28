import { readTimeZone } from '@/lib/finance/user-settings'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { monthEnd } from '@/lib/import/net-worth'
import { oldestBalanceUpdate } from '@/lib/finance/account-status'
import { isOpenInMonth } from '@/lib/finance/account-types'
import { BASE_CURRENCY } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import { monthInZone, plaidPrefillBalance } from '@/lib/finance/snapshot-months'
import { addDays, dayInZone } from '@/lib/finance/weekly-allowance'
import {
  closeBlockers,
  isHandCorrection,
  MONTH_END_WINDOW_DAYS,
  monthEndInstant,
  planCloseBalances,
  type Blocker,
  type CloseBalance,
  type CloseWrite,
} from '@/lib/finance/month-close'

/**
 * Reading a month's close from the database: the connections and accounts
 * the pure rules in month-close.ts work on. The Balances step, the finance
 * API's mark_month_reviewed and the walkthrough's Mark button all go through
 * here (loadMonthClose to show, markReviewed to close), so each figure has
 * one calculation.
 */

export interface MonthClose {
  blockers: Blocker[]
  balances: CloseBalance[]
}

/**
 * The close as it stands, plus the Plaid-derived snapshots closing would
 * write. Reads through `db`, so markReviewed can call it inside the month's
 * balance lock.
 */
export async function readMonthClose(
  db: Prisma.TransactionClient,
  userId: string,
  month: string,
  now = new Date()
): Promise<MonthClose & { writes: CloseWrite[] }> {
  const timeZone = await readTimeZone(userId, db)
  const end = monthEndInstant(month, timeZone)
  const lastDay = monthEnd(month)
  const [review, items, accounts, snapshots, dailyRows] = await Promise.all([
    db.monthlyReview.findUnique({
      where: { userId_month: { userId, month: new Date(`${month}-01T00:00:00.000Z`) } },
      select: { status: true },
    }),
    // Connections that feed at least one account.
    db.plaidItem.findMany({
      where: { userId, plaidAccounts: { some: { isActive: true, accountId: { not: null } } } },
      select: { id: true, institutionName: true, status: true, lastSyncedAt: true },
      orderBy: { institutionName: 'asc' },
    }),
    db.account.findMany({
      where: { userId },
      select: {
        id: true,
        name: true,
        type: true,
        currency: true,
        isActive: true,
        closedAt: true,
        createdAt: true,
        plaidAccounts: {
          where: { isActive: true, plaidItem: { userId } },
          select: {
            type: true,
            balanceCurrent: true,
            balanceLastUpdated: true,
            plaidItemId: true,
          },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    db.nWSnapshot.findMany({
      where: { userId, month },
      select: { accountId: true, balance: true, notes: true, updatedAt: true },
    }),
    db.accountBalanceDay.findMany({
      where: {
        userId,
        day: {
          gte: new Date(`${addDays(lastDay, -MONTH_END_WINDOW_DAYS)}T00:00:00Z`),
          lte: new Date(`${addDays(lastDay, MONTH_END_WINDOW_DAYS)}T00:00:00Z`),
        },
      },
      select: { accountId: true, day: true, balance: true },
    }),
  ])

  const saved = new Map(snapshots.map((s) => [s.accountId, Number(s.balance)]))
  const byHand = new Set(snapshots.filter((s) => isHandCorrection(s, end)).map((s) => s.accountId))
  const rowsByAccount = new Map<string, { day: string; balance: number }[]>()
  for (const r of dailyRows) {
    const list = rowsByAccount.get(r.accountId) ?? []
    list.push({ day: r.day.toISOString().slice(0, 10), balance: Number(r.balance) })
    rowsByAccount.set(r.accountId, list)
  }

  const today = dayInZone(now, timeZone)
  // An account counts when it was open in the month and either holds a
  // balance for it already or is active and existed before the month ended
  // (one added later has no month-end balance to ask for).
  const inScope = accounts.filter(
    (a) =>
      isOpenInMonth(a.closedAt, month) &&
      (saved.has(a.id) || (a.isActive && a.createdAt.getTime() < end.getTime()))
  )

  const reviewed = review?.status === 'REVIEWED'
  const plan = planCloseBalances({
    month,
    currentMonth: monthInZone(now, timeZone),
    reviewed,
    timeZone,
    accounts: inScope.map((a) => {
      const updated = oldestBalanceUpdate(a.plaidAccounts)
      return {
        accountId: a.id,
        name: a.name,
        linked: a.plaidAccounts.length > 0,
        current: plaidPrefillBalance(a.type, a.plaidAccounts),
        latestDay: updated ? dayInZone(updated, timeZone) : today,
        balanceAt: updated,
        dailyRows: rowsByAccount.get(a.id) ?? [],
        saved: saved.get(a.id) ?? null,
        savedByHand: byHand.has(a.id),
      }
    }),
  })

  // A stale account's balance comes from its connections: those behind must sync.
  const staleIds = new Set(plan.stale)
  const staleItems = new Set(
    inScope
      .filter((a) => staleIds.has(a.id))
      .flatMap((a) => a.plaidAccounts)
      .filter(
        (pa) =>
          pa.balanceCurrent != null && !(pa.balanceLastUpdated && pa.balanceLastUpdated >= end)
      )
      .map((pa) => pa.plaidItemId)
  )

  // The review saves its figures, so none may be built on another month's rate
  // or on an unconverted amount. This also holds for recalculating.
  const rates = await getExchangeRates()
  const missingRates: Blocker[] = [
    ...new Set(accounts.filter((a) => isOpenInMonth(a.closedAt, month)).map((a) => a.currency)),
  ]
    .filter((c) => c !== BASE_CURRENCY && !rates[c]?.some((r) => r.month === month))
    .map((c) => ({ kind: 'rate-missing', id: c, name: c }))

  return {
    blockers: [
      ...closeBlockers(items, plan.needsValue, end, staleItems, reviewed),
      ...missingRates,
    ],
    balances: plan.balances,
    writes: plan.writes,
  }
}

/** What blocks a month's close, and each account's month-end balance. */
export async function loadMonthClose(userId: string, month: string): Promise<MonthClose> {
  const { blockers, balances } = await readMonthClose(prisma, userId, month)
  return { blockers, balances }
}

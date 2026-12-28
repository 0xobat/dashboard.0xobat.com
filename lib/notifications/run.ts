import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { countedInReports, countUncategorizedTransactions } from '@/lib/finance/queries'
import { firstReviewMonthFor } from '@/lib/finance/review'
import { baseAmountConverter } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import { dueThisMonth, streamAmountInBase } from '@/lib/finance/recurring'
import { normaliseName } from '@/lib/import/normalise'
import {
  buildDigest,
  reviewMonth,
  type DigestNotification,
  type NotificationToggles,
} from './digest'
import { sendClaimed } from './deliver'
import { sendToUser, type SendResult } from './send'

/**
 * Loads the digest inputs for one user, records each notification's key in
 * NotificationLog, then sends it. Server-only, session-free (called by
 * /api/cron/notify).
 */

const DAY = 86_400_000
const LOG_LOOKBACK_DAYS = 14

export const DEFAULT_TOGGLES: NotificationToggles = {
  notifyBills: true,
  notifyReconnect: true,
  notifyReview: true,
  notifyMonthReview: true,
}

export async function readToggles(userId: string): Promise<NotificationToggles> {
  const row = await prisma.settings.findUnique({
    where: { userId },
    select: {
      notifyBills: true,
      notifyReconnect: true,
      notifyReview: true,
      notifyMonthReview: true,
    },
  })
  return row ?? { ...DEFAULT_TOGGLES }
}

/** Active monthly streams for the month that holds tomorrow, marked paid or due. */
async function billsForTomorrow(userId: string, today: Date) {
  const tomorrow = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1)
  )
  const start = new Date(Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), 1))
  const next = new Date(Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, 1))

  const [streams, txns, accounts, rates] = await Promise.all([
    prisma.recurringStream.findMany({ where: { userId, status: 'ACTIVE' } }),
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        isExcluded: false,
        isTransfer: false,
        // A payment can land a few days either side of its expected date.
        date: { gte: new Date(start.getTime() - 6 * DAY), lt: new Date(next.getTime() + 6 * DAY) },
      },
      select: { date: true, amount: true, description: true, accountId: true },
    }),
    prisma.account.findMany({ where: { userId }, select: { id: true, currency: true } }),
    getExchangeRates(),
  ])
  const toBase = baseAmountConverter(accounts, rates)

  const due = dueThisMonth(
    streams.map((s) => ({ ...s, amount: Number(s.amount) })),
    txns.map((t) => ({
      date: t.date,
      amount: Number(t.amount),
      merchantKey: normaliseName(t.description),
      accountId: t.accountId,
    })),
    tomorrow
  )
  // Matched on native amounts; the alert shows them in CAD (BASE_CURRENCY).
  return due.map((d) => ({
    name: d.stream.name,
    amount: streamAmountInBase(d.stream, toBase),
    expectedDate: d.expectedDate,
    paid: d.paid,
  }))
}

/** True too when last month holds nothing to review: before the user's first month with data. */
async function lastMonthReviewed(userId: string, today: Date): Promise<boolean> {
  const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))
  const first = await firstReviewMonthFor(userId)
  if (first === null || first > month.toISOString().slice(0, 7)) return true
  const row = await prisma.monthlyReview.findUnique({
    where: { userId_month: { userId, month } },
    select: { status: true },
  })
  return row?.status === 'REVIEWED'
}

export async function computeDigest(userId: string, today = new Date()) {
  const [bills, plaidItems, needsReviewCount, reviewed, toggles, log] = await Promise.all([
    billsForTomorrow(userId, today),
    prisma.plaidItem.findMany({
      where: { userId },
      select: { id: true, institutionName: true, status: true, errorCode: true },
    }),
    countUncategorizedTransactions(userId, reviewMonth(today)),
    lastMonthReviewed(userId, today),
    readToggles(userId),
    prisma.notificationLog.findMany({
      where: { userId, sentAt: { gte: new Date(today.getTime() - LOG_LOOKBACK_DAYS * DAY) } },
      select: { key: true, sentAt: true },
    }),
  ])

  return buildDigest({
    today,
    bills,
    plaidItems,
    needsReviewCount,
    lastMonthReviewed: reviewed,
    toggles,
    log,
  })
}

export interface UserDigestResult {
  userId: string
  notifications: { kind: DigestNotification['kind']; key: string; result: SendResult | 'skipped' }[]
}

/**
 * Claim each key first (the unique index makes a second run on the same day a
 * no-op), then send. A notification no device received, or whose send threw,
 * gives its key back so the next run tries again (sendClaimed).
 */
export async function runDigestForUser(userId: string, today = new Date()) {
  const notifications = await computeDigest(userId, today)
  const out: UserDigestResult = { userId, notifications: [] }

  for (const n of notifications) {
    try {
      await prisma.notificationLog.create({ data: { userId, kind: n.kind, key: n.key } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        out.notifications.push({ kind: n.kind, key: n.key, result: 'skipped' })
        continue
      }
      throw error
    }

    const result = await sendClaimed(
      () =>
        sendToUser(userId, {
          title: n.title,
          body: n.body,
          url: n.url,
          tag: n.key.split(':').slice(0, 2).join(':'),
        }),
      () => prisma.notificationLog.deleteMany({ where: { userId, key: n.key } })
    )
    out.notifications.push({ kind: n.kind, key: n.key, result })
  }

  return out
}

/** Every user with at least one subscribed device. */
export async function runDigestForAll(today = new Date()) {
  const users = await prisma.pushSubscription.findMany({
    distinct: ['userId'],
    select: { userId: true },
  })
  const results: UserDigestResult[] = []
  for (const { userId } of users) {
    results.push(await runDigestForUser(userId, today))
  }
  return { users: results.length, results }
}

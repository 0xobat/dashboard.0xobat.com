import { readTimeZone } from '@/lib/finance/user-settings'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { withMonthBalanceLock } from '@/lib/finance/month-lock'
import { recordAudit, type FinanceActor } from '@/lib/finance/audit'
import {
  countedInReports,
  getNetWorthHistory,
  loadBaseAmount,
  type SnapshotReader,
} from '@/lib/finance/queries'
import { convertWithRates, BASE_CURRENCY } from '@/lib/finance/currency'
import { getExchangeRates, loadFx } from '@/lib/finance/fx-rates'
import { isOpenInMonth } from '@/lib/finance/account-types'
import { sumAccountBalances } from '@/lib/finance/goal-progress'
import { goalCurrent } from '@/lib/finance/goal-kinds'
import {
  addMonths,
  archivedCategories,
  buildBudgetMonth,
  monthOf,
  rolloverStart,
  type BudgetMonth,
  type MonthActual,
} from '@/lib/finance/budget'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { revenueInMonth } from '@/lib/finance/business'
import { snapshotsForMonth } from '@/lib/finance/business-snapshots'
import { transferCategories } from '@/lib/finance/budget-buckets'
import { loadBudgetCategories, monthWindow } from '@/lib/finance/budget-month'
import { reviewFigures, type CategoryTotal, type ReviewFigures } from '@/lib/finance/monthly-review'
import { PAIR_DAYS, savingFlows, toSavingRows } from '@/lib/finance/saving'
import {
  MonthCloseBlockedError,
  overlayCloseWrites,
  type CloseWrite,
} from '@/lib/finance/month-close'
import { readMonthClose } from '@/lib/finance/month-close-load'
import { FIRST_REVIEW_MONTH } from '@/lib/finance/month-close-view'

const PrismaDecimal = Prisma.Decimal

/**
 * Monthly review, session-free (moved from
 * actions/finance/monthly-review.ts). The review screens and the finance API's
 * get_monthly_review and mark_month_reviewed both call it. Only finished months can be reviewed.
 * "Mark as reviewed" stores the figures as they stood plus the notes; a
 * reviewed month shows its saved figures until the owner asks to recalculate.
 */

export { FIRST_REVIEW_MONTH }

export interface ReviewMonthRow {
  month: string
  reviewed: boolean
  /** ISO string, or null. */
  reviewedAt: string | null
}

export interface MonthlyReviewView {
  month: string
  reviewed: boolean
  reviewedAt: string | null
  notes: string
  figures: ReviewFigures
  /** True when `figures` are the saved ones, false when computed just now. */
  saved: boolean
}

export interface ReviewNotice {
  month: string
}

// ============================================================================
// MONTH HELPERS (UTC)
// ============================================================================

/** This month in the user's time zone, the same boundary the balance lock uses. */
function currentMonth(timeZone: string): string {
  return monthInZone(new Date(), timeZone)
}

/** Last finished calendar month, in the user's time zone. */
export function lastFinishedMonth(timeZone: string): string {
  return addMonths(currentMonth(timeZone), -1)
}

export function assertReviewableMonth(month: string, timeZone: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid month format')
  if (month < FIRST_REVIEW_MONTH) throw new Error('Month is before the first reviewable month')
  if (month >= currentMonth(timeZone)) throw new Error('Only a finished month can be reviewed')
}

/** assertReviewableMonth against the user's own time zone. */
export async function assertReviewable(userId: string, month: string): Promise<void> {
  assertReviewableMonth(month, await readTimeZone(userId))
}

/** First day of a 'YYYY-MM' month as a UTC Date. */
export function reviewMonthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, 1))
}

// ============================================================================
// FIGURES
// ============================================================================

/**
 * Signed sums per category over the month [from, to), counted rows only,
 * transfers left out. Summed per account first so each converts to the base
 * currency at the month's rate.
 */
async function categoryTotals(userId: string, from: Date, to: Date): Promise<CategoryTotal[]> {
  const where: Prisma.TransactionWhereInput = {
    userId,
    ...countedInReports(),
    date: { gte: from, lt: to },
    isExcluded: false,
    isTransfer: false,
  }
  const [sums, uncat, baseAmount] = await Promise.all([
    prisma.transaction.groupBy({
      by: ['categoryId', 'accountId'],
      where: { ...where, categoryId: { not: null } },
      _sum: { amount: true },
    }),
    // Uncategorised rows count by sign, as Reports cash flow does.
    prisma.transaction.findMany({
      where: { ...where, categoryId: null },
      select: { accountId: true, amount: true },
    }),
    loadBaseAmount(userId),
  ])
  let uncatIn = 0
  let uncatOut = 0
  for (const t of uncat) {
    const amount = baseAmount(t.accountId, t.amount, from)
    if (amount > 0) uncatIn += amount
    else uncatOut += amount
  }
  const uncategorised: CategoryTotal[] = [
    { amount: uncatIn, side: 'in' },
    { amount: uncatOut, side: 'out' },
  ]
    .filter((u) => u.amount !== 0)
    .map((u) => ({
      categoryId: `uncategorised-${u.side}`,
      name: 'Uncategorised',
      type: null,
      amount: u.amount,
    }))
  const byCategory = new Map<string, number>()
  for (const s of sums) {
    const amount = baseAmount(s.accountId, s._sum.amount ?? 0, from)
    byCategory.set(s.categoryId!, (byCategory.get(s.categoryId!) ?? 0) + amount)
  }
  if (byCategory.size === 0) return uncategorised
  const categories = await prisma.category.findMany({
    where: { userId, id: { in: [...byCategory.keys()] } },
    select: { id: true, name: true, type: true },
  })
  const byId = new Map(categories.map((c) => [c.id, c]))
  const out: CategoryTotal[] = []
  for (const [categoryId, amount] of byCategory) {
    const c = byId.get(categoryId)
    if (!c || c.type === 'TRANSFER') continue
    out.push({ categoryId: c.id, name: c.name, type: c.type, amount })
  }
  return [...out, ...uncategorised]
}

/**
 * The budget month as it stands, or null when no budget is stored up to it. A
 * month without its own lines still has the lines earlier months roll into.
 */
async function loadBudgetMonth(
  userId: string,
  month: string,
  actuals: CategoryTotal[]
): Promise<BudgetMonth | null> {
  const start = reviewMonthStart(month)
  const budgets = await prisma.budget.findMany({
    where: { userId, month: { lte: start } },
    select: { month: true, categoryId: true, groupId: true, amount: true },
  })
  const amounts = budgets.map((b) => ({
    month: monthOf(b.month),
    categoryId: b.categoryId,
    groupId: b.groupId,
    amount: Number(b.amount),
  }))
  if (amounts.length === 0) return null

  // The same category selection as the Budget screen, hidden ones with rows included.
  const selected = await loadBudgetCategories(userId, monthWindow(month))
  const { groups } = selected
  // Money set aside for a goal is not spending: funding it in full is no miss,
  // and funding none of it is no hit.
  const setAside = new Set(transferCategories(groups, selected.categories).map((c) => c.id))
  const categories = selected.categories.filter((c) => !setAside.has(c.id))

  const archived = archivedCategories(selected.all.categories, selected.categories)

  // Earlier months' actuals, only for categories that roll over (and archived
  // ones, whose spending stays in their group's carry), from where
  // rollover starts (the earliest budgeted month, but no earlier than this January).
  const rolloverIds = categories.filter((c) => c.rollover).map((c) => c.id)
  const earliest = rolloverStart(
    amounts.reduce((min, b) => (b.month < min ? b.month : min), month),
    month
  )
  let priorMonths: MonthActual[] = []
  if (rolloverIds.length > 0 && earliest < month) {
    const [rows, baseAmount] = await Promise.all([
      prisma.transaction.findMany({
        where: {
          userId,
          ...countedInReports(),
          date: { gte: reviewMonthStart(earliest), lt: start },
          isExcluded: false,
          isTransfer: false,
          categoryId: { in: [...rolloverIds, ...archived.map((c) => c.id)] },
        },
        select: { date: true, accountId: true, amount: true, categoryId: true },
      }),
      loadBaseAmount(userId),
    ])
    const sums = new Map<string, MonthActual>()
    for (const r of rows) {
      const m = monthOf(r.date)
      const key = `${m}|${r.categoryId}`
      const amount = baseAmount(r.accountId, r.amount, r.date)
      const prev = sums.get(key)
      if (prev) prev.amount += amount
      else sums.set(key, { month: m, categoryId: r.categoryId!, amount })
    }
    priorMonths = [...sums.values()]
  }

  return buildBudgetMonth({
    month,
    groups,
    categories,
    budgets: amounts,
    actuals: actuals
      .filter((a) => a.type !== null)
      .map((a) => ({ categoryId: a.categoryId, amount: a.amount })),
    priorMonths,
    archived,
  })
}

/** Reads snapshots through this, so the close can compute inside its transaction. */

/**
 * Goal values at the end of the month: that month's balance snapshots, net
 * worth, hand entries, or the month's last Venn snapshot for revenue.
 */
async function loadGoals(
  userId: string,
  month: string,
  netWorthEnd: number | null,
  db: SnapshotReader
) {
  const nextStart = reviewMonthStart(addMonths(month, 1))
  const [goals, snapshots, rates] = await Promise.all([
    prisma.goal.findMany({
      where: { userId, isActive: true },
      orderBy: [{ priority: 'asc' }, { targetDate: 'asc' }],
      include: {
        accounts: { include: { account: true } },
        progress: {
          where: { recordedAt: { lt: nextStart }, value: { not: null } },
          // Same tie-break as the Goals screen: two entries on one day keep the later one.
          orderBy: [{ recordedAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    }),
    db.nWSnapshot.findMany({ where: { userId, month }, include: { account: true } }),
    getExchangeRates(),
  ])
  if (goals.length === 0) return []

  const revenueGoals = goals.some((g) => g.kind === 'REVENUE')
  const [venn, timeZone] = revenueGoals
    ? await Promise.all([snapshotsForMonth(userId, month), readTimeZone(userId)])
    : [[], null]

  const balanceById = new Map<string, number>()
  for (const s of snapshots) {
    if (!isOpenInMonth(s.account.closedAt, s.month)) continue
    balanceById.set(
      s.accountId,
      convertWithRates(
        Number(s.balance),
        s.account.currency ?? BASE_CURRENCY,
        BASE_CURRENCY,
        rates,
        month
      )
    )
  }

  return goals.map((g) => {
    const counted =
      g.scope === 'ALL_ACCOUNTS'
        ? snapshots.map((s) => s.account)
        : g.accounts.map((link) => link.account)
    const linkedBalances =
      snapshots.length === 0
        ? null
        : sumAccountBalances(
            counted.map((a) => ({ balance: balanceById.get(a.id) ?? 0, type: a.type }))
          )
    const manual = g.progress[0]?.value
    return {
      id: g.id,
      title: g.title,
      current: goalCurrent(g, {
        linkedBalances,
        netWorth: netWorthEnd,
        latestManual: manual == null ? null : Number(manual),
        revenue:
          g.kind === 'REVENUE' && timeZone
            ? revenueInMonth(g.targetUnit, venn, month, timeZone)
            : null,
      }),
      target: g.targetValue === null ? null : Number(g.targetValue),
    }
  })
}

/** Net saved and invested for `month` and the one before (lib/finance/saving.ts). */
async function loadSaving(userId: string, month: string) {
  const prev = addMonths(month, -1)
  const pad = PAIR_DAYS * 86_400_000
  const [accounts, txns, rates] = await Promise.all([
    prisma.account.findMany({
      where: { userId },
      select: { id: true, role: true, currency: true },
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        isExcluded: false,
        date: {
          gte: new Date(reviewMonthStart(prev).getTime() - pad),
          lt: new Date(reviewMonthStart(addMonths(month, 1)).getTime() + pad),
        },
      },
      select: {
        date: true,
        accountId: true,
        amount: true,
        categoryId: true,
        isTransfer: true,
        category: { select: { type: true } },
      },
    }),
    getExchangeRates(),
  ])
  // Base currency, as the rest of the review's figures are.
  const rows = toSavingRows(txns, new Map(accounts.map((a) => [a.id, a.currency])), rates)
  const [now, before] = savingFlows(rows, new Map(accounts.map((a) => [a.id, a.role])), [
    month,
    prev,
  ])
  return {
    thisMonth: { saved: now!.saved, invested: now!.invested },
    lastMonth: { saved: before!.saved, invested: before!.invested },
  }
}

/**
 * The month's figures from today's data. `db` reads the month-end snapshots,
 * so markReviewed sees the balances it has just written in its transaction.
 */
export async function computeFigures(
  userId: string,
  month: string,
  db: SnapshotReader = prisma
): Promise<ReviewFigures> {
  const start = reviewMonthStart(month)
  const prevStart = reviewMonthStart(addMonths(month, -1))
  const nextStart = reviewMonthStart(addMonths(month, 1))

  const [thisMonth, lastMonth, history, saving] = await Promise.all([
    categoryTotals(userId, start, nextStart),
    categoryTotals(userId, prevStart, start),
    getNetWorthHistory(userId, undefined, db),
    loadSaving(userId, month),
  ])

  const totalFor = (m: string) => history.find((h) => h.month === m)?.total ?? null
  const netWorthEnd = totalFor(month)
  const netWorthStart = totalFor(addMonths(month, -1))

  const [budgetMonth, goals] = await Promise.all([
    loadBudgetMonth(userId, month, thisMonth),
    loadGoals(userId, month, netWorthEnd, db),
  ])

  return reviewFigures({
    month,
    thisMonth,
    lastMonth,
    budgetMonth,
    netWorthStart,
    netWorthEnd,
    goals,
    saving,
  })
}

// ============================================================================
// READS AND WRITES
// ============================================================================

/**
 * The first month this user can review: the month of their earliest
 * transaction or saved balance, never before FIRST_REVIEW_MONTH. Null for a
 * user with no data yet, who has nothing to review.
 */
export async function firstReviewMonthFor(userId: string): Promise<string | null> {
  const [tx, snapshot] = await Promise.all([
    // Staged import rows are not data yet: they open no month.
    prisma.transaction.findFirst({
      where: { userId, ...countedInReports() },
      orderBy: { date: 'asc' },
      select: { date: true },
    }),
    prisma.nWSnapshot.findFirst({
      where: { userId },
      orderBy: { month: 'asc' },
      select: { month: true },
    }),
  ])
  // A transaction has a date; a saved balance already holds its month as 'YYYY-MM'.
  const months = [tx ? monthOf(tx.date) : null, snapshot?.month ?? null].filter(
    (m): m is string => m != null
  )
  if (months.length === 0) return null
  const earliest = months.sort()[0]!
  return earliest > FIRST_REVIEW_MONTH ? earliest : FIRST_REVIEW_MONTH
}

/** Finished months since the user's first month with data, newest first, with their review status. */
export async function listReviewMonthsFor(userId: string): Promise<ReviewMonthRow[]> {
  const last = lastFinishedMonth(await readTimeZone(userId))
  const first = await firstReviewMonthFor(userId)
  if (first === null) return []
  const rows = await prisma.monthlyReview.findMany({
    where: { userId, status: 'REVIEWED' },
    select: { month: true, reviewedAt: true },
  })
  const reviewed = new Map(rows.map((r) => [monthOf(r.month), r.reviewedAt]))

  const out: ReviewMonthRow[] = []
  for (let m = last; m >= first; m = addMonths(m, -1)) {
    const at = reviewed.get(m)
    out.push({
      month: m,
      reviewed: reviewed.has(m),
      reviewedAt: at ? at.toISOString() : null,
    })
  }
  return out
}

/** Writes the close's Plaid-derived month-end balances through `tx`. */
async function writeCloseBalances(
  tx: Prisma.TransactionClient,
  userId: string,
  month: string,
  writes: CloseWrite[]
): Promise<void> {
  for (const w of writes) {
    await tx.nWSnapshot.upsert({
      where: { accountId_month: { accountId: w.accountId, month } },
      create: { userId, accountId: w.accountId, month, balance: w.balance, notes: w.notes },
      update: { balance: w.balance, notes: w.notes },
    })
  }
}

/**
 * Reads snapshots through prisma with the close's `writes` laid over `month`,
 * so computeFigures sees the balances marking the month reviewed would save.
 * Nothing is written and no lock is taken.
 */
function previewSnapshotReader(
  userId: string,
  month: string,
  writes: CloseWrite[]
): SnapshotReader {
  const findMany: SnapshotReader['nWSnapshot']['findMany'] = async (args) => {
    const rows = await prisma.nWSnapshot.findMany(args)
    const covers = args.where?.month === undefined || args.where.month === month
    if (!covers || writes.length === 0) return rows
    const missing = writes.filter(
      (w) => !rows.some((r) => r.month === month && r.accountId === w.accountId)
    )
    const accounts = missing.length
      ? await prisma.account.findMany({
          where: { userId, id: { in: missing.map((w) => w.accountId) } },
        })
      : []
    const accountById = new Map(accounts.map((a) => [a.id, a]))
    const at = new Date()
    return overlayCloseWrites(
      rows,
      writes,
      month,
      (row, w) => ({ ...row, balance: new PrismaDecimal(w.balance), notes: w.notes }),
      (w) => {
        const account = accountById.get(w.accountId)
        if (!account) return null
        return {
          id: `preview-${w.accountId}`,
          userId,
          accountId: w.accountId,
          month,
          balance: new PrismaDecimal(w.balance),
          notes: w.notes,
          createdAt: at,
          updatedAt: at,
          account,
        }
      }
    )
  }
  return { nWSnapshot: { findMany } }
}

/**
 * The month's figures as marking it reviewed would save them: the close's
 * Plaid-derived balances are laid over the saved snapshots in memory and the
 * figures computed, so the walkthrough, Recalculate and get_monthly_review
 * show the net worth and goals that "Mark as reviewed" then saves. Read-only:
 * no transaction or month lock. A reviewed month's close writes nothing, so
 * its figures come from its saved balances.
 */
export async function previewFigures(userId: string, month: string): Promise<ReviewFigures> {
  const close = await readMonthClose(prisma, userId, month)
  return computeFigures(userId, month, previewSnapshotReader(userId, month, close.writes))
}

/** A month's review: the saved figures when reviewed, otherwise computed now. */
export async function loadMonthlyReview(userId: string, month: string): Promise<MonthlyReviewView> {
  await assertReviewable(userId, month)
  const row = await prisma.monthlyReview.findUnique({
    where: { userId_month: { userId, month: reviewMonthStart(month) } },
  })
  const reviewed = row?.status === 'REVIEWED'
  const savedFigures = reviewed && row?.figures ? (row.figures as unknown as ReviewFigures) : null

  return {
    month,
    reviewed,
    reviewedAt: row?.reviewedAt ? row.reviewedAt.toISOString() : null,
    notes: row?.notes ?? '',
    figures: savedFigures ?? (await previewFigures(userId, month)),
    saved: savedFigures !== null,
  }
}

/**
 * Mark a month reviewed with its notes. Figures are computed on the server:
 * kept from the saved review unless `recalculate` is set or none are saved.
 *
 * Closing: unless the saved figures are kept, it refuses with
 * MonthCloseBlockedError while anything blocks the close (month-close.ts).
 * Marking a month that is not reviewed yet (first time, or after reopening)
 * writes its Plaid-derived month-end balances before the figures are
 * computed; manual accounts keep their saved snapshots. A reviewed month
 * being recalculated never has its balances rewritten.
 */
export async function markReviewed(
  userId: string,
  month: string,
  /** Undefined keeps the saved notes. */
  notes: string | undefined,
  options: { recalculate?: boolean } = {},
  actor: FinanceActor = 'system'
): Promise<{ month: string; reviewedAt: string; auditId: string }> {
  await assertReviewable(userId, month)
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 10_000))
    throw new Error('Notes are too long')
  const key = { userId, month: reviewMonthStart(month) }

  // Any exchange-rate top-up happens here, never while the lock is held.
  await loadFx()

  // The month's balance lock is held from reading the figures to saving the
  // review, so a month-end balance save cannot land in between. Balance
  // writers commit before releasing it, so computeFigures reads their rows.
  const { at: reviewedAt, auditId } = await withMonthBalanceLock(
    prisma,
    userId,
    month,
    async (tx) => {
      const existing = await tx.monthlyReview.findUnique({
        where: { userId_month: key },
        select: { figures: true, status: true, notes: true, reviewedAt: true },
      })
      const trimmed = notes === undefined ? (existing?.notes ?? '') : notes.trim()
      const reviewed = existing?.status === 'REVIEWED'
      const keep = !options.recalculate && reviewed && existing.figures

      let closed: CloseWrite[] = []
      if (!keep) {
        const close = await readMonthClose(tx, userId, month)
        if (close.blockers.length > 0) throw new MonthCloseBlockedError(close.blockers)
        // planCloseBalances writes nothing for a reviewed month. The same
        // writes and computeFigures as previewFigures, here committed.
        closed = close.writes
        await writeCloseBalances(tx, userId, month, closed)
      }

      const figures = keep
        ? (existing.figures as Prisma.InputJsonValue)
        : ((await computeFigures(userId, month, tx)) as unknown as Prisma.InputJsonValue)

      const at = new Date()
      await tx.monthlyReview.upsert({
        where: { userId_month: key },
        create: { ...key, status: 'REVIEWED', notes: trimmed || null, figures, reviewedAt: at },
        update: { status: 'REVIEWED', notes: trimmed || null, figures, reviewedAt: at },
      })
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'mark_month_reviewed',
        entityType: 'monthly_review',
        entityId: month,
        before: existing
          ? { status: existing.status, notes: existing.notes, reviewedAt: existing.reviewedAt }
          : null,
        after: {
          status: 'REVIEWED',
          notes: trimmed || null,
          reviewedAt: at,
          recalculated: !keep,
          balancesClosed: closed,
        },
      })
      return { at, auditId }
    },
    { timeout: 30_000 }
  )
  return { month, reviewedAt: reviewedAt.toISOString(), auditId }
}

/**
 * Save a month's notes without changing whether it is reviewed. Reviewed
 * months keep their saved figures; the notes are not figures, so the month
 * lock is not needed.
 */
export async function saveReviewNotes(
  userId: string,
  month: string,
  notes: string,
  actor: FinanceActor
): Promise<{ month: string; notes: string; auditId: string }> {
  await assertReviewable(userId, month)
  if (typeof notes !== 'string' || notes.length > 10_000) throw new Error('Notes are too long')
  const key = { userId, month: reviewMonthStart(month) }
  const trimmed = notes.trim()
  return prisma.$transaction(async (tx) => {
    const existing = await tx.monthlyReview.findUnique({
      where: { userId_month: key },
      select: { notes: true },
    })
    await tx.monthlyReview.upsert({
      where: { userId_month: key },
      create: { ...key, status: 'OPEN', notes: trimmed || null },
      update: { notes: trimmed || null },
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'save_review_notes',
      entityType: 'monthly_review',
      entityId: month,
      before: { notes: existing?.notes ?? null },
      after: { notes: trimmed || null },
    })
    return { month, notes: trimmed, auditId }
  })
}

/**
 * Reopen a reviewed month. Its notes and saved figures stay, but it counts as
 * not reviewed again, which also unlocks its month-end balances.
 */
export async function reopenReview(
  userId: string,
  month: string,
  actor: FinanceActor
): Promise<{ month: string }> {
  await assertReviewable(userId, month)
  await withMonthBalanceLock(prisma, userId, month, async (tx) => {
    const where = { userId, month: reviewMonthStart(month), status: 'REVIEWED' as const }
    const before = await tx.monthlyReview.findFirst({
      where,
      select: { status: true, reviewedAt: true },
    })
    if (!before) return
    await tx.monthlyReview.updateMany({ where, data: { status: 'OPEN', reviewedAt: null } })
    await recordAudit(tx, {
      userId,
      actor,
      tool: 'reopen_review',
      entityType: 'monthly_review',
      entityId: month,
      before,
      after: { status: 'OPEN', reviewedAt: null },
    })
  })
  return { month }
}

/** Home notice: last month when it has not been reviewed, else null. */
export async function reviewNoticeFor(userId: string): Promise<ReviewNotice | null> {
  const month = lastFinishedMonth(await readTimeZone(userId))
  const first = await firstReviewMonthFor(userId)
  if (first === null || month < first) return null
  const row = await prisma.monthlyReview.findUnique({
    where: { userId_month: { userId, month: reviewMonthStart(month) } },
    select: { status: true },
  })
  return row?.status === 'REVIEWED' ? null : { month }
}

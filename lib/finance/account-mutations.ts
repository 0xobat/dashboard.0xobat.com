import { readTimeZone } from '@/lib/finance/user-settings'
import { AccountRole, AccountType, type Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { recordAudit, type FinanceActor } from '@/lib/finance/audit'
import { addMonths, monthOf } from '@/lib/finance/budget'
import { ACCOUNT_CURRENCIES } from '@/lib/finance/currency'
import { withMonthBalanceLocks } from '@/lib/finance/month-lock'
import { fail, type WriteFailure, type WriteResult } from '@/lib/finance/mutations'
import { FIRST_REVIEW_MONTH, lastFinishedMonth, reviewMonthStart } from '@/lib/finance/review'
import { startsKeepingTransactions } from '@/lib/plaid/ledger'

/**
 * Account writes, session-free: every function takes the user and records an
 * audit row in the same transaction. Web only: no agent can change an account
 * (spec §6 "Not exposed to any agent").
 */

const name = z.string().trim().min(1).max(100)
const text = (max: number) => z.string().trim().max(max).nullable()

/** A currency the app can convert (ACCOUNT_CURRENCIES); the column defaults to CAD. */
const currency = z.enum(ACCOUNT_CURRENCIES)

const CreateInput = z.strictObject({
  name,
  type: z.nativeEnum(AccountType),
  subtype: text(50).optional(),
  institution: text(100).optional(),
  currency: currency.optional(),
  tracksCashflow: z.boolean().optional(),
})
export type AccountInput = z.input<typeof CreateInput>

/**
 * The only fields an edit may set. Server action input is whatever the client
 * sends, so anything else (owner, closing date, a nested write) is refused
 * rather than handed to Prisma.
 */
const PatchInput = z
  .strictObject({
    name,
    type: z.nativeEnum(AccountType),
    // Null clears the column; leaving it out keeps it.
    subtype: text(50),
    institution: text(100),
    /**
     * Hand-made accounts only: a bank-linked one keeps what its bank reports.
     * Relabels the account; saved transactions and balances are not converted.
     */
    currency,
    isActive: z.boolean(),
    sortOrder: z.number().int(),
    tracksCashflow: z.boolean(),
    /** What the money is for (lib/finance/saving.ts). */
    role: z.nativeEnum(AccountRole),
  })
  .partial()
export type AccountPatch = z.input<typeof PatchInput>

const ACCOUNT_SELECT = {
  id: true,
  name: true,
  type: true,
  subtype: true,
  institution: true,
  currency: true,
  isActive: true,
  closedAt: true,
  sortOrder: true,
  tracksCashflow: true,
  countsAsRunway: true,
  role: true,
} as const

type AccountView = Prisma.AccountGetPayload<{ select: typeof ACCOUNT_SELECT }>

const notFound = () => fail('NOT_FOUND', 'Account not found')

const invalid = (error: z.ZodError): WriteFailure => {
  const issue = error.issues[0]
  return fail('INVALID_INPUT', `${issue?.path.join('.') || 'account'}: ${issue?.message}`)
}

export async function createAccount(
  userId: string,
  input: AccountInput,
  actor: FinanceActor
): Promise<WriteResult<AccountView>> {
  const parsed = CreateInput.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  return prisma.$transaction(async (tx) => {
    const last = await tx.account.aggregate({ where: { userId }, _max: { sortOrder: true } })
    const account = await tx.account.create({
      data: {
        tracksCashflow: false,
        ...parsed.data,
        userId,
        sortOrder: (last._max.sortOrder ?? 0) + 1,
      },
      select: ACCOUNT_SELECT,
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'create_account',
      entityType: 'account',
      entityId: account.id,
      after: account,
    })
    return { ok: true as const, result: account, auditId }
  })
}

export async function updateAccount(
  userId: string,
  id: string,
  patch: AccountPatch,
  actor: FinanceActor
): Promise<WriteResult<AccountView>> {
  if (typeof id !== 'string') return notFound()
  const parsed = PatchInput.safeParse(patch)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  return prisma.$transaction(async (tx) => {
    const before = await tx.account.findFirst({ where: { id, userId }, select: ACCOUNT_SELECT })
    if (!before) return notFound()
    if (data.isActive && before.closedAt) {
      return fail('INVALID_INPUT', 'This account is closed, so it cannot be shown again')
    }
    if (data.currency !== undefined && data.currency !== before.currency) {
      // Active links, as Settings › Accounts reads them to decide whether to offer the field.
      const linked = await tx.plaidAccount.count({ where: { accountId: id, isActive: true } })
      if (linked > 0) {
        return fail('INVALID_INPUT', 'A bank-linked account keeps the currency its bank reports')
      }
    }
    const after = await tx.account.update({
      where: { id, userId },
      data,
      select: ACCOUNT_SELECT,
    })

    // An account that now keeps its Plaid rows (a savings role, say) had them
    // skipped until now: reset its Items' cursors so the next sync fetches them.
    // updatedAt is set explicitly: a sync already running checks it before
    // saving its own cursor (saveSyncCursor), so it cannot undo this reset.
    if (startsKeepingTransactions(before, after)) {
      await tx.plaidItem.updateMany({
        where: { userId, plaidAccounts: { some: { accountId: id } } },
        data: { syncCursor: null, updatedAt: new Date() },
      })
    }
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'update_account',
      entityType: 'account',
      entityId: id,
      before,
      after,
    })
    return { ok: true as const, result: after, auditId }
  })
}

/** Whether a cash or investment account counts toward personal runway. */
export async function setCountsAsRunway(
  userId: string,
  id: string,
  countsAsRunway: boolean,
  actor: FinanceActor
): Promise<WriteResult<{ id: string; countsAsRunway: boolean }>> {
  if (typeof id !== 'string') return notFound()
  return prisma.$transaction(async (tx) => {
    const before = await tx.account.findFirst({
      where: { id, userId, type: { in: ['CASH', 'INVESTMENT'] } },
      select: { countsAsRunway: true },
    })
    if (!before) return notFound()
    await tx.account.update({ where: { id, userId }, data: { countsAsRunway } })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'set_counts_as_runway',
      entityType: 'account',
      entityId: id,
      before,
      after: { countsAsRunway },
    })
    return { ok: true as const, result: { id, countsAsRunway }, auditId }
  })
}

// ============================================================================
// REMOVING AN ACCOUNT
// ============================================================================

export type AccountRemoval =
  /** A bank connection still feeds it: disconnect the bank first. */
  | { kind: 'linked'; institutions: string[] }
  /** No transactions, balances or imports: the row itself can go. */
  | { kind: 'delete' }
  /**
   * Closed: counts through `keptThrough`, and `excluding` later rows stop
   * counting. `reviewed` is false when no month has been reviewed yet, so
   * `keptThrough` is only the month before the first reviewable one and the
   * account counts nowhere: the confirmation then names no month.
   */
  | { kind: 'close'; keptThrough: string; reviewed: boolean; excluding: number }

/** Rows of the account dated after the last month it still counts in. */
const laterRows = (
  userId: string,
  accountId: string,
  keptThrough: string
): Prisma.TransactionWhereInput => ({
  userId,
  accountId,
  date: { gte: reviewMonthStart(addMonths(keptThrough, 1)) },
  isExcluded: false,
})

async function readRemoval(
  db: Prisma.TransactionClient,
  userId: string,
  id: string
): Promise<AccountRemoval> {
  // Every read names the owner as well as the account, so an id that is not
  // the user's own account finds nothing.
  const linked = await db.plaidAccount.findMany({
    where: { accountId: id, account: { userId } },
    select: { plaidItem: { select: { institutionName: true } } },
  })
  if (linked.length > 0) {
    const names = linked.map((p) => p.plaidItem.institutionName)
    return { kind: 'linked', institutions: [...new Set(names.filter((n) => n !== null))] }
  }

  const owned = { accountId: id, account: { userId } }
  const history = await Promise.all([
    db.transaction.count({ where: { accountId: id, userId } }),
    db.nWSnapshot.count({ where: owned }),
    db.accountBalanceDay.count({ where: owned }),
    db.importBatch.count({ where: { accountId: id, userId } }),
  ])
  if (history.every((n) => n === 0)) return { kind: 'delete' }

  // Everything through the latest reviewed month stays as it was reviewed.
  const reviewed = await db.monthlyReview.findFirst({
    where: { userId, status: 'REVIEWED' },
    orderBy: { month: 'desc' },
    select: { month: true },
  })
  const keptThrough = reviewed ? monthOf(reviewed.month) : addMonths(FIRST_REVIEW_MONTH, -1)
  const excluding = await db.transaction.count({ where: laterRows(userId, id, keptThrough) })
  return { kind: 'close', keptThrough, reviewed: reviewed !== null, excluding }
}

/** What removeAccount would do, for the confirmation. Null when it is not the user's. */
export async function accountRemoval(userId: string, id: string): Promise<AccountRemoval | null> {
  // A server action's argument is whatever the client sent: only a plain id is looked up.
  if (typeof id !== 'string') return null
  const owned = await prisma.account.count({ where: { id, userId } })
  return owned ? readRemoval(prisma, userId, id) : null
}

/**
 * Remove an account (owner decision, 2026-12-26). One with history is closed,
 * not erased: every reviewed month keeps its balances and transactions, so past
 * net worth and reviews do not move, and from the next month on it counts
 * nowhere. Its later transactions stay in the ledger, excluded. The audit row
 * lists them, so the close can be undone. An account with no history is deleted.
 */
export async function removeAccount(
  userId: string,
  id: string,
  actor: FinanceActor
): Promise<WriteResult<{ id: string; deleted: boolean; closedAt: string | null }>> {
  if (typeof id !== 'string') return notFound()
  // Held for every month a review could be marked or reopened in, so the
  // latest reviewed month cannot change between reading it and closing.
  const months: string[] = []
  const last = lastFinishedMonth(await readTimeZone(userId))
  for (let m = FIRST_REVIEW_MONTH; m <= last; m = addMonths(m, 1)) months.push(m)

  return withMonthBalanceLocks(
    prisma,
    userId,
    months,
    async (tx) => {
      // Nothing can be filed to the account, or link it to a bank, until this ends.
      await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`
      const before = await tx.account.findFirst({ where: { id, userId }, select: ACCOUNT_SELECT })
      if (!before) return notFound()
      const removal = await readRemoval(tx, userId, id)
      if (removal.kind === 'linked') {
        return fail('INVALID_INPUT', 'Disconnect the bank first, then delete the account')
      }

      // Neither has a foreign key to the account, so both would keep pointing at it.
      const settings = await tx.settings.updateMany({
        where: { userId, chequingAccountId: id },
        data: { chequingAccountId: null },
      })
      const recurring = await tx.recurringStream.findMany({
        where: { userId, accountId: id, status: { not: 'IGNORED' } },
        select: { id: true, status: true },
      })
      await tx.recurringStream.updateMany({
        where: { userId, id: { in: recurring.map((r) => r.id) } },
        data: { status: 'IGNORED' },
      })
      const links = { wasChequingAccount: settings.count > 0, recurring }

      if (removal.kind === 'delete') {
        // Its account-only rules and goal links go with it (onDelete: Cascade).
        const rules = await tx.categorizationRule.findMany({
          where: { userId, accountId: id },
          select: { id: true },
        })
        const goals = await tx.goalAccount.findMany({
          where: { accountId: id },
          select: { goalId: true },
        })
        await tx.account.deleteMany({ where: { id, userId } })
        const auditId = await recordAudit(tx, {
          userId,
          actor,
          tool: 'delete_account',
          entityType: 'account',
          entityId: id,
          before: {
            ...before,
            ...links,
            ruleIds: rules.map((r) => r.id),
            goalIds: goals.map((g) => g.goalId),
          },
        })
        return { ok: true as const, result: { id, deleted: true, closedAt: null }, auditId }
      }

      const lastDay = new Date(reviewMonthStart(addMonths(removal.keptThrough, 1)))
      lastDay.setUTCDate(0)
      // An account that closed earlier keeps its own closing day.
      const closedAt = before.closedAt && before.closedAt < lastDay ? before.closedAt : lastDay
      const later = laterRows(userId, id, removal.keptThrough)
      const excluded = await tx.transaction.findMany({ where: later, select: { id: true } })
      await tx.transaction.updateMany({ where: later, data: { isExcluded: true } })
      await tx.account.update({ where: { id, userId }, data: { isActive: false, closedAt } })

      const closedDay = closedAt.toISOString().slice(0, 10)
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'close_account',
        entityType: 'account',
        entityId: id,
        before: { isActive: before.isActive, closedAt: before.closedAt, ...links },
        after: {
          isActive: false,
          closedAt: closedDay,
          excludedIds: excluded.map((t) => t.id),
        },
      })
      return { ok: true as const, result: { id, deleted: false, closedAt: closedDay }, auditId }
    },
    { timeout: 60_000 }
  )
}

import { z } from 'zod'
import { decodeCursor } from './api-shape'
import { isCalendarDay } from './calendar-day'

/**
 * Query and body schemas for the finance API. Pure, so the parsing
 * rules are pinned by tests/unit/finance-api-read.spec.ts and
 * tests/unit/finance-api-write.spec.ts. Every schema is strict: a typo'd
 * param is a 400, never a silently ignored filter.
 */

export const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be a month as YYYY-MM')
export const DAY = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a day as YYYY-MM-DD')
  .refine(isCalendarDay, 'is not a real date')

const id = z.string().min(1).max(64)
const bool = z.enum(['true', 'false']).transform((v) => v === 'true')
const money = z.coerce.number().finite()

/** Takes no parameters. */
export const NoQuery = z.object({}).strict()

function rangeOk(v: { from?: string; to?: string }) {
  return !v.from || !v.to || v.from <= v.to
}

export const TransactionsQuery = z
  .object({
    month: MONTH.optional(),
    from: DAY.optional(),
    to: DAY.optional(),
    accountId: id.optional(),
    categoryId: id.optional(),
    merchant: z.string().trim().min(1).max(200).optional(),
    q: z.string().trim().min(1).max(200).optional(),
    minAmount: money.optional(),
    maxAmount: money.optional(),
    needsReview: bool.optional(),
    uncategorizedOnly: bool.optional(),
    transferFilter: z.enum(['all', 'only', 'exclude']).optional(),
    hiddenFilter: z.enum(['all', 'only', 'exclude']).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    /** Older name for limit. */
    take: z.coerce.number().int().min(1).max(200).optional(),
    cursor: z
      .string()
      .min(1)
      .max(200)
      .refine((c) => decodeCursor(c) !== null, 'is not a cursor from an earlier page')
      .optional(),
  })
  .strict()
  .refine((v) => (v.from === undefined) === (v.to === undefined), {
    message: 'from and to go together',
    path: ['from'],
  })
  .refine(rangeOk, { message: 'from must be on or before to', path: ['from'] })
  .refine(
    (v) => v.minAmount === undefined || v.maxAmount === undefined || v.minAmount <= v.maxAmount,
    { message: 'minAmount must be at most maxAmount', path: ['minAmount'] }
  )

export const SpendingQuery = z
  .object({
    from: DAY,
    to: DAY,
    by: z.enum(['category', 'group', 'merchant']).default('category'),
  })
  .strict()
  .refine(rangeOk, { message: 'from must be on or before to', path: ['from'] })
  .refine(
    (v) =>
      new Date(`${v.to}T00:00:00Z`).getTime() - new Date(`${v.from}T00:00:00Z`).getTime() <=
      3 * 366 * 86_400_000,
    { message: 'the period can be at most three years', path: ['to'] }
  )

export const CashFlowQuery = z
  .object({ months: z.coerce.number().int().min(1).max(36).default(12) })
  .strict()

export const BudgetQuery = z.object({ month: MONTH }).strict()

export const UncategorizedQuery = z
  .object({
    month: MONTH.optional(),
    take: z.coerce.number().int().positive().max(500).optional(),
  })
  .strict()

export const GoalsQuery = z.object({ archived: bool.optional() }).strict()

export const MonthParam = z.object({ month: MONTH }).strict()

/** Query params as a plain object for a schema. */
export function queryOf(request: Request): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams)
}

// ============================================================================
// WRITE BODIES
// ============================================================================

const CATEGORY_TYPE = z.enum(['INCOME', 'FIXED', 'INVESTMENT', 'PERSONAL', 'TRANSFER'])
const VARIABILITY = z.enum(['FIXED', 'FLEXIBLE', 'NON_MONTHLY'])
const BUCKET = z.enum(['FIXED', 'BUILD', 'GOALS', 'SPENDING'])
const dryRunFields = {
  /** Count and sample what would change; write nothing. */
  dryRun: z.boolean().optional(),
  /** The id a dry run returned, required when the write touches more than 25 rows. */
  dryRunId: z.string().min(1).max(1000).optional(),
}

/** The params a dry run is bound to: the body without dryRun and dryRunId. */
export function dryRunParams<T extends { dryRun?: boolean; dryRunId?: string }>(
  body: T
): Omit<T, 'dryRun' | 'dryRunId'> {
  const { dryRun: _dryRun, dryRunId: _dryRunId, ...params } = body
  return params
}

export const EmptyBody = z.object({}).strict()

/** POST /import-batches/{id}/publish: nothing but the dry-run fields. */
export const PublishBody = z.object(dryRunFields).strict()

export const TransactionPatchBody = z
  .object({
    categoryId: id.nullable().optional(),
    merchantName: z.string().trim().min(1).max(500).optional(),
    notes: z.string().max(10_000).nullable().optional(),
    excluded: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'send at least one of categoryId, merchantName, notes, excluded',
  })

/** The transaction filters a bulk write can select by (GET /api/finance/transactions' names). */
export const BulkFilter = z
  .object({
    month: MONTH.optional(),
    from: DAY.optional(),
    to: DAY.optional(),
    accountId: id.optional(),
    categoryId: id.optional(),
    merchant: z.string().trim().min(1).max(200).optional(),
    q: z.string().trim().min(1).max(200).optional(),
    minAmount: z.number().finite().optional(),
    maxAmount: z.number().finite().optional(),
    needsReview: z.boolean().optional(),
  })
  .strict()
  // needsReview: false narrows nothing, so it does not count as a filter.
  .refine((v) => Object.values(v).some((x) => x !== undefined && x !== false), {
    message: 'give at least one filter; to change every transaction, narrow it down first',
  })
  .refine((v) => (v.from === undefined) === (v.to === undefined), {
    message: 'from and to go together',
    path: ['from'],
  })
  .refine(rangeOk, { message: 'from must be on or before to', path: ['from'] })

export const BulkCategoryBody = z
  .object({
    categoryId: id,
    /** At most 1,000, so the body stays under the 64 KB cap; select more by filter. */
    ids: z.array(id).min(1).max(1000).optional(),
    filter: BulkFilter.optional(),
    ...dryRunFields,
  })
  .strict()
  .refine((v) => (v.ids === undefined) !== (v.filter === undefined), {
    message: 'give exactly one of ids or filter',
    path: ['ids'],
  })

export const CategoryCreateBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    type: CATEGORY_TYPE,
    groupId: id.nullable().optional(),
    variability: VARIABILITY.nullable().optional(),
    bucket: BUCKET.nullable().optional(),
    rollover: z.boolean().optional(),
    excludeFromBudget: z.boolean().optional(),
  })
  .strict()

export const CategoryPatchBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    groupId: id.nullable().optional(),
    variability: VARIABILITY.nullable().optional(),
    bucket: BUCKET.nullable().optional(),
    rollover: z.boolean().optional(),
    excludeFromBudget: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'send at least one field to change',
  })

const ruleConditionFields = {
  field: z.enum(['MERCHANT', 'STATEMENT']).optional(),
  /** REGEX is not offered: rules are contains or exact matches. */
  matchType: z.enum(['CONTAINS', 'EXACT']).optional(),
  patternType: z.enum(['keyword', 'regex']).optional(),
  amountOp: z.enum(['EQ', 'GT', 'LT']).nullable().optional(),
  /** Signed: money out negative. */
  amountValue: z
    .union([z.number().finite(), z.string().max(20)])
    .nullable()
    .optional(),
  accountId: id.nullable().optional(),
  /** Also recategorise matching past transactions (not hand-set ones). */
  applyToPast: z.boolean().optional(),
  ...dryRunFields,
}

export const RuleCreateBody = z
  .object({
    pattern: z.string(),
    categoryId: id,
    priority: z.number().int().optional(),
    ...ruleConditionFields,
  })
  .strict()

export const RulePatchBody = z
  .object({
    pattern: z.string().optional(),
    categoryId: id.optional(),
    priority: z.number().int().optional(),
    isActive: z.boolean().optional(),
    ...ruleConditionFields,
  })
  .strict()
  // Switching a rule off and applying it to past rows in one call contradict each other.
  .refine((v) => !(v.applyToPast && v.isActive === false), {
    message: 'an inactive rule is not applied to past transactions; drop applyToPast or isActive',
    path: ['applyToPast'],
  })

export const BudgetPutBody = z
  .object({
    month: MONTH,
    categoryId: id.optional(),
    groupId: id.optional(),
    /** Null removes the line; 0 stores a zero budget. */
    amount: z.number().finite().min(0).max(9_999_999_999).nullable(),
  })
  .strict()
  .refine((v) => (v.categoryId === undefined) !== (v.groupId === undefined), {
    message: 'give exactly one of categoryId or groupId',
    path: ['categoryId'],
  })

const goalFields = {
  title: z.string().trim().min(1).max(255),
  kind: z.enum(['SAVINGS', 'NET_WORTH', 'REVENUE', 'CUSTOM']),
  targetValue: z.number().finite().positive().nullable(),
  targetDate: DAY.nullable(),
  /** SAVINGS only: the accounts whose balances count. */
  accountIds: z.array(id).max(50),
  /** REVENUE only: track revenue this year to date (default) or this month. */
  revenuePeriod: z.enum(['year', 'month']),
  /** The budget category that feeds the goal; null for none. */
  categoryId: id.nullable(),
}

export const GoalCreateBody = z
  .object({
    ...goalFields,
    targetValue: goalFields.targetValue.optional(),
    targetDate: goalFields.targetDate.optional(),
    accountIds: goalFields.accountIds.optional(),
    revenuePeriod: goalFields.revenuePeriod.optional(),
    categoryId: goalFields.categoryId.optional(),
  })
  .strict()

export const GoalPatchBody = z
  .object({
    title: goalFields.title.optional(),
    kind: goalFields.kind.optional(),
    targetValue: goalFields.targetValue.optional(),
    targetDate: goalFields.targetDate.optional(),
    accountIds: goalFields.accountIds.optional(),
    revenuePeriod: goalFields.revenuePeriod.optional(),
    categoryId: goalFields.categoryId.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'send at least one field to change',
  })

export const ReviewNotesBody = z.object({ notes: z.string().max(10_000) }).strict()

export const ReviewedBody = z
  .object({
    /** Omitted keeps the saved notes. */
    notes: z.string().max(10_000).optional(),
    /** Recompute figures even when the month already has saved ones. */
    recalculate: z.boolean().optional(),
  })
  .strict()

// ============================================================================
// BUSINESS SNAPSHOTS
// ============================================================================

/** How far ahead of the server clock a snapshot's takenAt may be (clock skew). */
export const SNAPSHOT_FUTURE_SLACK_MS = 5 * 60_000
/** Oldest takenAt the write accepts. */
export const SNAPSHOT_MAX_AGE_DAYS = 31

const magnitude = (max: number) => z.number().finite().min(0).max(max)

export const BusinessSnapshotBody = z
  .object({
    /** When Venn was read. Default now. */
    takenAt: z.iso.datetime({ offset: true }).optional(),
    source: z.literal('venn').optional(),
    /** Venn reports each currency on its own; this snapshot is CAD only. */
    currency: z.literal('CAD').optional(),
    cash: z.number().finite().min(-1e9).max(1e9),
    spendMtd: magnitude(1e9),
    revenueMtd: magnitude(1e9),
    revenueYtd: magnitude(1e10),
    unpaidInvoices: magnitude(1e9),
    unpaidInvoiceCount: z.number().int().min(0).max(100_000).optional(),
    topSpend: z
      .array(
        z
          .object({
            /** Venn counterparty text, stored as data. */
            label: z.string().trim().min(1).max(120),
            amount: magnitude(1e9),
          })
          .strict()
      )
      .max(10),
    months: z
      .array(
        z.object({ month: MONTH, moneyIn: magnitude(1e10), moneyOut: magnitude(1e10) }).strict()
      )
      .min(3)
      .max(24),
    /** What the Venn tools returned, for debugging. Stored, never read back. */
    raw: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((v) => v.revenueYtd >= v.revenueMtd, {
    message: 'revenueYtd must be at least revenueMtd',
    path: ['revenueYtd'],
  })
  .refine((v) => new Set(v.months.map((m) => m.month)).size === v.months.length, {
    message: 'each month may appear once',
    path: ['months'],
  })

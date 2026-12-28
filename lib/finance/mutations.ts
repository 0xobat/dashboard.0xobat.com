import { Prisma } from '@prisma/client'
import type {
  AmountOp,
  BudgetBucket,
  CategorySource,
  CategorizationRule,
  CategoryType,
  CategoryVariability,
  GoalKind,
  RuleField,
  RuleMatchType,
} from '@prisma/client'
import { prisma, serialize } from '@/lib/prisma'
import {
  handSetCategory,
  handToggleTransfer,
  RULE_REPLACEABLE,
  rowsToRecategorise,
  ruleUpdateWhere,
} from '@/lib/finance/apply-rule'
import { transactionWhere } from '@/lib/finance/queries'
import { addMonths, monthOf } from '@/lib/finance/budget'
import { bucketAllowed, bucketOf, budgetMove, isTransferBucket } from '@/lib/finance/budget-buckets'
import {
  bucketTransfersWhere,
  BUDGET_MONTH_RE,
  budgetActualsWhere,
  filterWindow,
  monthStart as budgetMonthStart,
} from '@/lib/finance/budget-month'
import {
  goalDeleteProblem,
  validateGoalInput,
  type GoalFormInput,
} from '@/lib/finance/goal-progress'
import { publishBatch, REVIEW_FLAGS } from '@/lib/import/pipeline'
import {
  defaultRulePriority,
  ruleConditionKey,
  type MatchableRule,
  type RuleConditionFields,
} from '@/lib/import/rules'
import { activeCategoryById } from '@/lib/finance/category-resolve'
import { recordAudit, type FinanceActor } from '@/lib/finance/audit'
import { REVENUE_MONTHLY_UNIT, revenueGoalPeriod } from '@/lib/finance/business'
import { toTransactionFilters, type ApiTransactionFilter } from '@/lib/finance/api-shape'
import { resolveAmountCondition, ruleStateFingerprint } from '@/lib/finance/rule-conditions'

/**
 * Session-free finance writes (design.md §2.2).
 *
 * Every function takes an explicit `userId` and scopes its Prisma write by it,
 * so a caller can never touch another user's row. Session-free by design — do
 * NOT add `getCurrentUserId` here (same rule as lib/plaid/sync-all.ts).
 *
 * Every write records an audit row (lib/finance/audit.ts) with its actor in
 * the same database transaction as the change. Money movement, linking or
 * unlinking a bank, deleting a category and account mutation are never exposed
 * to an agent (spec §6 "Not exposed to any agent"), and nothing hard-deletes a
 * ledger row.
 *
 * The server actions in `actions/finance/transactions.ts` and
 * `actions/categorization-rules.ts` call into this module — the Transfer-binding
 * rule in particular exists exactly once, here.
 */

// ============================================================================
// RETURN SHAPES (the HTTP contract — see design.md §2.3)
// ============================================================================

export interface RecategorizeResult {
  success: true
  transactionId: string
  categoryId: string | null
  /** null when categoryId was null — the flag is deliberately left untouched. */
  isTransfer: boolean | null
  auditId: string
}

/**
 * The caller is an agent, so the message is its only feedback channel. Naming
 * the discovery route turns a dead end into a recoverable one: a real agent hit
 * this, could not enumerate categories, and had to stop and ask the user for an
 * id it should have been able to look up.
 */
const CATEGORY_NOT_FOUND_HINT =
  'Category not found. List valid categories with GET /api/finance/categories and use an id from there.'

export type RecategorizeErrorCode = 'CATEGORY_NOT_FOUND'

export type RecategorizeTransactionResult =
  | RecategorizeResult
  | { success: false; code: RecategorizeErrorCode; error: string }

export type CreateRuleErrorCode =
  | 'PATTERN_TOO_LONG'
  | 'PATTERN_EMPTY'
  | 'CATEGORY_NOT_FOUND'
  | 'DUPLICATE_PATTERN'
  | 'REGEX_UNSUPPORTED'

export type CreateCategorizationRuleResult =
  | { success: true; rule: CategorizationRuleView; auditId: string; applied: RuleRun | null }
  | { success: false; code: CreateRuleErrorCode; error: string; existingRuleId?: string }

export type CategorizationRuleView = CategorizationRule & {
  category: { id: string; name: string; type: CategoryType }
}

/** Max pattern length — the column is VarChar(255); the app caps well below it. */
const MAX_PATTERN_LENGTH = 200

/**
 * The rule APIs still take the old `'keyword' | 'regex'` vocabulary; the column
 * is now `matchType`. A keyword was always a contains match.
 */
export function toMatchType(patternType: 'keyword' | 'regex' | undefined): RuleMatchType {
  return patternType === 'regex' ? 'REGEX' : 'CONTAINS'
}

// ============================================================================
// TRANSFER BINDING
// ============================================================================

/**
 * The user's Transfer category, or null when they have none.
 *
 * Matched on type TRANSFER, its own CategoryType — the type filter still matters
 * because `@@unique([userId, name, type])` permits a same-named category under
 * another type (the seed already does this with "Reimbursements", which exists
 * under both INCOME and PERSONAL).
 */
export async function findTransferCategoryId(userId: string): Promise<string | null> {
  const cat = await prisma.category.findFirst({
    where: { userId, name: 'Transfer', type: 'TRANSFER', isActive: true },
    select: { id: true },
  })
  return cat?.id ?? null
}

/**
 * Whether filing a row under a category makes it a transfer: any TRANSFER-type
 * category does ("Credit Card Payment" as much as "Transfer"), by hand as by
 * rule (applyRuleToRows) or import.
 */
const isTransferType = (type: CategoryType): boolean => type === 'TRANSFER'

// ============================================================================
// WRITES
// ============================================================================

/**
 * Set a single transaction's category.
 * Extracted from actions/finance/transactions.ts updateTransactionCategory.
 *
 * Two-way binding with isTransfer (isTransferType):
 *   - category of type TRANSFER  → isTransfer = true
 *   - category of any other type → isTransfer = false
 *   - categoryId is null         → leave isTransfer alone
 *     (the user cleared the category but didn't say it isn't a transfer;
 *     `isTransfer=true && categoryId=null` is a valid intermediate state)
 *
 * Note: because lib/plaid/sync.ts only assigns a category when the existing one
 * is null, an explicit recategorize is permanently sticky — no later sync will
 * revisit it. That is intended (design.md §2.3).
 *
 * Throws when the transaction does not exist or belongs to another user — the
 * update is scoped by userId, so a foreign id can never be written.
 */
export async function recategorizeTransaction(
  userId: string,
  transactionId: string,
  categoryId: string | null,
  actor: FinanceActor,
  tool = 'recategorize_transaction'
): Promise<RecategorizeTransactionResult> {
  let isTransferUpdate: { isTransfer?: boolean } = {}
  if (categoryId !== null) {
    // Verified before the write, matching createCategorizationRule below.
    //
    // Without this an unknown id reaches the FK and Prisma raises P2003, which
    // surfaced as a raw 500 carrying the Prisma error string — for what is the
    // likeliest agent mistake on this route, a typo'd or stale category id. The
    // caller is an agent, so the message is its only feedback channel; it needs
    // "category not found", not a constraint name.
    //
    // Scoping by userId also means a foreign category can never be bound, which
    // the transaction-level userId scope alone did not cover.
    const category = await prisma.category.findFirst({
      where: { id: categoryId, userId },
      select: { type: true },
    })
    if (!category) {
      return { success: false, code: 'CATEGORY_NOT_FOUND', error: CATEGORY_NOT_FOUND_HINT }
    }

    isTransferUpdate = { isTransfer: isTransferType(category.type) }
  }

  const auditId = await prisma.$transaction(async (tx) => {
    const before = await tx.transaction.findFirst({
      where: { id: transactionId, userId },
      select: { categoryId: true, categorySource: true, isTransfer: true },
    })
    // Scoped by userId: a foreign or unknown id throws P2025 (404 at the route).
    await tx.transaction.update({
      where: {
        id: transactionId,
        userId, // Ensure user owns this transaction
      },
      data: {
        ...handSetCategory(categoryId),
        ...isTransferUpdate,
      },
    })
    return recordAudit(tx, {
      userId,
      actor,
      tool,
      entityType: 'transaction',
      entityId: transactionId,
      before,
      after: { ...handSetCategory(categoryId), ...isTransferUpdate },
    })
  })

  return {
    success: true,
    transactionId,
    categoryId,
    isTransfer: isTransferUpdate.isTransfer ?? null,
    auditId,
  }
}

/**
 * Create a categorization rule so the category sticks on future syncs
 * (preferred over recategorising one row at a time).
 * Extracted from actions/categorization-rules.ts createRule.
 *
 * The same text may be used again with another amount, account, field or match
 * type. A rule with the same text and conditions as an existing one comes back
 * as a DUPLICATE_PATTERN result carrying that rule's id. Nothing here
 * overwrites an existing rule; the caller decides.
 */
export async function createCategorizationRule(
  userId: string,
  pattern: string,
  categoryId: string,
  actor: FinanceActor,
  opts?: {
    patternType?: 'keyword' | 'regex'
    priority?: number
    /** Overrides `patternType` when set (the rules editor's richer conditions). */
    matchType?: RuleMatchType
    field?: RuleField
    amountOp?: AmountOp | null
    amountValue?: Prisma.Decimal | null
    accountId?: string | null
    /**
     * Past rows to recategorise with it (planRuleOnPast), in the same
     * transaction: if the run fails the rule is not created either, so the
     * call can simply be made again.
     */
    applyTo?: RulePlan
  }
): Promise<CreateCategorizationRuleResult> {
  const trimmed = pattern.trim()
  if (trimmed.length === 0) {
    return { success: false, code: 'PATTERN_EMPTY', error: 'Pattern is required' }
  }
  if (trimmed.length > MAX_PATTERN_LENGTH) {
    return {
      success: false,
      code: 'PATTERN_TOO_LONG',
      error: `Pattern too long (max ${MAX_PATTERN_LENGTH} characters)`,
    }
  }

  const matchType = opts?.matchType ?? toMatchType(opts?.patternType)
  if (matchType === 'REGEX') {
    return {
      success: false,
      code: 'REGEX_UNSUPPORTED',
      error: 'Regex rules are not supported. Use a keyword (contains) or exact match.',
    }
  }

  const category = await prisma.category.findFirst({
    where: { id: categoryId, userId },
    select: { id: true },
  })
  if (!category) {
    return { success: false, code: 'CATEGORY_NOT_FOUND', error: CATEGORY_NOT_FOUND_HINT }
  }

  const conditions: RuleConditionFields = {
    pattern: trimmed,
    matchType,
    field: opts?.field ?? 'MERCHANT',
    amountOp: opts?.amountOp ?? null,
    amountValue: opts?.amountOp ? (opts.amountValue ?? null) : null,
    accountId: opts?.accountId ?? null,
  }
  const rules = await prisma.categorizationRule.findMany({
    where: { userId },
    select: RULE_SELECT,
  })
  const existing = sameConditions(conditions, rules)
  if (existing) {
    return {
      success: false,
      code: 'DUPLICATE_PATTERN',
      error: duplicateRuleError(trimmed),
      existingRuleId: existing.id,
    }
  }

  const priority = opts?.priority ?? defaultRulePriority(rules)

  const applyTo = opts?.applyTo
  const write = async (tx: Prisma.TransactionClient) => {
    const rule = await tx.categorizationRule.create({
      data: { userId, ...conditions, categoryId, priority },
      include: {
        category: {
          select: { id: true, name: true, type: true },
        },
      },
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'create_rule',
      entityType: 'rule',
      entityId: rule.id,
      after: ruleAuditView(rule),
    })
    const applied = applyTo
      ? await writeRuleRun(tx, userId, rule, applyTo, actor, 'create_rule')
      : null
    return { rule, auditId, applied }
  }
  const { rule, auditId, applied } = await prisma.$transaction(
    write,
    applyTo ? { timeout: RULE_RUN_TIMEOUT } : undefined
  )

  return { success: true, rule: serialize(rule), auditId, applied }
}

/** The rule in `rules` that matches exactly the rows `rule` would, if any. */
function sameConditions<R extends RuleConditionFields>(
  rule: RuleConditionFields,
  rules: readonly R[]
): R | undefined {
  const key = ruleConditionKey(rule)
  return rules.find((r) => ruleConditionKey(r) === key)
}

const duplicateRuleError = (pattern: string) =>
  `A rule for "${pattern}" with the same conditions already exists`

/** Prisma's unique-constraint violation, without importing the error class. */
function isUniqueConstraintError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2002'
}

// ============================================================================
// SHARED WRITE RESULT
// ============================================================================

/**
 * What the newer writes return. A failure carries a code the route maps to a
 * status and a message written for the caller (an agent or the screen).
 */
export type WriteErrorCode =
  | 'NOT_FOUND'
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_IN_USE'
  | 'GROUP_NOT_FOUND'
  | 'GROUP_TYPE_MISMATCH'
  | 'ACCOUNT_NOT_FOUND'
  | 'DUPLICATE_NAME'
  | 'DUPLICATE_PATTERN'
  | 'INVALID_INPUT'
  | 'TOO_MANY_ROWS'
  | 'NOT_STAGED'
  | 'CHECKS_FAILED'
  | 'MONTH_NOT_REVIEWABLE'

export interface WriteFailure {
  ok: false
  code: WriteErrorCode
  error: string
  details?: Record<string, unknown>
}

export type WriteResult<T> = { ok: true; result: T; auditId: string } | WriteFailure

export const fail = (
  code: WriteErrorCode,
  error: string,
  details?: Record<string, unknown>
): WriteFailure => ({ ok: false, code, error, ...(details ? { details } : {}) })

/** A rule as the audit log keeps it: the conditions, not the relations. */
function ruleAuditView(r: {
  pattern: string
  field: RuleField
  matchType: RuleMatchType
  amountOp: AmountOp | null
  amountValue: Prisma.Decimal | null
  accountId: string | null
  categoryId: string
  priority: number
  isActive?: boolean
}) {
  return {
    pattern: r.pattern,
    field: r.field,
    matchType: r.matchType,
    amountOp: r.amountOp,
    amountValue: r.amountValue === null ? null : Number(r.amountValue),
    accountId: r.accountId,
    categoryId: r.categoryId,
    priority: r.priority,
    ...(r.isActive === undefined ? {} : { isActive: r.isActive }),
  }
}

// ============================================================================
// TRANSACTIONS
// ============================================================================

export interface TransactionPatch {
  /** null clears the category. */
  categoryId?: string | null
  /** The merchant text (the row's description). */
  merchantName?: string
  /** null or empty clears the notes. */
  notes?: string | null
  excluded?: boolean
}

const TXN_AUDIT_SELECT = {
  categoryId: true,
  categorySource: true,
  isTransfer: true,
  description: true,
  notes: true,
  isExcluded: true,
} as const

/**
 * Edit one transaction: category (marked USER, with the Transfer binding of
 * recategorizeTransaction), merchant name, notes and the excluded flag.
 */
export async function updateTransaction(
  userId: string,
  transactionId: string,
  patch: TransactionPatch,
  actor: FinanceActor
): Promise<WriteResult<Prisma.TransactionGetPayload<{ select: typeof TXN_AUDIT_SELECT }>>> {
  const data: Prisma.TransactionUpdateManyMutationInput & { categoryId?: string | null } = {}

  if (patch.categoryId !== undefined) {
    if (patch.categoryId !== null) {
      const category = await prisma.category.findFirst({
        where: { id: patch.categoryId, userId },
        select: { type: true },
      })
      if (!category) return fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)
      data.isTransfer = isTransferType(category.type)
    }
    Object.assign(data, handSetCategory(patch.categoryId))
  }
  if (patch.merchantName !== undefined) {
    const name = patch.merchantName.trim()
    if (!name || name.length > 500) {
      return fail('INVALID_INPUT', 'merchantName must be 1 to 500 characters')
    }
    data.description = name
    // Marked so a later Plaid update keeps it (lib/plaid/persist.ts).
    data.descriptionEdited = true
  }
  if (patch.notes !== undefined) {
    const notes = patch.notes?.trim() ?? ''
    if (notes.length > 10_000)
      return fail('INVALID_INPUT', 'notes must be at most 10000 characters')
    data.notes = notes || null
  }
  if (patch.excluded !== undefined) data.isExcluded = patch.excluded

  if (Object.keys(data).length === 0) {
    return fail('INVALID_INPUT', 'Send at least one of categoryId, merchantName, notes, excluded')
  }

  return prisma.$transaction(async (tx) => {
    const before = await tx.transaction.findFirst({
      where: { id: transactionId, userId },
      select: TXN_AUDIT_SELECT,
    })
    if (!before) return fail('NOT_FOUND', 'Transaction not found')
    const after = await tx.transaction.update({
      where: { id: transactionId, userId },
      data,
      select: TXN_AUDIT_SELECT,
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'update_transaction',
      entityType: 'transaction',
      entityId: transactionId,
      before,
      after,
    })
    return { ok: true as const, result: after, auditId }
  })
}

/**
 * Mark a transaction as a transfer, or not. On files it under the Transfer
 * category, off clears its category (handToggleTransfer). The caller says which
 * one it wants, so a repeat from a stale screen changes nothing. Independent of
 * `isExcluded`: a transfer is money between own accounts, an exclusion is the
 * user leaving a row out.
 */
export async function setTransactionTransfer(
  userId: string,
  transactionId: string,
  isTransfer: boolean,
  actor: FinanceActor
): Promise<{ ok: true } | WriteFailure> {
  // A hand edit: marked USER, so a rule run keeps it.
  const data = handToggleTransfer(
    isTransfer,
    isTransfer ? await findTransferCategoryId(userId) : null
  )
  return prisma.$transaction(async (tx) => {
    const before = await tx.transaction.findFirst({
      where: { id: transactionId, userId },
      select: { categoryId: true, categorySource: true, isTransfer: true },
    })
    if (!before) return fail('NOT_FOUND', 'Transaction not found')
    if (before.isTransfer === isTransfer) return { ok: true as const }
    await tx.transaction.update({ where: { id: transactionId, userId }, data })
    await recordAudit(tx, {
      userId,
      actor,
      tool: 'set_transaction_transfer',
      entityType: 'transaction',
      entityId: transactionId,
      before,
      after: data,
    })
    return { ok: true as const }
  })
}

export interface CategoriserResult {
  id: string
  categoryId: string
  isTransfer: boolean
  categorySource: CategorySource | null
}

/**
 * Files rows the categoriser found a category for. It can think for a while, so
 * the write asks again: a row filed, marked a transfer or excluded in the
 * meantime keeps what the user did, and a category deleted since is skipped.
 * Returns how many rows were written.
 */
export async function applyCategoriserResults(
  userId: string,
  results: readonly CategoriserResult[],
  actor: FinanceActor
): Promise<number> {
  if (results.length === 0) return 0
  return prisma.$transaction(
    async (tx) => {
      const owned = await tx.category.findMany({
        where: { userId, id: { in: [...new Set(results.map((r) => r.categoryId))] } },
        select: { id: true },
      })
      const ownedIds = new Set(owned.map((c) => c.id))
      const groups = new Map<string, CategoriserResult[]>()
      for (const r of results) {
        if (!ownedIds.has(r.categoryId)) continue
        const key = `${r.categoryId}|${r.isTransfer}|${r.categorySource}`
        groups.set(key, [...(groups.get(key) ?? []), r])
      }
      const rows: CategoriserResult[] = []
      for (const group of groups.values()) {
        const { categoryId, isTransfer, categorySource } = group[0]!
        const written = await tx.transaction.updateManyAndReturn({
          where: {
            userId,
            id: { in: group.map((r) => r.id) },
            categoryId: null,
            isTransfer: false,
            isExcluded: false,
          },
          // Who filed it, so a rule can re-file it later (only USER is kept).
          data: { categoryId, isTransfer, categorySource },
          select: { id: true },
        })
        rows.push(...written.map(({ id }) => ({ id, categoryId, isTransfer, categorySource })))
      }
      if (rows.length > 0) {
        await recordAudit(tx, {
          userId,
          actor,
          tool: 'categorize_uncategorized',
          entityType: 'transaction',
          before: { categoryId: null, categorySource: null, isTransfer: false },
          after: { rows },
        })
      }
      return rows.length
    },
    { timeout: 30_000 }
  )
}

/** Most rows one bulk recategorise may touch, dry run or not. */
export const BULK_MAX_ROWS = 2000

export interface BulkSelection {
  ids?: string[]
  /** list_transactions filter names (needsReview included), mapped by toTransactionFilters. */
  filter?: ApiTransactionFilter
}

export interface BulkPlan {
  categoryId: string
  isTransfer: boolean
  /** Rows that would change: selected, owned, not already in the category. */
  ids: string[]
}

/**
 * The rows a bulk recategorise would change, without writing. A filter means
 * exactly the rows GET /api/finance/transactions lists for it
 * (transactionWhere); ids are checked against the user. Rows already in the
 * category are left out of the count.
 */
export async function planBulkRecategorize(
  userId: string,
  selection: BulkSelection,
  categoryId: string
): Promise<{ ok: true; plan: BulkPlan } | WriteFailure> {
  const category = await prisma.category.findFirst({
    where: { id: categoryId, userId },
    select: { type: true },
  })
  if (!category) return fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)

  const where: Prisma.TransactionWhereInput = selection.ids
    ? { userId, id: { in: selection.ids } }
    : transactionWhere(userId, toTransactionFilters(selection.filter ?? {}))
  const rows = await prisma.transaction.findMany({
    where: { AND: [where, { OR: [{ categoryId: null }, { categoryId: { not: categoryId } }] }] },
    select: { id: true },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: BULK_MAX_ROWS + 1,
  })
  if (rows.length > BULK_MAX_ROWS) {
    return fail(
      'TOO_MANY_ROWS',
      `This selects more than ${BULK_MAX_ROWS} rows. Narrow the filter (dates, account, merchant).`
    )
  }
  return {
    ok: true,
    plan: { categoryId, isTransfer: isTransferType(category.type), ids: rows.map((r) => r.id) },
  }
}

/**
 * Apply a plan: every row gets the category, marked USER (a hand edit, so a
 * later rule run keeps it), with the Transfer binding. A row deleted since the
 * plan is simply not updated. One audit row lists every id and its category before.
 */
export async function applyBulkRecategorize(
  userId: string,
  plan: BulkPlan,
  actor: FinanceActor,
  tool = 'bulk_recategorize'
): Promise<{ ok: true; result: { updated: number; categoryId: string }; auditId: string }> {
  return prisma.$transaction(
    async (tx) => {
      const before = await tx.transaction.findMany({
        where: { userId, id: { in: plan.ids } },
        select: { id: true, categoryId: true, categorySource: true, isTransfer: true },
      })
      const { count } = await tx.transaction.updateMany({
        where: { userId, id: { in: plan.ids } },
        data: { ...handSetCategory(plan.categoryId), isTransfer: plan.isTransfer },
      })
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool,
        entityType: 'transaction',
        entityId: null,
        before: { rows: before },
        after: { categoryId: plan.categoryId, isTransfer: plan.isTransfer, updated: count },
      })
      return { ok: true as const, result: { updated: count, categoryId: plan.categoryId }, auditId }
    },
    { timeout: 30_000 }
  )
}

// ============================================================================
// CATEGORIES (archive hides; a delete moves what uses the category first)
// ============================================================================

export interface CategoryInput {
  name: string
  type: CategoryType
  groupId?: string | null
  variability?: CategoryVariability | null
  bucket?: BudgetBucket | null
  rollover?: boolean
  excludeFromBudget?: boolean
  sortOrder?: number
}

export type CategoryPatch = Partial<Omit<CategoryInput, 'type'>> & { isActive?: boolean }

const CATEGORY_SELECT = {
  id: true,
  name: true,
  type: true,
  groupId: true,
  variability: true,
  bucket: true,
  rollover: true,
  excludeFromBudget: true,
  sortOrder: true,
  isActive: true,
} as const

type CategoryView = Prisma.CategoryGetPayload<{ select: typeof CATEGORY_SELECT }>

async function checkGroup(
  userId: string,
  groupId: string | null | undefined,
  type: CategoryType
): Promise<WriteFailure | null> {
  if (!groupId) return null
  const group = await prisma.categoryGroup.findFirst({
    where: { id: groupId, userId },
    select: { type: true },
  })
  if (!group)
    return fail('GROUP_NOT_FOUND', 'Group not found. List groups with GET /api/finance/categories.')
  if (group.type !== type) {
    return fail('GROUP_TYPE_MISMATCH', `That group holds ${group.type} categories, not ${type}`)
  }
  return null
}

function checkBucket(
  bucket: BudgetBucket | null | undefined,
  type: CategoryType
): WriteFailure | null {
  if (bucket === undefined || bucketAllowed(type, bucket)) return null
  return fail(
    'INVALID_INPUT',
    type === 'INVESTMENT'
      ? 'An INVESTMENT category can only be in BUILD or GOALS'
      : `${type} categories are not on the Budget screen, so they take no bucket`
  )
}

function checkName(name: string | undefined): WriteFailure | null {
  if (name === undefined) return null
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 100)
    return fail('INVALID_INPUT', 'name must be 1 to 100 characters')
  return null
}

export async function createCategory(
  userId: string,
  input: CategoryInput,
  actor: FinanceActor
): Promise<WriteResult<CategoryView>> {
  const bad =
    checkName(input.name) ??
    checkBucket(input.bucket, input.type) ??
    (await checkGroup(userId, input.groupId, input.type))
  if (bad) return bad

  const maxOrder = await prisma.category.aggregate({
    where: { userId, type: input.type },
    _max: { sortOrder: true },
  })
  try {
    return await prisma.$transaction(async (tx) => {
      const category = await tx.category.create({
        data: {
          userId,
          name: input.name.trim(),
          type: input.type,
          groupId: input.groupId ?? null,
          variability: input.variability ?? null,
          bucket: input.bucket ?? null,
          rollover: input.rollover ?? false,
          excludeFromBudget: input.excludeFromBudget ?? false,
          sortOrder: input.sortOrder ?? (maxOrder._max.sortOrder ?? 0) + 1,
        },
        select: CATEGORY_SELECT,
      })
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'create_category',
        entityType: 'category',
        entityId: category.id,
        after: category,
      })
      return { ok: true as const, result: category, auditId }
    })
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return fail('DUPLICATE_NAME', `A ${input.type} category named "${input.name.trim()}" exists`)
    }
    throw error
  }
}

export async function updateCategory(
  userId: string,
  id: string,
  patch: CategoryPatch,
  actor: FinanceActor,
  tool = 'update_category'
): Promise<WriteResult<CategoryView>> {
  const existing = await prisma.category.findFirst({
    where: { id, userId },
    select: CATEGORY_SELECT,
  })
  if (!existing) return fail('NOT_FOUND', 'Category not found')
  const bad =
    checkName(patch.name) ??
    checkBucket(patch.bucket, existing.type) ??
    (await checkGroup(userId, patch.groupId, existing.type))
  if (bad) return bad

  const data: Prisma.CategoryUncheckedUpdateInput = {}
  if (patch.name !== undefined) data.name = patch.name.trim()
  if (patch.groupId !== undefined) data.groupId = patch.groupId
  if (patch.variability !== undefined) data.variability = patch.variability
  if (patch.bucket !== undefined) data.bucket = patch.bucket
  if (patch.rollover !== undefined) data.rollover = patch.rollover
  if (patch.excludeFromBudget !== undefined) data.excludeFromBudget = patch.excludeFromBudget
  if (patch.sortOrder !== undefined) data.sortOrder = patch.sortOrder
  if (patch.isActive !== undefined) data.isActive = patch.isActive

  try {
    return await prisma.$transaction(async (tx) => {
      const after = await tx.category.update({ where: { id }, data, select: CATEGORY_SELECT })
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool,
        entityType: 'category',
        entityId: id,
        before: existing,
        after,
      })
      return { ok: true as const, result: after, auditId }
    })
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return fail('DUPLICATE_NAME', `A ${existing.type} category with that name exists`)
    }
    throw error
  }
}

/** Archive hides a category from pickers and budgets. Its transactions and rules stay. */
export async function archiveCategory(
  userId: string,
  id: string,
  actor: FinanceActor
): Promise<WriteResult<CategoryView>> {
  return updateCategory(userId, id, { isActive: false }, actor, 'archive_category')
}

/**
 * Delete a category from the web app. No agent can call this: agents archive.
 *
 * Transactions that use it move to `moveToId`, and so do its rules, budget
 * lines (the ones that counted, see budgetMove), recurring items and goal
 * links, all in one transaction. With
 * transactions and no `moveToId` it refuses (CATEGORY_IN_USE, with the count).
 * A category with no transactions may go without a target: its rules and budget
 * lines are deleted with it, and recurring items and goals lose the link.
 *
 * Rows keep who filed them. `isTransfer` follows the Transfer binding, except
 * between two categories that are not transfers, where it stays as it was.
 */
export async function deleteCategory(
  userId: string,
  id: string,
  moveToId: string | null,
  actor: FinanceActor
): Promise<WriteResult<{ id: string; movedTo: string | null; transactions: number }>> {
  if (moveToId === id) return fail('INVALID_INPUT', 'Pick a different category to move to')

  return prisma.$transaction(
    async (tx) => {
      // Locked before the count: filing a row under a category waits for this
      // to finish, so no row can arrive between the count and the delete.
      await tx.$queryRaw`
        SELECT id FROM categories
        WHERE user_id = ${userId} AND id IN (${id}, ${moveToId ?? id})
        ORDER BY id FOR UPDATE`
      const category = await tx.category.findFirst({
        where: { id, userId },
        select: CATEGORY_SELECT,
      })
      if (!category) return fail('NOT_FOUND', 'Category not found')

      const target =
        moveToId === null
          ? null
          : await tx.category.findFirst({
              where: { id: moveToId, userId, isActive: true },
              select: { id: true, type: true },
            })
      if (moveToId !== null && !target) {
        return fail('CATEGORY_NOT_FOUND', 'The category to move to was not found, or is hidden')
      }

      const where = { userId, categoryId: id }
      const transactions = await tx.transaction.findMany({
        where,
        select: { id: true, isTransfer: true },
      })
      if (transactions.length > 0 && !target) {
        return fail(
          'CATEGORY_IN_USE',
          `This category has ${transactions.length} transactions. Pick a category to move them to.`,
          { transactionCount: transactions.length }
        )
      }

      const rules = await tx.categorizationRule.findMany({ where, select: RULE_SELECT })
      const recurring = await tx.recurringStream.findMany({ where, select: { id: true } })
      const goals = await tx.goal.findMany({ where, select: { id: true } })
      const budgets = await tx.budget.findMany({ where, select: BUDGET_LINE_SELECT })
      const group = category.groupId
        ? await tx.categoryGroup.findFirst({
            where: { id: category.groupId, userId },
            select: { budgetLevel: true },
          })
        : null
      const move = target ? budgetMove({ ...category, group }, target.type) : 'removed'
      // Read before the rows move.
      const usedMonths = move === 'used-months' ? await countedMonths(tx, userId, category) : null

      if (target) {
        const toTransfer = isTransferType(target.type)
        await tx.transaction.updateMany({
          where,
          data: {
            categoryId: target.id,
            ...(toTransfer || isTransferType(category.type) ? { isTransfer: toTransfer } : {}),
          },
        })
        await tx.categorizationRule.updateMany({ where, data: { categoryId: target.id } })
        if (move !== 'removed') {
          await mergeBudgetLines(tx, userId, budgets, target.id, usedMonths)
        }
      } else {
        await tx.categorizationRule.deleteMany({ where })
      }
      await tx.recurringStream.updateMany({ where, data: { categoryId: target?.id ?? null } })
      await tx.goal.updateMany({
        where,
        // A goal cannot link to a transfer category (checkGoalCategory).
        data: { categoryId: target && !isTransferType(target.type) ? target.id : null },
      })
      // Budget has no foreign key, so its lines would outlive the category.
      await tx.budget.deleteMany({ where })
      await tx.category.deleteMany({ where: { id, userId } })

      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'delete_category',
        entityType: 'category',
        entityId: id,
        before: {
          category,
          transactions,
          rules: rules.map((r) => ({ id: r.id, ...ruleAuditView(r) })),
          budgets: budgets.map((b) => ({
            month: b.month.toISOString().slice(0, 7),
            amount: Number(b.amount),
          })),
          recurringIds: recurring.map((r) => r.id),
          goalIds: goals.map((g) => g.id),
        },
        after: { movedTo: target?.id ?? null },
      })
      return {
        ok: true as const,
        result: { id, movedTo: target?.id ?? null, transactions: transactions.length },
        auditId,
      }
    },
    { timeout: 30_000 }
  )
}

const BUDGET_LINE_SELECT = { id: true, month: true, amount: true } as const

type BudgetLineRow = Prisma.BudgetGetPayload<{ select: typeof BUDGET_LINE_SELECT }>

/** The months a hidden category has a budget line in: those with rows its line counts. */
async function countedMonths(
  tx: Prisma.TransactionClient,
  userId: string,
  category: CategoryView
): Promise<Set<string>> {
  const { gte, lt } = filterWindow({})
  const rows = await tx.transaction.findMany({
    where: isTransferBucket(bucketOf(category))
      ? bucketTransfersWhere(userId, gte, lt, [category.id])
      : { ...budgetActualsWhere(userId, gte, lt), categoryId: category.id },
    select: { date: true },
  })
  return new Set(rows.map((r) => monthOf(r.date)))
}

/**
 * Adds a category's budget lines to another's. A line carries forward until the
 * next one, so each month that starts a new amount in either category gets the
 * two amounts in force that month, added. With `usedMonths` the amount is added
 * in those months only, and the month after goes back to the target's own.
 */
async function mergeBudgetLines(
  tx: Prisma.TransactionClient,
  userId: string,
  from: readonly BudgetLineRow[],
  targetId: string,
  usedMonths: ReadonlySet<string> | null
): Promise<void> {
  if (from.length === 0) return
  const own = await tx.budget.findMany({
    where: { userId, categoryId: targetId },
    select: BUDGET_LINE_SELECT,
  })
  const inForce = (lines: readonly BudgetLineRow[], month: string): number => {
    const latest = lines
      .filter((l) => monthOf(l.month) <= month)
      .reduce<BudgetLineRow | null>((a, b) => (a && a.month > b.month ? a : b), null)
    return latest ? Number(latest.amount) : 0
  }
  const added = (month: string) => (usedMonths && !usedMonths.has(month) ? 0 : inForce(from, month))
  const starts = usedMonths
    ? [...usedMonths].filter((m) => added(m) !== 0).flatMap((m) => [m, addMonths(m, 1)])
    : from.map((l) => monthOf(l.month))
  for (const month of new Set([...starts, ...own.map((l) => monthOf(l.month))])) {
    const amount = Math.round((added(month) + inForce(own, month)) * 100) / 100
    const existing = own.find((l) => monthOf(l.month) === month)
    if (existing) await tx.budget.update({ where: { id: existing.id }, data: { amount } })
    else {
      await tx.budget.create({
        data: { userId, month: budgetMonthStart(month), categoryId: targetId, amount },
      })
    }
  }
}

// ============================================================================
// RULES
// ============================================================================

/** What the rules editor and the API send. `amountValue` is a signed decimal string. */
export interface RuleConditionsInput {
  field?: RuleField
  matchType?: RuleMatchType
  /** Legacy vocabulary; `matchType` wins when both are set. */
  patternType?: 'keyword' | 'regex'
  amountOp?: AmountOp | null
  amountValue?: string | number | null
  accountId?: string | null
}

export interface RuleConditions {
  field?: RuleField
  matchType?: RuleMatchType
  amountOp?: AmountOp | null
  amountValue?: Prisma.Decimal | null
  accountId?: string | null
}

/**
 * Validates the conditions shared by create and update (moved from
 * actions/categorization-rules.ts). On update, `stored` is the rule as saved,
 * so a partial amount change merges with the saved operator or value.
 */
export async function ruleConditions(
  userId: string,
  data: RuleConditionsInput,
  stored: { amountOp: AmountOp | null; amountValue: Prisma.Decimal | null } | null = null
): Promise<{ ok: true; conditions: RuleConditions } | WriteFailure> {
  const out: RuleConditions = {}
  if (data.field !== undefined) out.field = data.field
  if (data.matchType !== undefined) out.matchType = data.matchType
  else if (data.patternType !== undefined) out.matchType = toMatchType(data.patternType)

  if (out.matchType === 'REGEX') {
    return fail('INVALID_INPUT', 'Regex rules are not supported. Use Contains or Exactly.')
  }

  const amount = resolveAmountCondition(stored, data)
  if (!amount.ok) return fail('INVALID_INPUT', amount.error)
  if (amount.change) {
    out.amountOp = amount.change.amountOp
    out.amountValue =
      amount.change.amountValue === null ? null : new Prisma.Decimal(amount.change.amountValue)
  }

  if (data.accountId !== undefined) {
    if (data.accountId) {
      const account = await prisma.account.findFirst({
        where: { id: data.accountId, userId },
        select: { id: true },
      })
      if (!account) return fail('ACCOUNT_NOT_FOUND', 'Account not found')
    }
    out.accountId = data.accountId || null
  }
  return { ok: true, conditions: out }
}

export interface RulePatch extends RuleConditionsInput {
  pattern?: string
  categoryId?: string
  priority?: number
  isActive?: boolean
}

const RULE_SELECT = {
  id: true,
  pattern: true,
  field: true,
  matchType: true,
  amountOp: true,
  amountValue: true,
  accountId: true,
  categoryId: true,
  priority: true,
  isActive: true,
} as const

type RuleRow = Prisma.CategorizationRuleGetPayload<{ select: typeof RULE_SELECT }>

/** The rule as it would be after a patch, for planning "apply to past" before writing. */
export async function previewRuleUpdate(
  userId: string,
  id: string,
  patch: RulePatch
): Promise<
  | {
      ok: true
      before: RuleRow
      after: RuleRow
      data: Prisma.CategorizationRuleUncheckedUpdateManyInput
      /** The stored rule's fingerprint (ruleStateFingerprint), for binding a dry run. */
      storedState: string
    }
  | WriteFailure
> {
  const stored = await prisma.categorizationRule.findFirst({
    where: { id, userId },
    select: { ...RULE_SELECT, updatedAt: true },
  })
  if (!stored) return fail('NOT_FOUND', 'Rule not found')
  const { updatedAt, ...before } = stored
  const storedState = ruleStateFingerprint({ ...before, updatedAt })

  const data: Prisma.CategorizationRuleUncheckedUpdateManyInput = {}
  if (patch.pattern !== undefined) {
    const pattern = patch.pattern.trim()
    if (!pattern) return fail('INVALID_INPUT', 'Pattern is required')
    if (pattern.length > MAX_PATTERN_LENGTH) {
      return fail('INVALID_INPUT', `Pattern too long (max ${MAX_PATTERN_LENGTH} characters)`)
    }
    data.pattern = pattern
  }
  if (patch.categoryId !== undefined) {
    const owned = await prisma.category.count({ where: { id: patch.categoryId, userId } })
    if (!owned) return fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)
    data.categoryId = patch.categoryId
  }
  if (patch.priority !== undefined) data.priority = patch.priority
  if (patch.isActive !== undefined) data.isActive = patch.isActive
  const cond = await ruleConditions(userId, patch, before)
  if (!cond.ok) return cond
  Object.assign(data, cond.conditions)

  const after = { ...before, ...(data as Partial<RuleRow>) }
  // Only when the edit changes what the rule matches, so switching a rule off
  // or changing its category always saves.
  if (ruleConditionKey(after) !== ruleConditionKey(before)) {
    const others = await prisma.categorizationRule.findMany({
      where: { userId, id: { not: id } },
      select: RULE_SELECT,
    })
    const existing = sameConditions(after, others)
    if (existing) {
      return fail('DUPLICATE_PATTERN', duplicateRuleError(after.pattern), {
        existingRuleId: existing.id,
      })
    }
  }
  return { ok: true, before, after, data, storedState }
}

/** `applyTo` recategorises past rows in the same transaction, as in createCategorizationRule. */
export async function updateCategorizationRule(
  userId: string,
  id: string,
  patch: RulePatch,
  actor: FinanceActor,
  applyTo?: RulePlan
): Promise<WriteFailure | { ok: true; result: RuleRow; auditId: string; applied: RuleRun | null }> {
  const preview = await previewRuleUpdate(userId, id, patch)
  if (!preview.ok) return preview
  const write = async (tx: Prisma.TransactionClient) => {
    await tx.categorizationRule.updateMany({ where: { id, userId }, data: preview.data })
    const after = await tx.categorizationRule.findFirstOrThrow({
      where: { id, userId },
      select: RULE_SELECT,
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'update_rule',
      entityType: 'rule',
      entityId: id,
      before: ruleAuditView(preview.before),
      after: ruleAuditView(after),
    })
    const applied = applyTo
      ? await writeRuleRun(tx, userId, after, applyTo, actor, 'update_rule')
      : null
    return { ok: true as const, result: serialize(after), auditId, applied }
  }
  return prisma.$transaction(write, applyTo ? { timeout: RULE_RUN_TIMEOUT } : undefined)
}

/** Deletes the rule only. Transactions it categorised keep their categories. */
export async function deleteCategorizationRule(
  userId: string,
  id: string,
  actor: FinanceActor
): Promise<WriteResult<{ id: string; deleted: true }>> {
  return prisma.$transaction(async (tx) => {
    const before = await tx.categorizationRule.findFirst({
      where: { id, userId },
      select: RULE_SELECT,
    })
    if (!before) return fail('NOT_FOUND', 'Rule not found')
    await tx.categorizationRule.deleteMany({ where: { id, userId } })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'delete_rule',
      entityType: 'rule',
      entityId: id,
      before: ruleAuditView(before),
    })
    return { ok: true as const, result: { id, deleted: true as const }, auditId }
  })
}

/**
 * The past rows a rule would recategorise (moved from
 * actions/categorization-rules.ts applyRuleToPast): staged rows included,
 * hand-set categories, paired transfers and rows another rule files left alone
 * (rowsToRecategorise). A rule not created yet may come without a priority: it
 * is planned at the one createCategorizationRule will give it.
 */
export async function planRuleOnPast(
  userId: string,
  rule: PlannedRule
): Promise<RulePlan | WriteFailure> {
  const category = await prisma.category.findFirst({
    where: { id: rule.categoryId, userId },
    select: { id: true, name: true, type: true, isActive: true },
  })
  if (!category) return fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)
  // A rule on a hidden category never assigns it, here as in sync and import.
  if (!activeCategoryById([category], rule.categoryId)) {
    return { ids: [], categoryType: category.type }
  }

  const rules = await prisma.categorizationRule.findMany({
    where: { userId },
    select: { ...RULE_SELECT, category: { select: { isActive: true } } },
  })
  const others = rules.filter((r) => r.id !== rule.id && r.isActive && r.category.isActive)

  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      ...(rule.accountId ? { accountId: rule.accountId } : {}),
      ...RULE_REPLACEABLE,
    },
    select: {
      id: true,
      accountId: true,
      amount: true,
      description: true,
      originalDescription: true,
      categoryId: true,
      categorySource: true,
      reviewFlags: true,
    },
  })
  const ids = rowsToRecategorise(
    { ...rule, priority: rule.priority ?? defaultRulePriority(rules) },
    rows.map((r) => ({ ...r, originalDescription: r.originalDescription ?? '' })),
    category.type,
    others
  )
  return { ids, categoryType: category.type }
}

/** The rows planRuleOnPast chose for a rule. */
export interface RulePlan {
  ids: string[]
  categoryType: CategoryType
}

export interface RuleRun {
  updated: number
  auditId: string | null
}

/** A rule run can touch thousands of rows. */
const RULE_RUN_TIMEOUT = 60_000

/** Writes a planned rule run. The protection is checked again in the write. */
export async function applyRuleToRows(
  userId: string,
  rule: { id?: string; categoryId: string },
  plan: RulePlan,
  actor: FinanceActor,
  tool = 'apply_rule_to_past'
): Promise<RuleRun> {
  if (plan.ids.length === 0) return { updated: 0, auditId: null }
  return prisma.$transaction((tx) => writeRuleRun(tx, userId, rule, plan, actor, tool), {
    timeout: RULE_RUN_TIMEOUT,
  })
}

/**
 * The write behind applyRuleToRows, in the caller's transaction. The audit row
 * lists the rows really written with what each held before, so a run can be
 * undone row by row.
 */
async function writeRuleRun(
  tx: Prisma.TransactionClient,
  userId: string,
  rule: { id?: string; categoryId: string },
  plan: RulePlan,
  actor: FinanceActor,
  tool: string
): Promise<RuleRun> {
  if (plan.ids.length === 0) return { updated: 0, auditId: null }
  const isTransfer = isTransferType(plan.categoryType)
  const written = new Set<string>()
  const before: { id: string }[] = []
  for (let i = 0; i < plan.ids.length; i += 1000) {
    // A hand edit made in another tab while this runs marks the row USER, and it stays.
    const where = ruleUpdateWhere(userId, plan.ids.slice(i, i + 1000))
    before.push(
      ...(await tx.transaction.findMany({
        where,
        select: { id: true, categoryId: true, categorySource: true, isTransfer: true },
      }))
    )
    const rows = await tx.transaction.updateManyAndReturn({
      where,
      data: { categoryId: rule.categoryId, categorySource: 'RULE', isTransfer },
      select: { id: true },
    })
    for (const { id } of rows) written.add(id)
  }
  const auditId = await recordAudit(tx, {
    userId,
    actor,
    tool,
    entityType: 'rule',
    entityId: rule.id ?? null,
    before: { rows: before.filter((r) => written.has(r.id)) },
    after: {
      categoryId: rule.categoryId,
      categorySource: 'RULE',
      isTransfer,
      updated: written.size,
      ids: [...written],
    },
  })
  return { updated: written.size, auditId }
}

/** A rule as planned: no priority means the default for a new rule. */
type PlannedRule = Omit<MatchableRule, 'priority'> & { priority?: number }

/** A rule input as the matcher sees it, before it exists. */
export function matchableRule(
  r: Pick<RuleRow, 'pattern' | 'categoryId'> & RuleConditions & { id?: string; priority?: number }
): PlannedRule {
  return {
    id: r.id,
    pattern: r.pattern.trim(),
    field: r.field ?? 'MERCHANT',
    matchType: r.matchType ?? 'CONTAINS',
    amountOp: r.amountOp ?? null,
    amountValue: r.amountOp ? (r.amountValue ?? null) : null,
    accountId: r.accountId ?? null,
    categoryId: r.categoryId,
    priority: r.priority,
  }
}

// ============================================================================
// BUDGET
// ============================================================================

export interface BudgetLineInput {
  month: string
  categoryId?: string | null
  groupId?: string | null
  /** Null removes the line; 0 stores a zero budget. */
  amount: number | null
}

/** Upserts one budget line. Null removes the line; 0 stores a zero budget (moved from actions/finance/budget.ts). */
export async function setBudgetLine(
  userId: string,
  input: BudgetLineInput,
  actor: FinanceActor
): Promise<
  WriteResult<{
    month: string
    categoryId: string | null
    groupId: string | null
    amount: number | null
  }>
> {
  const { month } = input
  if (typeof month !== 'string' || !BUDGET_MONTH_RE.test(month)) {
    return fail('INVALID_INPUT', 'month must be YYYY-MM')
  }
  const categoryId = input.categoryId || null
  const groupId = input.groupId || null
  if ((categoryId === null) === (groupId === null)) {
    return fail('INVALID_INPUT', 'Give exactly one of categoryId or groupId')
  }
  const amount = input.amount
  if (amount !== null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)) {
    return fail('INVALID_INPUT', 'Amount must be zero or more')
  }
  if (amount !== null && amount > 9_999_999_999) return fail('INVALID_INPUT', 'Amount is too large')

  // The target must belong to this user.
  const owned = categoryId
    ? await prisma.category.count({ where: { id: categoryId, userId } })
    : await prisma.categoryGroup.count({ where: { id: groupId!, userId } })
  if (owned === 0) {
    return categoryId
      ? fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)
      : fail('GROUP_NOT_FOUND', 'Group not found. List groups with GET /api/finance/categories.')
  }

  const where = { userId, month: budgetMonthStart(month), categoryId, groupId }
  const remove = amount === null
  const rounded = remove ? null : Math.round(amount * 100) / 100

  // Nullable columns rule out Prisma's compound-unique upsert; partial unique
  // indexes in the migration keep this to one row.
  return prisma.$transaction(async (tx) => {
    const existing = await tx.budget.findFirst({ where, select: { id: true, amount: true } })
    if (remove) {
      await tx.budget.deleteMany({ where })
    } else if (existing) {
      await tx.budget.update({ where: { id: existing.id }, data: { amount: rounded! } })
    } else {
      await tx.budget.create({ data: { ...where, amount: rounded! } })
    }
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'set_budget',
      entityType: 'budget',
      entityId: categoryId ?? groupId,
      before: { month, categoryId, groupId, amount: existing ? Number(existing.amount) : null },
      after: { month, categoryId, groupId, amount: rounded },
    })
    return { ok: true as const, result: { month, categoryId, groupId, amount: rounded }, auditId }
  })
}

// ============================================================================
// GOALS (archive keeps the goal and its history)
// ============================================================================

const GOAL_KINDS: readonly GoalKind[] = ['SAVINGS', 'NET_WORTH', 'REVENUE', 'CUSTOM']

/** NET_WORTH counts every account; the API's progress read keys off scope. */
const scopeFor = (kind: GoalKind) => (kind === 'NET_WORTH' ? 'ALL_ACCOUNTS' : 'LINKED')

/** Parses YYYY-MM-DD as a UTC date, which is how @db.Date columns read back. */
const toUtcDate = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`) : null)

function checkedGoal(input: GoalFormInput): GoalFormInput | WriteFailure {
  if (!GOAL_KINDS.includes(input.kind)) return fail('INVALID_INPUT', 'Pick a goal kind')
  if (input.revenuePeriod !== undefined && !['year', 'month'].includes(input.revenuePeriod)) {
    return fail('INVALID_INPUT', 'A revenue goal is per year or per month')
  }
  const problem = validateGoalInput(input)
  if (problem) return fail('INVALID_INPUT', problem)
  return { ...input, title: input.title.trim() }
}

const isFailure = (v: unknown): v is WriteFailure =>
  typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === false

const GOAL_SELECT = {
  id: true,
  title: true,
  kind: true,
  scope: true,
  targetValue: true,
  targetDate: true,
  priority: true,
  isActive: true,
  targetUnit: true,
  categoryId: true,
  accounts: { select: { accountId: true } },
} as const

/**
 * The target_unit a write leaves on a goal: the monthly
 * marker for a monthly revenue goal; the marker cleared otherwise. A legacy
 * unit (from before goal kinds) is never touched, so `undefined` = no change.
 */
function targetUnitFor(
  kind: GoalKind,
  period: 'month' | 'year' | undefined,
  existing: string | null
): string | null | undefined {
  if (kind === 'REVENUE' && period === 'month') return REVENUE_MONTHLY_UNIT
  return existing === REVENUE_MONTHLY_UNIT ? null : undefined
}

function goalAuditView(g: Prisma.GoalGetPayload<{ select: typeof GOAL_SELECT }>) {
  return {
    title: g.title,
    kind: g.kind,
    scope: g.scope,
    targetValue: g.targetValue === null ? null : Number(g.targetValue),
    targetDate: g.targetDate ? g.targetDate.toISOString().slice(0, 10) : null,
    priority: g.priority,
    isActive: g.isActive,
    accountIds: g.accounts.map((a) => a.accountId),
    categoryId: g.categoryId,
    ...(g.kind === 'REVENUE' ? { revenuePeriod: revenueGoalPeriod(g.targetUnit) } : {}),
  }
}

/** A goal links to one of the user's categories; money between own accounts feeds nothing. */
async function checkGoalCategory(
  userId: string,
  categoryId: string | null | undefined
): Promise<WriteFailure | null> {
  if (!categoryId) return null
  const category = await prisma.category.findFirst({
    where: { id: categoryId, userId },
    select: { type: true },
  })
  if (!category) return fail('CATEGORY_NOT_FOUND', CATEGORY_NOT_FOUND_HINT)
  return category.type === 'TRANSFER'
    ? fail('INVALID_INPUT', 'A goal cannot link to a transfer category')
    : null
}

/** Replace a goal's linked accounts, ignoring any the user does not own. */
async function setGoalAccounts(
  tx: Prisma.TransactionClient,
  goalId: string,
  userId: string,
  accountIds: string[]
) {
  const owned = accountIds.length
    ? await tx.account.findMany({ where: { id: { in: accountIds }, userId }, select: { id: true } })
    : []
  await tx.goalAccount.deleteMany({ where: { goalId } })
  if (owned.length > 0) {
    await tx.goalAccount.createMany({
      data: owned.map((a) => ({ goalId, accountId: a.id })),
      skipDuplicates: true,
    })
  }
}

export async function nextGoalPriority(
  userId: string,
  db: Pick<Prisma.TransactionClient, 'goal'> = prisma
): Promise<number> {
  const last = await db.goal.findFirst({
    where: { userId, isActive: true },
    orderBy: { priority: 'desc' },
    select: { priority: true },
  })
  return last ? last.priority + 1 : 0
}

export async function createGoal(
  userId: string,
  raw: GoalFormInput,
  actor: FinanceActor
): Promise<WriteResult<{ id: string }>> {
  const input = checkedGoal(raw)
  if (isFailure(input)) return input
  const badCategory = await checkGoalCategory(userId, input.categoryId)
  if (badCategory) return badCategory

  return prisma.$transaction(async (tx) => {
    const goal = await tx.goal.create({
      data: {
        userId,
        title: input.title,
        kind: input.kind,
        scope: scopeFor(input.kind),
        horizon: 'YEAR',
        targetValue: input.targetValue,
        targetDate: toUtcDate(input.targetDate),
        targetUnit: targetUnitFor(input.kind, input.revenuePeriod, null) ?? null,
        categoryId: input.categoryId ?? null,
        priority: await nextGoalPriority(userId, tx),
      },
      select: { id: true },
    })
    if (input.kind === 'SAVINGS') await setGoalAccounts(tx, goal.id, userId, input.accountIds)
    const after = await tx.goal.findUniqueOrThrow({ where: { id: goal.id }, select: GOAL_SELECT })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'create_goal',
      entityType: 'goal',
      entityId: goal.id,
      after: goalAuditView(after),
    })
    return { ok: true as const, result: { id: goal.id }, auditId }
  })
}

/** Update a goal. Fields left out keep their value; links are cleared for every kind but SAVINGS. */
export async function updateGoal(
  userId: string,
  id: string,
  patch: Partial<GoalFormInput>,
  actor: FinanceActor
): Promise<WriteResult<{ id: string }>> {
  const existing = await prisma.goal.findFirst({ where: { id, userId }, select: GOAL_SELECT })
  if (!existing) return fail('NOT_FOUND', 'Goal not found')
  const current = goalAuditView(existing)
  const input = checkedGoal({
    title: patch.title ?? current.title,
    kind: patch.kind ?? current.kind,
    targetValue: patch.targetValue !== undefined ? patch.targetValue : current.targetValue,
    targetDate: patch.targetDate !== undefined ? patch.targetDate : current.targetDate,
    accountIds: patch.accountIds ?? current.accountIds,
    revenuePeriod: patch.revenuePeriod ?? current.revenuePeriod,
    categoryId: patch.categoryId !== undefined ? patch.categoryId : current.categoryId,
  })
  if (isFailure(input)) return input
  if (input.categoryId !== current.categoryId) {
    const badCategory = await checkGoalCategory(userId, input.categoryId)
    if (badCategory) return badCategory
  }
  const targetUnit = targetUnitFor(input.kind, input.revenuePeriod, existing.targetUnit)

  return prisma.$transaction(async (tx) => {
    await tx.goal.updateMany({
      where: { id, userId },
      data: {
        title: input.title,
        kind: input.kind,
        scope: scopeFor(input.kind),
        targetValue: input.targetValue,
        targetDate: toUtcDate(input.targetDate),
        categoryId: input.categoryId ?? null,
        ...(targetUnit === undefined ? {} : { targetUnit }),
      },
    })
    await setGoalAccounts(tx, id, userId, input.kind === 'SAVINGS' ? input.accountIds : [])
    const after = await tx.goal.findUniqueOrThrow({ where: { id }, select: GOAL_SELECT })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'update_goal',
      entityType: 'goal',
      entityId: id,
      before: current,
      after: goalAuditView(after),
    })
    return { ok: true as const, result: { id }, auditId }
  })
}

/** Archive keeps the goal and its history; it leaves every active list. Never deletes. */
export async function archiveGoal(
  userId: string,
  id: string,
  actor: FinanceActor
): Promise<WriteResult<{ id: string; isActive: false }>> {
  return prisma.$transaction(async (tx) => {
    const before = await tx.goal.findFirst({ where: { id, userId }, select: GOAL_SELECT })
    if (!before) return fail('NOT_FOUND', 'Goal not found')
    await tx.goal.updateMany({ where: { id, userId }, data: { isActive: false } })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'archive_goal',
      entityType: 'goal',
      entityId: id,
      before: goalAuditView(before),
      after: { ...goalAuditView(before), isActive: false },
    })
    return { ok: true as const, result: { id, isActive: false as const }, auditId }
  })
}

/**
 * Delete an archived goal for good; its progress and account links cascade.
 * Web only for now: the finance API and MCP have no delete_goal (restore and
 * reorder have no route either), so the audit row's actor is always 'web'.
 */
export async function deleteGoal(
  userId: string,
  id: string,
  actor: FinanceActor
): Promise<WriteResult<{ id: string }>> {
  return prisma.$transaction(async (tx) => {
    const before = await tx.goal.findFirst({ where: { id, userId }, select: GOAL_SELECT })
    const problem = goalDeleteProblem(before)
    if (problem) return fail(before ? 'INVALID_INPUT' : 'NOT_FOUND', problem)
    // The isActive guard holds even if the goal was restored in the meantime.
    const { count } = await tx.goal.deleteMany({ where: { id, userId, isActive: false } })
    if (count === 0) return fail('NOT_FOUND', 'Goal not found')
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'delete_goal',
      entityType: 'goal',
      entityId: id,
      before: goalAuditView(before!),
    })
    return { ok: true as const, result: { id }, auditId }
  })
}

// ============================================================================
// IMPORT BATCHES
// ============================================================================

/**
 * Whether a batch can be published, and the rows that would start counting:
 * only a STAGED batch, and with `requireChecks` only one with no row to review.
 */
export async function planPublish(
  userId: string,
  id: string,
  opts: { requireChecks: boolean }
): Promise<{ ok: true; ids: string[]; rowCount: number } | WriteFailure> {
  const batch = await prisma.importBatch.findFirst({
    where: { id, userId },
    select: { id: true, status: true, rowCount: true },
  })
  if (!batch) return fail('NOT_FOUND', 'Import batch not found')
  if (batch.status !== 'STAGED') {
    return fail('NOT_STAGED', `Only a staged batch can be published; this one is ${batch.status}`)
  }
  if (opts.requireChecks) {
    const reviewCount = await prisma.transaction.count({
      where: {
        userId,
        importBatchId: id,
        OR: [{ categoryId: null }, { reviewFlags: { hasSome: REVIEW_FLAGS } }],
      },
    })
    if (reviewCount > 0) {
      return fail(
        'CHECKS_FAILED',
        `${reviewCount} row${reviewCount === 1 ? '' : 's'} in this batch still need review. Categorise them or publish from Settings › Import.`,
        { reviewCount }
      )
    }
  }
  const rows = await prisma.transaction.findMany({
    where: { userId, importBatchId: id },
    select: { id: true },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
  })
  return { ok: true, ids: rows.map((t) => t.id), rowCount: batch.rowCount }
}

/**
 * Publish a staged batch so its rows count in every report. With
 * `requireChecks` (the finance API) the batch must have no row left to review
 * (uncategorised or flagged duplicate); the statement reconciliation checks
 * need the source files, so they are not run here.
 */
export async function publishImportBatch(
  userId: string,
  id: string,
  actor: FinanceActor,
  opts: { requireChecks: boolean }
): Promise<WriteResult<{ id: string; status: 'PUBLISHED'; rowCount: number }>> {
  const batch = await planPublish(userId, id, opts)
  if (!batch.ok) return batch

  try {
    return await prisma.$transaction(async (tx) => {
      await publishBatch(id, tx)
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'publish_import_batch',
        entityType: 'import_batch',
        entityId: id,
        before: { status: 'STAGED' },
        after: { status: 'PUBLISHED', rowCount: batch.rowCount },
      })
      return {
        ok: true as const,
        result: { id, status: 'PUBLISHED' as const, rowCount: batch.rowCount },
        auditId,
      }
    })
  } catch (error) {
    // Published or discarded by someone else between the check and the write.
    if (error instanceof Error && /is not staged/.test(error.message)) {
      return fail('NOT_STAGED', 'Only a staged batch can be published')
    }
    throw error
  }
}

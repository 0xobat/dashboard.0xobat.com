'use server'

import { Prisma } from '@prisma/client'
import type { AmountOp, RuleField, RuleMatchType } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { getCurrentUserId } from '@/actions/finance/auth'
import {
  applyRuleToRows,
  createCategorizationRule,
  deleteCategorizationRule,
  planRuleOnPast,
  ruleConditions,
  toMatchType,
  updateCategorizationRule,
} from '@/lib/finance/mutations'
import { listRules } from '@/lib/finance/queries'
import { MAX_MATCH_TEXT, matchRule, type MatchableRule } from '@/lib/import/rules'

// Serialize data to handle Date and Decimal objects
function serialize<T>(data: T): T {
  return JSON.parse(JSON.stringify(data))
}

const MAX_PATTERN_LENGTH = 200

/** What the rules editor sends. `amountValue` is a signed decimal string (money out negative). */
export interface RuleInput {
  pattern: string
  categoryId: string
  priority?: number
  field?: RuleField
  matchType?: RuleMatchType
  /** Legacy vocabulary; `matchType` wins when both are set. */
  patternType?: 'keyword' | 'regex'
  amountOp?: AmountOp | null
  amountValue?: string | null
  accountId?: string | null
  isActive?: boolean
}

/** Validates the conditions shared by create and update; throws a readable message. */
async function conditions(userId: string, data: Partial<RuleInput>) {
  const checked = await ruleConditions(userId, data)
  if (!checked.ok) throw new Error(checked.error)
  return checked.conditions
}

/**
 * Get all categorization rules with category and account info
 */
export async function getRules() {
  const userId = await getCurrentUserId()
  return serialize(await listRules(userId))
}

/**
 * Create a new categorization rule
 *
 * Delegates to lib/finance/mutations.ts createCategorizationRule — one
 * implementation, shared with the finance API. That function returns a typed
 * failure instead of throwing; this action keeps the UI's throw-based contract
 * (a rule that copies another surfaces a readable message).
 */
export async function createRule(data: RuleInput) {
  const userId = await getCurrentUserId()
  const extra = await conditions(userId, data)

  const result = await createCategorizationRule(userId, data.pattern, data.categoryId, 'web', {
    patternType: data.patternType,
    priority: data.priority,
    ...extra,
  })

  if (!result.success) throw new Error(result.error)

  revalidatePath('/settings/rules')
  return serialize(result.rule)
}

/**
 * Update a categorization rule. Delegates to lib/finance/mutations.ts
 * updateCategorizationRule, shared with the finance API.
 */
export async function updateRule(id: string, data: Partial<RuleInput>) {
  const userId = await getCurrentUserId()
  const result = await updateCategorizationRule(userId, id, data, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidatePath('/settings/rules')
  return { success: true }
}

/**
 * Delete a categorization rule. Transactions it categorised keep their categories.
 */
export async function deleteRule(id: string) {
  const userId = await getCurrentUserId()
  const result = await deleteCategorizationRule(userId, id, 'web')
  if (!result.ok && result.code !== 'NOT_FOUND') throw new Error(result.error)
  revalidatePath('/settings/rules')
  return { success: true }
}

/**
 * Applies a rule to the transactions already in the ledger (staged rows
 * included). Rows whose category the user set by hand are left alone, and so
 * are rows the importer paired as transfers unless the rule files into a
 * TRANSFER or INVESTMENT category.
 */
export async function applyRuleToPast(id: string): Promise<{ updated: number }> {
  const userId = await getCurrentUserId()
  const rule = await prisma.categorizationRule.findFirst({ where: { id, userId } })
  if (!rule) throw new Error('Rule not found')

  const plan = await planRuleOnPast(userId, rule)
  if ('ok' in plan) throw new Error(plan.error)
  const { updated } = await applyRuleToRows(userId, rule, plan, 'web')

  if (updated > 0) {
    for (const path of ['/settings/rules', '/transactions', '/reports', '/budget', '/'])
      revalidatePath(path)
  }
  return { updated }
}

/**
 * Test a rule's text condition against a sample description, with the same
 * matcher the importer uses.
 */
export async function testPattern(
  pattern: string,
  matchType: RuleMatchType | 'keyword' | 'regex',
  testText: string
): Promise<{ matches: boolean; error?: string }> {
  // A server action is a public endpoint; only the signed-in user may run it.
  await getCurrentUserId()
  testText = testText.slice(0, MAX_MATCH_TEXT)
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { matches: false, error: `Pattern too long (max ${MAX_PATTERN_LENGTH} characters)` }
  }
  const type: RuleMatchType =
    matchType === 'keyword' || matchType === 'regex' ? toMatchType(matchType) : matchType
  if (type === 'REGEX') {
    return { matches: false, error: 'Regex rules are not supported. Use Contains or Exactly.' }
  }
  const rule: MatchableRule = {
    pattern,
    field: 'MERCHANT',
    matchType: type,
    amountOp: null,
    amountValue: null,
    accountId: null,
    categoryId: '',
    priority: 0,
  }
  return {
    matches: matchRule(rule, {
      accountId: '',
      amount: new Prisma.Decimal(0),
      description: testText,
      originalDescription: testText,
    }),
  }
}

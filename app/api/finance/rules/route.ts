import { NextResponse } from 'next/server'

import {
  dryRunOk,
  financeRead,
  financeWrite,
  gateWrite,
  transactionSample,
  writeFailure,
  writeOk,
} from '@/lib/finance/api-handler'
import { NoQuery, RuleCreateBody, dryRunParams, queryOf } from '@/lib/finance/api-schemas'
import {
  createCategorizationRule,
  matchableRule,
  planRuleOnPast,
  ruleConditions,
  type CreateRuleErrorCode,
  type RulePlan,
} from '@/lib/finance/mutations'
import { listRules } from '@/lib/finance/queries'

export const dynamic = 'force-dynamic'

/** GET /api/finance/rules — read (list_rules). Every rule, highest priority first. */
export async function GET(request: Request) {
  return financeRead(request, 'Rules', NoQuery, queryOf(request), async (userId) => {
    const rules = await listRules(userId)
    return { rules, count: rules.length }
  })
}

/** Typed conflicts from the mutation → status codes, so no 500 escapes. */
const STATUS_BY_CODE: Record<CreateRuleErrorCode, number> = {
  DUPLICATE_PATTERN: 409,
  CATEGORY_NOT_FOUND: 400,
  PATTERN_EMPTY: 400,
  PATTERN_TOO_LONG: 400,
  REGEX_UNSUPPORTED: 400,
}

/**
 * POST /api/finance/rules — write, RW key (create_rule).
 *
 * Preferred over a one-row recategorize: a rule generalizes to future
 * transactions. Nothing here overwrites an existing rule — the same pattern
 * and conditions come back as a 409 carrying that rule's id, and the caller decides.
 *
 * `applyToPast: true` also recategorises matching past rows (never hand-set
 * ones). It follows the dry-run rule: `dryRun: true` counts and samples the
 * rows and creates nothing; over 25 rows the real call quotes the dryRunId.
 * The rule and the past rows are written together or not at all.
 */
export async function POST(request: Request) {
  return financeWrite(request, 'Create categorization rule', RuleCreateBody, async (ctx) => {
    const { userId, actor, body } = ctx
    const { pattern, categoryId, priority, patternType, applyToPast, dryRun, dryRunId } = body
    if ((dryRun || dryRunId !== undefined) && !applyToPast) {
      return writeFailure({
        code: 'INVALID_INPUT',
        error: 'dryRun and dryRunId go with applyToPast',
      })
    }

    const cond = await ruleConditions(userId, body)
    if (!cond.ok) return writeFailure(cond)

    let plan: RulePlan | undefined
    if (applyToPast) {
      if (!pattern.trim())
        return writeFailure({ code: 'PATTERN_EMPTY', error: 'Pattern is required' })
      const planned = await planRuleOnPast(
        userId,
        matchableRule({ pattern, categoryId, priority, ...cond.conditions })
      )
      if ('ok' in planned) return writeFailure(planned)
      plan = planned
      const gate = gateWrite({
        tool: 'create_rule',
        params: dryRunParams(body),
        ids: plan.ids,
        dryRun,
        dryRunId,
      })
      if (gate.kind === 'respond') return gate.response
      if (gate.kind === 'dry-run') {
        return dryRunOk(plan.ids.length, await transactionSample(userId, plan.ids), gate.dryRunId)
      }
    }

    const result = await createCategorizationRule(userId, pattern, categoryId, actor, {
      patternType,
      priority,
      ...cond.conditions,
      applyTo: plan,
    })
    if (!result.success) {
      return NextResponse.json(
        {
          ok: false,
          error: result.error,
          code: result.code,
          ...(result.existingRuleId ? { existingRuleId: result.existingRuleId } : {}),
        },
        { status: STATUS_BY_CODE[result.code] }
      )
    }

    return writeOk({ rule: result.rule, applied: result.applied }, result.auditId, 201)
  })
}

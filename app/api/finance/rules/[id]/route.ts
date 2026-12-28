import {
  dryRunOk,
  financeWrite,
  gateWrite,
  transactionSample,
  writeFailure,
  writeOk,
} from '@/lib/finance/api-handler'
import { EmptyBody, RulePatchBody, dryRunParams } from '@/lib/finance/api-schemas'
import {
  deleteCategorizationRule,
  matchableRule,
  planRuleOnPast,
  previewRuleUpdate,
  updateCategorizationRule,
  type RulePlan,
} from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/**
 * PATCH /api/finance/rules/{id} — write, RW key (update_rule). Fields left out
 * keep their value. `applyToPast` re-runs the updated rule over past rows with
 * the same dry-run rule as create.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Update categorization rule', RulePatchBody, async (ctx) => {
    const { userId, actor, body } = ctx
    const { applyToPast, dryRun, dryRunId, ...patch } = body
    if ((dryRun || dryRunId !== undefined) && !applyToPast) {
      return writeFailure({
        code: 'INVALID_INPUT',
        error: 'dryRun and dryRunId go with applyToPast',
      })
    }

    let plan: RulePlan | undefined
    if (applyToPast) {
      const preview = await previewRuleUpdate(userId, id, patch)
      if (!preview.ok) return writeFailure(preview)
      if (!preview.after.isActive) {
        return writeFailure({
          code: 'RULE_INACTIVE',
          error: 'This rule is switched off, so it is not applied to past transactions',
        })
      }
      const planned = await planRuleOnPast(userId, matchableRule(preview.after))
      if ('ok' in planned) return writeFailure(planned)
      plan = planned
      const gate = gateWrite({
        tool: 'update_rule',
        // The stored rule is bound too: an edit after the dry run invalidates it.
        params: { id, ...dryRunParams(body), ruleState: preview.storedState },
        ids: plan.ids,
        dryRun,
        dryRunId,
      })
      if (gate.kind === 'respond') return gate.response
      if (gate.kind === 'dry-run') {
        return dryRunOk(plan.ids.length, await transactionSample(userId, plan.ids), gate.dryRunId)
      }
    }

    const out = await updateCategorizationRule(userId, id, patch, actor, plan)
    if (!out.ok) return writeFailure(out)
    return writeOk({ rule: out.result, applied: out.applied }, out.auditId)
  })
}

/**
 * DELETE /api/finance/rules/{id} — write, RW key (delete_rule). Removes the
 * rule only; transactions it categorised keep their categories.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Delete categorization rule', EmptyBody, async (ctx) => {
    const out = await deleteCategorizationRule(ctx.userId, id, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}

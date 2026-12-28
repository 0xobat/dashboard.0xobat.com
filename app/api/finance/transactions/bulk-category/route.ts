import {
  dryRunOk,
  financeWrite,
  gateWrite,
  transactionSample,
  writeFailure,
  writeOk,
} from '@/lib/finance/api-handler'
import { BulkCategoryBody, dryRunParams } from '@/lib/finance/api-schemas'
import { applyBulkRecategorize, planBulkRecategorize } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

const TOOL = 'bulk_recategorize'

/**
 * POST /api/finance/transactions/bulk-category — write, RW key (bulk_recategorize).
 *
 * By `ids` or by `filter` (the list_transactions filters). Rows already in
 * the category are not counted. `dryRun: true` returns
 * `{ count, sample, dryRunId }` and writes nothing; a write touching more than
 * 25 rows must send that dryRunId with the same params.
 */
export async function POST(request: Request) {
  return financeWrite(request, 'Bulk recategorize', BulkCategoryBody, async (ctx) => {
    const { userId, actor, body } = ctx
    const params = dryRunParams(body)
    const selection = body.ids ? { ids: [...body.ids].sort() } : { filter: body.filter }
    const planned = await planBulkRecategorize(userId, selection, body.categoryId)
    if (!planned.ok) return writeFailure(planned)

    const gate = gateWrite({
      tool: TOOL,
      params: { ...params, ...(params.ids ? { ids: [...params.ids].sort() } : {}) },
      ids: planned.plan.ids,
      dryRun: body.dryRun,
      dryRunId: body.dryRunId,
    })
    if (gate.kind === 'respond') return gate.response
    if (gate.kind === 'dry-run') {
      return dryRunOk(
        planned.plan.ids.length,
        await transactionSample(userId, planned.plan.ids),
        gate.dryRunId
      )
    }

    const out = await applyBulkRecategorize(userId, planned.plan, actor, TOOL)
    return writeOk(out.result, out.auditId)
  })
}

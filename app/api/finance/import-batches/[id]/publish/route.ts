import {
  dryRunOk,
  financeWrite,
  gateWrite,
  transactionSample,
  writeFailure,
  writeOk,
} from '@/lib/finance/api-handler'
import { PublishBody } from '@/lib/finance/api-schemas'
import { planPublish, publishImportBatch } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

const CHECKS = { requireChecks: true }

/**
 * POST /api/finance/import-batches/{id}/publish — write, RW key
 * (publish_import_batch). Only a STAGED batch with no row left to review.
 * Publishing makes every row in it count, so it follows the dry-run rule:
 * over 25 rows the real call quotes the dryRunId of a dry run.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Publish import batch', PublishBody, async (ctx) => {
    const { userId, actor, body } = ctx
    const plan = await planPublish(userId, id, CHECKS)
    if (!plan.ok) return writeFailure(plan)

    const gate = gateWrite({ tool: 'publish_import_batch', params: { id }, ids: plan.ids, ...body })
    if (gate.kind === 'respond') return gate.response
    if (gate.kind === 'dry-run') {
      return dryRunOk(plan.ids.length, await transactionSample(userId, plan.ids), gate.dryRunId)
    }

    const out = await publishImportBatch(userId, id, actor, CHECKS)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}

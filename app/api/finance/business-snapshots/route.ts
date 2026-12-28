import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { BusinessSnapshotBody } from '@/lib/finance/api-schemas'
import { recordBusinessSnapshot } from '@/lib/finance/business-snapshots'

export const dynamic = 'force-dynamic'

/**
 * POST /api/finance/business-snapshots — write, RW key (record_business_snapshot).
 * One Venn snapshot from the daily job. Top spend labels are Venn text and
 * are stored as data. A repeat with the same takenAt answers the stored row
 * (200, duplicate: true) and writes nothing.
 */
export async function POST(request: Request) {
  return financeWrite(request, 'Record business snapshot', BusinessSnapshotBody, async (ctx) => {
    const out = await recordBusinessSnapshot(ctx.userId, ctx.body, ctx.actor)
    if (!out.ok) return writeFailure(out)
    return writeOk(out.result, out.auditId, out.result.duplicate ? 200 : 201)
  })
}

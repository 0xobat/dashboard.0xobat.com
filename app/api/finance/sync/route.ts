import { financeWrite, writeOk } from '@/lib/finance/api-handler'
import { EmptyBody } from '@/lib/finance/api-schemas'
import { recordAudit } from '@/lib/finance/audit'
import { syncUserItems } from '@/lib/plaid/sync-user'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST /api/finance/sync — write, RW key (trigger_sync). Runs the same
 * sync (transactions and balances) as Sync for the user's active Plaid items.
 */
export async function POST(request: Request) {
  return financeWrite(request, 'Sync', EmptyBody, async (ctx) => {
    const summary = await syncUserItems(ctx.userId)
    const auditId = await recordAudit(prisma, {
      userId: ctx.userId,
      actor: ctx.actor,
      tool: 'trigger_sync',
      entityType: 'sync',
      after: summary,
    })
    return writeOk(summary, auditId)
  })
}

import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * The audit log (spec §6 Behaviour: every write goes to `audit_log` with the
 * actor). Writes record themselves inside the same database transaction as
 * the change, so a change never lands without its row and a rolled-back
 * change leaves none.
 */

/** Who made a write. `web` is the signed-in screens; `system` is anything unattributed. */
export type FinanceActor = 'claude' | 'reader' | 'snapshot' | 'web' | 'system'

/** The slice of a Prisma client recordAudit needs, so tests can pass a fake. */
export type AuditWriter = Pick<PrismaClient | Prisma.TransactionClient, 'auditLog'>

export interface AuditEntry {
  userId: string
  actor: FinanceActor
  /** The tool or action name, e.g. 'bulk_recategorize'. */
  tool: string
  entityType: string
  entityId?: string | null
  before?: unknown
  after?: unknown
}

/**
 * Plain JSON for a Json column: Decimals become numbers, Dates ISO strings,
 * undefined is dropped. `null`/`undefined` mean "no value" and store SQL NULL.
 */
export function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined
  return JSON.parse(
    // Decimal's toJSON runs before a replacer sees the value, so read the raw
    // value off the holder to turn it into a number rather than a string.
    JSON.stringify(value, function (this: Record<string, unknown>, key, v) {
      const raw = key === '' ? v : this[key]
      return raw !== null && typeof raw === 'object' && Prisma.Decimal.isDecimal(raw)
        ? Number(raw)
        : v
    })
  ) as Prisma.InputJsonValue
}

/** Records one audit row and returns its id. */
export async function recordAudit(tx: AuditWriter, entry: AuditEntry): Promise<string> {
  const row = await tx.auditLog.create({
    data: {
      userId: entry.userId,
      actor: entry.actor,
      tool: entry.tool.slice(0, 64),
      entityType: entry.entityType.slice(0, 40),
      entityId: entry.entityId ? entry.entityId.slice(0, 64) : null,
      before: auditJson(entry.before),
      after: auditJson(entry.after),
    },
    select: { id: true },
  })
  return row.id
}

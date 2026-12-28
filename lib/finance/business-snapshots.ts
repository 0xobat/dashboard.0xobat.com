import { readTimeZone } from '@/lib/finance/user-settings'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recordAudit, type FinanceActor } from '@/lib/finance/audit'
import {
  snapshotTimingProblem,
  toBusinessView,
  type BusinessSnapshotData,
  type BusinessView,
  type SnapshotMonth,
  type TopSpendLine,
} from '@/lib/finance/business'
import { SNAPSHOT_FUTURE_SLACK_MS, SNAPSHOT_MAX_AGE_DAYS } from '@/lib/finance/api-schemas'
import type { WriteFailure } from '@/lib/finance/mutations'

/**
 * Business snapshots in the database. Session-free: every function
 * takes the userId. The maths lives in lib/finance/business.ts.
 */

type SnapshotRow = Prisma.BusinessSnapshotGetPayload<{ omit: { raw: true } }>

/** Reads a JSON column defensively: anything not shaped right is dropped, never invented. */
function jsonArray<T>(value: Prisma.JsonValue, pick: (item: Record<string, unknown>) => T | null) {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? (pick(item as Record<string, unknown>) ?? [])
      : []
  )
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function toSnapshotData(row: SnapshotRow): BusinessSnapshotData {
  return {
    id: row.id,
    takenAt: row.takenAt,
    source: row.source,
    currency: row.currency,
    cash: Number(row.cash),
    spendMtd: Number(row.spendMtd),
    revenueMtd: Number(row.revenueMtd),
    revenueYtd: Number(row.revenueYtd),
    unpaidInvoices: Number(row.unpaidInvoices),
    unpaidInvoiceCount: row.unpaidInvoiceCount,
    topSpend: jsonArray<TopSpendLine>(row.topSpend, (i) =>
      typeof i.label === 'string' && num(i.amount) !== null
        ? { label: i.label, amount: num(i.amount)! }
        : null
    ),
    months: jsonArray<SnapshotMonth>(row.months, (i) =>
      typeof i.month === 'string' && num(i.moneyIn) !== null && num(i.moneyOut) !== null
        ? { month: i.month, moneyIn: num(i.moneyIn)!, moneyOut: num(i.moneyOut)! }
        : null
    ),
  }
}

/** The newest snapshot by takenAt, or null before the first one. */
export async function latestSnapshot(userId: string): Promise<BusinessSnapshotData | null> {
  const row = await prisma.businessSnapshot.findFirst({
    where: { userId },
    orderBy: { takenAt: 'desc' },
    omit: { raw: true },
  })
  return row ? toSnapshotData(row) : null
}

/**
 * Snapshots that may fall in the month in the user's time zone, for
 * revenueInMonth, which keeps the ones that do. A zone is at most a day from
 * UTC, so the read takes a day either side of the UTC month.
 */
export async function snapshotsForMonth(
  userId: string,
  month: string
): Promise<BusinessSnapshotData[]> {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const rows = await prisma.businessSnapshot.findMany({
    where: {
      userId,
      takenAt: { gte: new Date(Date.UTC(y, m - 1, 0)), lt: new Date(Date.UTC(y, m, 2)) },
    },
    omit: { raw: true },
  })
  return rows.map(toSnapshotData)
}

/** The latest snapshot with its age, staleness, period figures and runway. */
export async function loadBusinessView(userId: string, now = new Date()): Promise<BusinessView> {
  const [snapshot, timeZone] = await Promise.all([latestSnapshot(userId), readTimeZone(userId)])
  return toBusinessView(snapshot, now, timeZone)
}

export interface BusinessSnapshotInput {
  takenAt?: string
  source?: 'venn'
  currency?: 'CAD'
  cash: number
  spendMtd: number
  revenueMtd: number
  revenueYtd: number
  unpaidInvoices: number
  unpaidInvoiceCount?: number
  topSpend: TopSpendLine[]
  months: SnapshotMonth[]
  raw?: Record<string, unknown>
}

export interface RecordedSnapshot {
  id: string
  takenAt: string
  /** A snapshot with this takenAt already existed; nothing new was written. */
  duplicate: boolean
}

export type RecordSnapshotResult =
  | { ok: true; result: RecordedSnapshot; auditId: string | null }
  | WriteFailure

const failure = (error: string): WriteFailure => ({ ok: false, code: 'INVALID_INPUT', error })

/**
 * Store one snapshot with its audit row. A second write with the same
 * takenAt answers the stored row and writes nothing, so a
 * retried daily job is harmless.
 */
export async function recordBusinessSnapshot(
  userId: string,
  input: BusinessSnapshotInput,
  actor: FinanceActor,
  now = new Date()
): Promise<RecordSnapshotResult> {
  const takenAt = input.takenAt ? new Date(input.takenAt) : now
  const problem = snapshotTimingProblem({ takenAt, months: input.months }, now, {
    futureSlackMs: SNAPSHOT_FUTURE_SLACK_MS,
    maxAgeDays: SNAPSHOT_MAX_AGE_DAYS,
    timeZone: await readTimeZone(userId),
  })
  if (problem) return failure(problem)

  const findDuplicate = async (): Promise<RecordSnapshotResult | null> => {
    const existing = await prisma.businessSnapshot.findUnique({
      where: { userId_takenAt: { userId, takenAt } },
      select: { id: true },
    })
    return existing
      ? {
          ok: true,
          result: { id: existing.id, takenAt: takenAt.toISOString(), duplicate: true },
          auditId: null,
        }
      : null
  }
  const duplicate = await findDuplicate()
  if (duplicate) return duplicate

  const data = {
    takenAt,
    source: input.source ?? 'venn',
    currency: input.currency ?? 'CAD',
    cash: input.cash,
    spendMtd: input.spendMtd,
    revenueMtd: input.revenueMtd,
    revenueYtd: input.revenueYtd,
    unpaidInvoices: input.unpaidInvoices,
    unpaidInvoiceCount: input.unpaidInvoiceCount ?? null,
    topSpend: input.topSpend.map((t) => ({ label: t.label, amount: t.amount })),
    months: input.months.map((m) => ({ month: m.month, moneyIn: m.moneyIn, moneyOut: m.moneyOut })),
  }

  try {
    return await insert()
  } catch (error) {
    // Two retries racing on the same takenAt: the loser answers the winner's row.
    if ((error as { code?: string } | null)?.code === 'P2002') {
      const raced = await findDuplicate()
      if (raced) return raced
    }
    throw error
  }

  async function insert(): Promise<RecordSnapshotResult> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.businessSnapshot.create({
        data: {
          userId,
          ...data,
          raw: (input.raw as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull,
        },
        select: { id: true },
      })
      const auditId = await recordAudit(tx, {
        userId,
        actor,
        tool: 'record_business_snapshot',
        entityType: 'business_snapshot',
        entityId: row.id,
        // The figures, not the raw payload: the audit row says what was recorded.
        after: { ...data, takenAt: takenAt.toISOString() },
      })
      return {
        ok: true as const,
        result: { id: row.id, takenAt: takenAt.toISOString(), duplicate: false },
        auditId,
      }
    })
  }
}

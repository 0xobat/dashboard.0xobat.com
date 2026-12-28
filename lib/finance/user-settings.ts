import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recordAudit } from '@/lib/finance/audit'
import { DEFAULT_GUARDRAIL_SETTINGS } from '@/lib/finance/guardrails'
import { DEFAULT_TIME_ZONE, timeZoneOrDefault } from '@/lib/finance/time-zone'

/** The single-row settings (spec section 5), as plain numbers for the screens. */
export interface UserSettings {
  minRunwayMonths: number
  minChequingMonths: number
  requireZeroCredit: boolean
  chequingAccountId: string | null
  staleDays: number
  /** The Business module (Venn snapshots): its nav item, widgets, tab and screen. */
  businessEnabled: boolean
  /** Name in the account menu; null shows the start of the email instead. */
  displayName: string | null
  /** IANA zone name; "today" and "this month" are read in it. */
  timeZone: string
}

const DEFAULTS: UserSettings = {
  ...DEFAULT_GUARDRAIL_SETTINGS,
  chequingAccountId: null,
  staleDays: 3,
  businessEnabled: false,
  displayName: null,
  timeZone: DEFAULT_TIME_ZONE,
}

/** Server-only: callers pass a userId they resolved themselves. Not a 'use server' module. */
export async function readSettings(userId: string): Promise<UserSettings> {
  const row = await prisma.settings.findUnique({ where: { userId } })
  if (!row) return { ...DEFAULTS }
  return {
    minRunwayMonths: Number(row.minRunwayMonths),
    minChequingMonths: Number(row.minChequingMonths),
    requireZeroCredit: row.requireZeroCredit,
    chequingAccountId: row.chequingAccountId,
    staleDays: row.staleDays,
    businessEnabled: row.businessEnabled,
    displayName: row.displayName,
    timeZone: timeZoneOrDefault(row.timeZone),
  }
}

/**
 * The user's time zone alone, for the loaders that need nothing else from the
 * row. Inside a transaction pass its client, so the read shares its connection.
 */
export async function readTimeZone(
  userId: string,
  db: Pick<Prisma.TransactionClient, 'settings'> = prisma
): Promise<string> {
  const row = await db.settings.findUnique({ where: { userId }, select: { timeZone: true } })
  return timeZoneOrDefault(row?.timeZone)
}

/** Saves a change to the user's settings row, checked by the caller, with its audit row. */
export async function writeSettings(
  userId: string,
  data: Omit<Prisma.SettingsUncheckedCreateInput, 'userId'>,
  tool: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const before = await tx.settings.findUnique({ where: { userId } })
    const after = await tx.settings.upsert({
      where: { userId },
      update: data,
      create: { userId, ...data },
    })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool,
      entityType: 'settings',
      before,
      after,
    })
  })
}

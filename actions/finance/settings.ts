'use server'

import { Prisma } from '@prisma/client'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { readSettings, writeSettings, type UserSettings } from '@/lib/finance/user-settings'
import { getCurrentUserId } from './auth'

export type SettingsPatch = Partial<
  Pick<
    UserSettings,
    'minRunwayMonths' | 'minChequingMonths' | 'requireZeroCredit' | 'chequingAccountId'
  >
>

/** Months 0–36 with at most one decimal (the column is Decimal(4, 1)). */
function validMonths(value: unknown, field: string): Prisma.Decimal {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 36) {
    throw new Error(`${field} must be between 0 and 36 months`)
  }
  if (Math.round(value * 10) !== value * 10) {
    throw new Error(`${field} takes at most one decimal`)
  }
  return new Prisma.Decimal(value.toFixed(1))
}

export async function updateSettings(patch: SettingsPatch): Promise<UserSettings> {
  const userId = await getCurrentUserId()

  const data: Omit<Prisma.SettingsUncheckedCreateInput, 'userId'> = {}
  if (patch.minRunwayMonths !== undefined) {
    data.minRunwayMonths = validMonths(patch.minRunwayMonths, 'Runway minimum')
  }
  if (patch.minChequingMonths !== undefined) {
    data.minChequingMonths = validMonths(patch.minChequingMonths, 'Chequing minimum')
  }
  if (patch.requireZeroCredit !== undefined) {
    if (typeof patch.requireZeroCredit !== 'boolean') throw new Error('Invalid credit setting')
    data.requireZeroCredit = patch.requireZeroCredit
  }
  if (patch.chequingAccountId !== undefined) {
    if (patch.chequingAccountId !== null) {
      const account = await prisma.account.findFirst({
        where: { id: patch.chequingAccountId, userId, type: 'CASH' },
        select: { id: true },
      })
      if (!account) throw new Error('Chequing account not found')
    }
    data.chequingAccountId = patch.chequingAccountId
  }

  await writeSettings(userId, data, 'update_settings')

  revalidatePath('/runway')
  return readSettings(userId)
}

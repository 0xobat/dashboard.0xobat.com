'use server'

import { prisma } from '@/lib/prisma'
import { getCurrentUserId } from './auth'

/** Every stored institution logo as `{ [institutionKey]: dataUrl }`. */
export async function getInstitutionLogos(): Promise<Record<string, string>> {
  await getCurrentUserId()
  const rows = await prisma.institutionLogo.findMany({ select: { key: true, logo: true } })
  return Object.fromEntries(rows.map((r) => [r.key, r.logo]))
}

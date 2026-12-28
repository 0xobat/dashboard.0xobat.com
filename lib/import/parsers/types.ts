import type { Prisma } from '@prisma/client'

/** One row of any export, in the shape the import pipeline stages. */
export interface ParsedRow {
  sourceKey: string // account key for AccountAlias lookup
  date: string // YYYY-MM-DD
  amount: Prisma.Decimal // out negative, in positive
  description: string // merchant or cleaned description
  originalDescription: string
  pending: boolean
  externalId?: string
  categoryName?: string // Monarch only
  hidden?: boolean // Monarch only
  runningBalance?: Prisma.Decimal
  /** YYYY-MM-DD the issuer processed the row (Amex); statements close on it. */
  postedDate?: string
}

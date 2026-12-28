import { Prisma } from '@prisma/client'

/**
 * True when a Prisma error is "relation/table does not exist" — i.e. a migration
 * that adds a table hasn't been applied yet in this environment. Lets read paths
 * degrade gracefully (empty result) instead of throwing a 500 right after a
 * deploy but before `prisma migrate deploy` runs.
 *
 * Postgres error code 42P01 = undefined_table. Prisma surfaces it as either a
 * known request error (P2021/P2022) or a raw error carrying the PG code.
 */
export function isMissingRelation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // P2021: table does not exist, P2022: column does not exist
    if (error.code === 'P2021' || error.code === 'P2022') return true
  }
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('42P01') || message.includes('does not exist')
}

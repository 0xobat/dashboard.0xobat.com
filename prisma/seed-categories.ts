/**
 * Seeds category groups and categories.
 *
 *   IMPORT_TARGET=local DATABASE_URL=… DIRECT_URL=… bun prisma/seed-categories.ts
 *
 * Idempotent. Matches existing groups and categories by normalised name and
 * updates them in place, so transactions and rules keep their category ids.
 * Existing categories not in the seed are set inactive; rules pointing at them
 * are re-pointed (by normalised name, via LEGACY_CATEGORY_TARGETS) or
 * deactivated. Transactions are not touched.
 *
 * The user is SEED_USER_ID, or the sole user that owns accounts.
 */
import { PrismaClient } from '@prisma/client'
import { assertImportTarget } from '@/lib/import/target-guard'
import { seedCategories } from '@/lib/import/seed-categories-run'

assertImportTarget(process.env, process.argv)

const prisma = new PrismaClient()

async function resolveUserId(): Promise<string> {
  const configured = process.env.SEED_USER_ID?.trim()
  if (configured) return configured
  const rows = await prisma.account.findMany({ distinct: ['userId'], select: { userId: true } })
  if (rows.length !== 1) {
    throw new Error(`Expected one user with accounts, found ${rows.length}. Set SEED_USER_ID.`)
  }
  return rows[0]!.userId
}

async function main() {
  const userId = await resolveUserId()
  const summary = await seedCategories(prisma, userId)
  console.log('Category seed complete:', summary)
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

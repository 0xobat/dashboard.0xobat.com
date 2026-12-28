/**
 * `bun run db:setup`: everything a database needs, in one command.
 *
 *   IMPORT_TARGET=production DATABASE_URL=… DIRECT_URL=… bun run db:setup -- --confirm-production
 *   IMPORT_TARGET=local      DATABASE_URL=… DIRECT_URL=… bun run db:setup
 *
 * 1. Applies the migrations (`prisma migrate deploy`).
 * 2. On Supabase, runs `prisma/rls-policies.sql`: no table access through the
 *    Data API, and row level security on every table. Then checks it.
 * 3. Gives the user the starting categories, if they have none yet.
 *
 * Safe to repeat: applied migrations are skipped, the policy file replaces its
 * own policies, and a user who already has categories is left alone. The user
 * is SEED_USER_ID, or the only user in Supabase Auth.
 *
 * The same guard as the other row-writing scripts applies
 * (lib/import/target-guard.ts): anything hosted counts as `production` and
 * needs the flag. Both URLs must be given: migrations go through DIRECT_URL.
 */
import { spawnSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'
import { assertImportTarget } from '../lib/import/target-guard'
import { seedCategories } from '../lib/import/seed-categories-run'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function run(label: string, args: string[]) {
  console.log(`\n${label}`)
  const result = spawnSync('bunx', args, { stdio: 'inherit', env: process.env })
  if (result.error) fail(result.error.message)
  if (result.status !== 0) fail(`${label} failed. Nothing after it was run.`)
}

try {
  const target = assertImportTarget(process.env, process.argv)
  if (!process.env.DATABASE_URL || !process.env.DIRECT_URL) {
    throw new Error('Set both DATABASE_URL and DIRECT_URL')
  }
  console.log(`Target: ${target} database`)
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}

run('1. Migrations', ['prisma', 'migrate', 'deploy'])

const prisma = new PrismaClient()

/** Supabase has an `auth` schema; a plain Postgres (a local container, CI) does not. */
async function isSupabase(): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ found: boolean }[]>`
    SELECT to_regclass('auth.users') IS NOT NULL AS found`
  return rows[0]?.found === true
}

async function tablesWithoutRls(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname <> '_prisma_migrations' AND NOT c.relrowsecurity
    ORDER BY 1`
  return rows.map((r) => r.name)
}

async function resolveUserId(supabase: boolean): Promise<string | null> {
  const configured = process.env.SEED_USER_ID?.trim()
  if (configured) return configured
  if (!supabase) return null
  const users = await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM auth.users`
  if (users.length === 1) return users[0]!.id
  console.log(
    users.length === 0
      ? 'No user yet. Create yours in Supabase (Authentication › Users), then run this again.'
      : `${users.length} users found. Set SEED_USER_ID to the one that should get the categories.`
  )
  return null
}

async function main() {
  const supabase = await isSupabase()

  if (supabase) {
    run('2. Row level security', [
      'prisma',
      'db',
      'execute',
      '--file',
      'prisma/rls-policies.sql',
      '--schema',
      'prisma/schema.prisma',
    ])
    const open = await tablesWithoutRls()
    if (open.length > 0) {
      fail(
        `These tables have no row level security: ${open.join(', ')}. Add them to prisma/rls-policies.sql.`
      )
    }
    console.log('Every table has row level security.')
  } else {
    console.log('\n2. Row level security: skipped, this database is not Supabase.')
  }

  console.log('\n3. Starting categories')
  const userId = await resolveUserId(supabase)
  if (!userId) {
    if (!supabase) console.log('Skipped: set SEED_USER_ID to seed a user on this database.')
    return
  }
  const existing = await prisma.category.count({ where: { userId } })
  if (existing > 0) {
    console.log(`Skipped: this user already has ${existing} categories.`)
    return
  }
  const summary = await seedCategories(prisma, userId)
  console.log(`Added ${summary.groupsCreated} groups and ${summary.categoriesCreated} categories.`)
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

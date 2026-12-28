/**
 * `bun run db:migrate`: `prisma migrate dev`, only against a local database or
 * a branch database named in MIGRATE_BRANCH_REF (lib/import/target-guard.ts).
 * `.env` is read only to learn which project is production.
 * Arguments pass through, e.g. `bun run db:migrate --name add_column`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { assertMigrateTarget, productionRefs } from '../lib/import/target-guard'

try {
  const envFile = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}
  const target = assertMigrateTarget(process.env, productionRefs(envFile, process.env))
  console.log(`Target: ${target} database`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

const run = spawnSync('bunx', ['prisma', 'migrate', 'dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
})
if (run.error) console.error(run.error.message)
process.exit(run.status ?? 1)

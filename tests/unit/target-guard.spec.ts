import { test, expect } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  assertImportTarget,
  assertMigrateTarget,
  productionRefs,
} from '../../lib/import/target-guard'

const LOCAL = 'postgresql://user:pw@localhost:5432/db'
const REMOTE = 'postgresql://user:pw@db.example.com:5432/db'

test('local target with local URLs is allowed', () => {
  expect(
    assertImportTarget({ IMPORT_TARGET: 'local', DATABASE_URL: LOCAL, DIRECT_URL: LOCAL }, [])
  ).toBe('local')
  expect(
    assertImportTarget({ IMPORT_TARGET: 'local', DATABASE_URL: 'postgresql://u@127.0.0.1/db' }, [])
  ).toBe('local')
})

test('local target refuses a remote URL without echoing it', () => {
  for (const env of [
    { IMPORT_TARGET: 'local', DATABASE_URL: REMOTE },
    { IMPORT_TARGET: 'local', DATABASE_URL: LOCAL, DIRECT_URL: REMOTE },
    { IMPORT_TARGET: 'local' },
  ]) {
    let message = ''
    try {
      assertImportTarget(env, [])
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).not.toBe('')
    expect(message).not.toContain('example.com')
  }
})

test('production needs the confirm flag', () => {
  expect(() =>
    assertImportTarget({ IMPORT_TARGET: 'production', DATABASE_URL: REMOTE }, [])
  ).toThrow()
  expect(
    assertImportTarget({ IMPORT_TARGET: 'production', DATABASE_URL: REMOTE }, [
      '--confirm-production',
    ])
  ).toBe('production')
})

test('no target is refused', () => {
  expect(() => assertImportTarget({ DATABASE_URL: LOCAL }, [])).toThrow()
})

// Made-up project refs.
const BRANCH = 'branchbranchbranchbr'
const PROD = 'prodprodprodprodprod'
const branchUrls = (ref: string) => ({
  DATABASE_URL: `postgresql://postgres.${ref}:pw@aws-0-region.pooler.supabase.com:6543/postgres`,
  DIRECT_URL: `postgresql://postgres:pw@db.${ref}.supabase.co:5432/postgres`,
})

test('migrate dev runs against a local database only when both URLs are local', () => {
  expect(assertMigrateTarget({ DATABASE_URL: LOCAL, DIRECT_URL: LOCAL }, [])).toBe('local')
  for (const env of [
    // Migrations go through DIRECT_URL, so a local DATABASE_URL proves nothing.
    { DATABASE_URL: LOCAL, DIRECT_URL: REMOTE },
    { DATABASE_URL: REMOTE, DIRECT_URL: LOCAL },
    // Prisma fills a missing one from .env, which is production.
    { DATABASE_URL: LOCAL },
    { DATABASE_URL: LOCAL, DIRECT_URL: '' },
    { DIRECT_URL: LOCAL },
    {},
    // The import scripts' production switch does not open it either.
    { DATABASE_URL: REMOTE, DIRECT_URL: REMOTE, IMPORT_TARGET: 'production' },
  ]) {
    let message = ''
    try {
      assertMigrateTarget(env, [PROD])
    } catch (e) {
      message = String(e)
    }
    expect(message).toMatch(/Error/)
    expect(message).not.toContain('example.com')
    expect(message).not.toContain('pw')
  }
})

test('migrate dev reaches a branch database only when the branch is named', () => {
  const env = branchUrls(BRANCH)
  expect(assertMigrateTarget({ ...env, MIGRATE_BRANCH_REF: BRANCH }, [PROD])).toBe('branch')
  expect(() => assertMigrateTarget(env, [PROD])).toThrow(/MIGRATE_BRANCH_REF/)
  // Naming the branch while a URL still points elsewhere is the mistake to catch.
  expect(() =>
    assertMigrateTarget(
      { ...env, DIRECT_URL: branchUrls(PROD).DIRECT_URL, MIGRATE_BRANCH_REF: BRANCH },
      [PROD]
    )
  ).toThrow(/DIRECT_URL/)
  expect(() =>
    assertMigrateTarget({ ...branchUrls(PROD), MIGRATE_BRANCH_REF: BRANCH }, [PROD])
  ).toThrow(/DATABASE_URL/)
})

test('migrate dev refuses production even when it is named as the branch', () => {
  const env = { ...branchUrls(PROD), MIGRATE_BRANCH_REF: PROD }
  expect(() => assertMigrateTarget(env, [PROD])).toThrow(/names the production project/)
  // With production unknown there is nothing to check the ref against.
  expect(() => assertMigrateTarget(env, [])).toThrow(/PRODUCTION_PROJECT_REF/)
})

test('the branch must be named by its whole project ref, not another part of the URL', () => {
  for (const ref of ['postgres', 'supabase', 'pooler', 'aws-0-region', 'db', 'co', 'branch']) {
    expect(() =>
      assertMigrateTarget({ ...branchUrls(PROD), MIGRATE_BRANCH_REF: ref }, [PROD])
    ).toThrow(/not a Supabase project ref/)
  }
  // The ref counts only where Supabase puts it.
  for (const url of [
    `postgresql://postgres.${PROD}:pw@${BRANCH}.pooler.supabase.com:6543/postgres`,
    `postgresql://postgres.${BRANCH}:pw@db.${PROD}.supabase.co:5432/postgres`,
    `postgresql://postgres.${BRANCH}:pw@db.example.com:5432/postgres`,
  ]) {
    expect(() =>
      assertMigrateTarget({ DATABASE_URL: url, DIRECT_URL: url, MIGRATE_BRANCH_REF: BRANCH }, [
        PROD,
      ])
    ).toThrow(/DATABASE_URL is not for the branch/)
  }
})

test('production is the project the .env file is for, or the one named', () => {
  expect(productionRefs(branchUrls(PROD), {})).toEqual([PROD])
  expect(
    productionRefs({ NEXT_PUBLIC_SUPABASE_URL: `https://${PROD}.supabase.co` }, branchUrls(BRANCH))
  ).toEqual([PROD])
  expect(productionRefs({}, { PRODUCTION_PROJECT_REF: PROD })).toEqual([PROD])
  expect(productionRefs({ DATABASE_URL: LOCAL }, {})).toEqual([])
  expect(() => productionRefs({}, { PRODUCTION_PROJECT_REF: 'main' })).toThrow(/project ref/)
})

/**
 * Runs the db:migrate script with a stand-in for bunx, so Prisma never starts,
 * in an empty folder, so the checkout's own .env is never read.
 */
function runMigrateScript(env: Record<string, string>, envFile?: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'migrate-guard-'))
  const calls = path.join(dir, 'calls')
  writeFileSync(path.join(dir, 'bunx'), `#!/bin/sh\necho "$@" >> "${calls}"\nexit 3\n`, {
    mode: 0o755,
  })
  if (envFile) writeFileSync(path.join(dir, '.env'), envFile)
  try {
    const script = path.resolve('scripts/migrate-dev.ts')
    const run = spawnSync('bun', ['--no-env-file', script, '--name', 'x'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        NODE_ENV: 'test',
        PATH: `${dir}:${process.env.PATH}`,
        HOME: dir,
        ...env,
      },
    })
    return { status: run.status, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('db:migrate stops before Prisma starts unless the target is allowed', () => {
  const refused = runMigrateScript({ DATABASE_URL: LOCAL, DIRECT_URL: REMOTE })
  expect(refused).toEqual({ status: 1, calls: '' })
  // Allowed: the arguments and Prisma's exit code pass through.
  const allowed = runMigrateScript({ DATABASE_URL: LOCAL, DIRECT_URL: LOCAL })
  expect(allowed).toEqual({ status: 3, calls: 'prisma migrate dev --name x\n' })
})

test('db:migrate learns which project is production from the .env file', () => {
  const dotEnv = Object.entries(branchUrls(PROD))
    .map(([name, url]) => `${name}="${url}"\n`)
    .join('')
  const named = (ref: string) => ({ ...branchUrls(ref), MIGRATE_BRANCH_REF: ref })
  expect(runMigrateScript(named(PROD), dotEnv)).toEqual({ status: 1, calls: '' })
  expect(runMigrateScript(named(PROD))).toEqual({ status: 1, calls: '' })
  expect(runMigrateScript(named(BRANCH), dotEnv).status).toBe(3)
})

test('every package script that writes to the database goes through a guard', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>
  }
  for (const [name, command] of Object.entries(scripts)) {
    expect(command, name).not.toMatch(/prisma (migrate|db)\b/)
  }
  for (const name of ['db:migrate', 'db:seed-categories', 'db:setup']) {
    const file = scripts[name]!.match(/^bun (\S+\.ts)$/)?.[1]
    expect(readFileSync(file!, 'utf8'), name).toMatch(/assert(Import|Migrate)Target\(process\.env/)
  }
  // The old seed had no guard, and re-pointed rules the user had changed.
  expect(existsSync('prisma/seed.ts')).toBe(false)
  expect(scripts).not.toHaveProperty('db:seed')
})

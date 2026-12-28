import { test, expect } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'

// Comments out, so a statement that is only described does not count.
const sql = readFileSync('prisma/rls-policies.sql', 'utf8').replace(/--.*$/gm, '')
const schema = readFileSync('prisma/schema.prisma', 'utf8')
const tables = [...schema.matchAll(/^\s*@@map\("([^"]+)"\)/gm)].map((m) => m[1]!)

test('every table in the schema has row level security', () => {
  // Every model names its table, so no table can hide from the @@map scan.
  expect(tables).toHaveLength([...schema.matchAll(/^model /gm)].length)
  const enabled = [...sql.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/g)].map(
    (m) => m[1]!
  )
  expect([...enabled].sort()).toEqual([...tables].sort())
})

test('the Data API roles have no table access, on today’s tables or later ones', () => {
  expect(sql).toMatch(/^REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;/m)
  expect(sql).toMatch(
    /^ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;/m
  )
  expect(sql).not.toMatch(/\bGRANT\b/i)
})

test('the single schema migration keeps the constraints Prisma cannot express', () => {
  expect(readdirSync('prisma/migrations').filter((f) => !f.endsWith('.toml'))).toHaveLength(1)
  const dirs = readdirSync('prisma/migrations').filter((f) => !f.endsWith('.toml'))
  const init = readFileSync(`prisma/migrations/${dirs[0]}/migration.sql`, 'utf8')
  expect(init).toContain('"budgets_one_target_check"')
  expect(init).toContain('"budgets_user_month_category_key"')
  expect(init).toContain('"budgets_user_month_group_key"')
  expect(init).toContain('"recurring_streams_user_merchant_no_account_key"')
  // Every table the migration creates is locked by the policy file.
  for (const [, table] of init.matchAll(/CREATE TABLE "([a-z_]+)"/g)) {
    expect(sql, table).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
  }
})

test('the migration alone locks every table it creates', () => {
  // Someone who runs plain `prisma migrate deploy` on Supabase never runs the policy file.
  const init = readFileSync('prisma/migrations/0_init/migration.sql', 'utf8').replace(/--.*$/gm, '')
  const created = [...init.matchAll(/^CREATE TABLE ("[^"]+")/gm)].map((m) => m[1]!)
  const locked = [...init.matchAll(/^ALTER TABLE ("[^"]+") ENABLE ROW LEVEL SECURITY;/gm)].map(
    (m) => m[1]!
  )
  expect(created).toHaveLength(tables.length)
  expect([...locked].sort()).toEqual([...created].sort())
  // The lock comes after the last table, so none is created behind it.
  expect(init.indexOf('ENABLE ROW LEVEL SECURITY')).toBeGreaterThan(
    init.lastIndexOf('CREATE TABLE')
  )
})

test('the migration takes table access from the Data API roles, only where they exist', () => {
  const init = readFileSync('prisma/migrations/0_init/migration.sql', 'utf8').replace(/--.*$/gm, '')
  const guarded = init.match(/DO \$\$\s*BEGIN\s+IF ([\s\S]+?) THEN([\s\S]+?)END IF;\s*END\s*\$\$;/)
  expect(guarded).not.toBeNull()
  const [, condition, body] = guarded!
  // A plain Postgres has neither role, and the migration must still apply there.
  expect(condition).toMatch(/pg_roles/)
  expect(condition).toContain("'anon'")
  expect(condition).toContain("'authenticated'")
  expect(body).toContain('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;')
  expect(body).toContain(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;'
  )
  // Nowhere outside the guard.
  const outside = init.replace(guarded![0], '')
  expect(outside).not.toMatch(/\b(anon|authenticated)\b/)
  expect(init).not.toMatch(/\bGRANT\b/i)
})

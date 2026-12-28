import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const schema = readFileSync('prisma/schema.prisma', 'utf8')
const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]).sort()

test('only the finance models remain', () => {
  expect(models).toEqual([
    'Account',
    'AccountAlias',
    'AccountBalanceDay',
    'AuditLog',
    'Budget',
    'BusinessSnapshot',
    'CategorizationRule',
    'Category',
    'CategoryGroup',
    'FxRate',
    'Goal',
    'GoalAccount',
    'GoalProgress',
    'ImportBatch',
    'InstitutionLogo',
    'MonthlyReview',
    'NWSnapshot',
    'NotificationLog',
    'PlaidAccount',
    'PlaidItem',
    'PushSubscription',
    'RecurringStream',
    'Settings',
    'SyncRun',
    'Transaction',
  ])
})

test('goals no longer point at removed modules', () => {
  expect(schema).not.toMatch(/life_area_id|vision_period_id|parent_goal_id/)
})

test('the schema has goal kinds, budgets, recurring streams, reviews and settings', () => {
  expect(schema).toMatch(/enum GoalKind \{\s+[^}]*SAVINGS[^}]*NET_WORTH[^}]*REVENUE[^}]*CUSTOM/)
  expect(schema).toMatch(/kind\s+GoalKind\s+@default\(SAVINGS\)/)
  expect(schema).toMatch(/@@unique\(\[userId, month, categoryId, groupId\]\)/)
  expect(schema).toMatch(/@@unique\(\[userId, merchantKey, accountId\]\)/)
  for (const table of ['budgets', 'recurring_streams', 'monthly_reviews', 'settings']) {
    expect(schema).toContain(`@@map("${table}")`)
  }
})

test('account aliases are unique per owner, not across users', () => {
  const alias = schema.match(/^model AccountAlias \{[\s\S]*?^\}/m)?.[0] ?? ''
  expect(alias).toMatch(/userId\s+String\s+@map\("user_id"\)/)
  expect(alias).toContain('@@unique([userId, source, key])')
  expect(alias).not.toContain('@@unique([source, key])')
  const accounts = readFileSync('lib/import/accounts.ts', 'utf8')
  expect(accounts).toContain('userId_source_key: { userId,')
})

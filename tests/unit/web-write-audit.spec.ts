import { test, expect } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { writeMonthBalances } from '../../lib/finance/month-balances'
import { reopenReview } from '../../lib/finance/review'
import { fakeTables } from './helpers/fake-tables'

// Made-up rows in memory: nothing connects.
const d = (v: number) => new Prisma.Decimal(v)

test('overwriting a month-end balance records what it was', async () => {
  const { auditLog, nWSnapshot } = fakeTables({
    nWSnapshot: [
      { userId: 'u1', accountId: 'a1', month: '2026-11', balance: d(100), notes: 'From the bank' },
      { userId: 'u1', accountId: 'a2', month: '2026-11', balance: d(50), notes: null },
    ],
  })
  const save = (rows: { accountId: string; balance: Prisma.Decimal }[]) =>
    prisma.$transaction((tx) =>
      writeMonthBalances(tx, 'u1', '2026-11', rows, 'save_month_balances', { skipUnchanged: true })
    )
  await save([
    { accountId: 'a1', balance: d(120) },
    { accountId: 'a2', balance: d(50) },
    { accountId: 'a3', balance: d(7) },
  ])
  expect(auditLog).toHaveLength(1)
  expect(auditLog[0]).toMatchObject({
    actor: 'web',
    tool: 'save_month_balances',
    entityId: '2026-11',
    before: {
      balances: [
        { accountId: 'a1', balance: 100, notes: 'From the bank' },
        { accountId: 'a3', balance: null, notes: null },
      ],
    },
    after: {
      balances: [
        { accountId: 'a1', balance: 120 },
        { accountId: 'a3', balance: 7 },
      ],
    },
  })
  // A save that changes nothing writes nothing.
  expect(nWSnapshot[0]!.notes).toBeNull()
  await save([{ accountId: 'a1', balance: d(120) }])
  expect(auditLog).toHaveLength(1)
})

test('reopening a review records when it had been reviewed', async () => {
  const reviewedAt = new Date('2026-12-02T15:00:00Z')
  const { auditLog, monthlyReview } = fakeTables({
    monthlyReview: [
      { id: 'm1', userId: 'u1', month: new Date('2026-11-01'), status: 'REVIEWED', reviewedAt },
    ],
  })
  await reopenReview('u1', '2026-11', 'web')
  expect(monthlyReview[0]).toMatchObject({ status: 'OPEN', reviewedAt: null })
  expect(auditLog[0]).toMatchObject({
    tool: 'reopen_review',
    entityId: '2026-11',
    before: { status: 'REVIEWED', reviewedAt: reviewedAt.toISOString() },
    after: { status: 'OPEN' },
  })
  // Already open: nothing to do, nothing to record.
  await reopenReview('u1', '2026-11', 'web')
  expect(auditLog).toHaveLength(1)
})

test('no web write skips the audit log', () => {
  const files = readdirSync('actions', { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `actions/${f}`)
  files.push('app/api/plaid/exchange-token/route.ts')
  const WRITE = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(\{/
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    for (const [, table] of src.matchAll(
      new RegExp(`prisma\\s*\\.(\\w+)\\s*${WRITE.source}`, 'g')
    )) {
      // Device subscriptions are not finance data.
      expect(table, `${file} writes outside a transaction`).toBe('pushSubscription')
    }
    // Each function that writes through a transaction records it there.
    for (const fn of src.split(/\n(?=(?:export )?async function )/)) {
      if (!/\btx\s*\.\w+/.test(fn) || !WRITE.test(fn)) continue
      expect(fn, `${file}: ${fn.slice(0, 80)}`).toContain('recordAudit(tx')
    }
  }
})

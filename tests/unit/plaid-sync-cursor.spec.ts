import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { saveSyncCursor } from '../../lib/plaid/sync-cursor'

/** One PlaidItem row; updateMany matches on id and updatedAt like Postgres would. */
function fakeItem(row: { id: string; syncCursor: string | null; updatedAt: Date }) {
  return {
    row,
    plaidItem: {
      async updateMany(args: {
        where: { id: string; updatedAt: Date }
        data: { syncCursor: string; lastSyncedAt: Date }
      }) {
        if (
          args.where.id !== row.id ||
          args.where.updatedAt.getTime() !== row.updatedAt.getTime()
        ) {
          return { count: 0 }
        }
        Object.assign(row, args.data, { updatedAt: new Date(row.updatedAt.getTime() + 1) })
        return { count: 1 }
      },
    },
  }
}

test('a sync saves its cursor when nothing touched the Item meanwhile', async () => {
  const db = fakeItem({ id: 'i1', syncCursor: 'c1', updatedAt: new Date('2026-01-01T00:00:00Z') })
  const read = { id: 'i1', updatedAt: db.row.updatedAt }
  expect(await saveSyncCursor(db, read, 'c2')).toBe(true)
  expect(db.row.syncCursor).toBe('c2')
})

test('a role change that reset the cursor during the sync survives it', async () => {
  const db = fakeItem({ id: 'i1', syncCursor: 'c1', updatedAt: new Date('2026-01-01T00:00:00Z') })
  const read = { id: 'i1', updatedAt: db.row.updatedAt }
  // updateAccount clears the cursor while the sync is fetching pages.
  Object.assign(db.row, { syncCursor: null, updatedAt: new Date('2026-01-01T00:00:05Z') })
  expect(await saveSyncCursor(db, read, 'c2')).toBe(false)
  expect(db.row.syncCursor).toBeNull()
  // Nothing of this sync was saved, so it does not count as synced.
  expect(db.row).not.toHaveProperty('lastSyncedAt')
})

test('a reset during the first sync, cursor already null, still survives', async () => {
  const db = fakeItem({ id: 'i1', syncCursor: null, updatedAt: new Date('2026-01-01T00:00:00Z') })
  const read = { id: 'i1', updatedAt: db.row.updatedAt }
  Object.assign(db.row, { syncCursor: null, updatedAt: new Date('2026-01-01T00:00:05Z') })
  expect(await saveSyncCursor(db, read, 'c1')).toBe(false)
  expect(db.row.syncCursor).toBeNull()
})

test('updateAccount stamps updatedAt on reset; the save goes through the guard before any row', () => {
  expect(readFileSync('lib/finance/account-mutations.ts', 'utf8')).toContain(
    'data: { syncCursor: null, updatedAt: new Date() }'
  )
  const persist = readFileSync('lib/plaid/persist.ts', 'utf8')
  const save = persist.slice(persist.indexOf('export async function persistSyncResults'))
  const guard = save.indexOf('if (!(await saveSyncCursor(tx, item, newCursor))) return null')
  expect(guard).toBeGreaterThan(-1)
  expect(save.indexOf('tx.transaction')).toBeGreaterThan(guard)
  // An overtaken sync reads the Item again and starts over.
  const sync = readFileSync('lib/plaid/sync.ts', 'utf8')
  const loop = sync.slice(sync.indexOf('async function syncTransactions'))
  expect(loop.indexOf('findUniqueOrThrow')).toBeGreaterThan(loop.indexOf('for (let attempt'))
  expect(loop).toContain('if (result) return result')
})

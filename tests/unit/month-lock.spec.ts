import { test, expect } from '@playwright/test'
import type { Prisma } from '@prisma/client'
import { monthBalanceLockKey, withMonthBalanceLock } from '../../lib/finance/month-lock'

/** A fake client that records the order of lock, work and commit. */
function fakeDb(log: string[]) {
  const tx = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      log.push(`lock:${strings.join('?')}:${values.join(',')}`)
      return Promise.resolve(1)
    },
  } as unknown as Prisma.TransactionClient
  return {
    $transaction: async <T>(fn: (t: Prisma.TransactionClient) => Promise<T>) => {
      log.push('begin')
      try {
        const out = await fn(tx)
        log.push('commit')
        return out
      } catch (e) {
        log.push('rollback')
        throw e
      }
    },
  }
}

test('the lock key is per user and month, so balance saves and the review of one month share it', () => {
  expect(monthBalanceLockKey('u1', '2026-10')).toBe('month-balances:u1:2026-10')
  expect(monthBalanceLockKey('u1', '2026-10')).not.toBe(monthBalanceLockKey('u1', '2026-11'))
  expect(monthBalanceLockKey('u1', '2026-10')).not.toBe(monthBalanceLockKey('u2', '2026-10'))
})

test('the advisory lock is taken inside the transaction before the check and writes run', async () => {
  const log: string[] = []
  const out = await withMonthBalanceLock(fakeDb(log), 'u1', '2026-10', async () => {
    log.push('check')
    log.push('write')
    return 'done'
  })
  expect(out).toBe('done')
  expect(log).toEqual([
    'begin',
    'lock:SELECT pg_advisory_xact_lock(hashtext(?)):month-balances:u1:2026-10',
    'check',
    'write',
    'commit',
  ])
})

test('a refused check rolls the transaction back, releasing the lock with nothing written', async () => {
  const log: string[] = []
  await expect(
    withMonthBalanceLock(fakeDb(log), 'u1', '2026-10', async () => {
      log.push('check')
      throw new Error('This month is reviewed')
    })
  ).rejects.toThrow('reviewed')
  expect(log.at(-1)).toBe('rollback')
  expect(log).not.toContain('write')
})

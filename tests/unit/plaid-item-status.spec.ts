import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  connectionState,
  itemStatusAfterSync,
  itemStatusForError,
  itemStatusForWebhookError,
  markItemIfReauthRequired,
} from '../../lib/plaid/item-status'
import { accountSyncState } from '../../lib/finance/account-status'

// Shaped like the axios error the Plaid client throws.
const plaidError = (code: string) =>
  Object.assign(new Error('Request failed with status code 400'), {
    response: { data: { error_code: code } },
  })

function fakeDb(fail = false) {
  const writes: { where: { id: string }; data: { status: string; errorCode: string } }[] = []
  return {
    writes,
    plaidItem: {
      async update(args: (typeof writes)[number]) {
        if (fail) throw new Error('db down')
        writes.push(args)
        return args
      },
    },
  }
}

test('a broken login needs reconnecting, with Plaid’s own code', () => {
  expect(itemStatusForError(plaidError('ITEM_LOGIN_REQUIRED'))).toEqual({
    status: 'REAUTH_REQUIRED',
    errorCode: 'ITEM_LOGIN_REQUIRED',
  })
  expect(itemStatusForError(plaidError('USER_PERMISSION_REVOKED'))?.status).toBe('REAUTH_REQUIRED')
})

test('an outage or a non-Plaid error leaves the status alone', () => {
  expect(itemStatusForError(plaidError('INSTITUTION_DOWN'))).toBeNull()
  expect(itemStatusForError(plaidError('PRODUCT_NOT_READY'))).toBeNull()
  expect(itemStatusForError(new Error('socket hang up'))).toBeNull()
  expect(itemStatusForError(undefined)).toBeNull()
})

test('marking: login errors write REAUTH_REQUIRED; transient ones write nothing', async () => {
  const db = fakeDb()
  expect(await markItemIfReauthRequired(db, 'item-1', plaidError('ITEM_LOGIN_REQUIRED'))).toBe(true)
  expect(await markItemIfReauthRequired(db, 'item-2', plaidError('INSTITUTION_DOWN'))).toBe(false)
  expect(db.writes).toEqual([
    {
      where: { id: 'item-1' },
      data: { status: 'REAUTH_REQUIRED', errorCode: 'ITEM_LOGIN_REQUIRED' },
    },
  ])
})

test('marking never throws over the error the caller is handling', async () => {
  const db = fakeDb(true)
  await expect(
    markItemIfReauthRequired(db, 'item-1', plaidError('ITEM_LOGIN_REQUIRED'))
  ).resolves.toBe(false)
})

test('ITEM/ERROR webhook: a login code needs reconnecting, a transient one changes nothing', () => {
  expect(itemStatusForWebhookError('ITEM_LOGIN_REQUIRED')).toEqual({
    status: 'REAUTH_REQUIRED',
    errorCode: 'ITEM_LOGIN_REQUIRED',
  })
  // A disabled Item is skipped by every later sync, so an outage must not do it.
  expect(itemStatusForWebhookError('INSTITUTION_DOWN')).toBeNull()
  expect(itemStatusForWebhookError(undefined)).toBeNull()
})

test('an early “reconnect soon” notice asks for a reconnect and keeps the bank syncing', () => {
  for (const code of ['PENDING_DISCONNECT', 'PENDING_EXPIRATION']) {
    expect(connectionState('ACTIVE', code), code).toBe('reconnect')
    expect(connectionState('ACTIVE', code, true), code).toBe('reconnect')
  }
  const route = readFileSync('app/api/plaid/webhook/route.ts', 'utf8')
  const from = route.slice(route.indexOf("case 'PENDING_EXPIRATION'"))
  const handler = from.slice(0, from.indexOf('return'))
  expect(handler).toContain("status: 'ACTIVE' }")
  expect(handler).toContain('data: { errorCode: webhook_code }')
  expect(handler).not.toContain('REAUTH_REQUIRED')
})

test('a sync that worked clears a status that said it could not, never a broken login', () => {
  expect(itemStatusAfterSync('ERROR', 'INSTITUTION_DOWN')).toEqual({
    status: 'ACTIVE',
    errorCode: null,
  })
  expect(itemStatusAfterSync('ERROR', null)).toEqual({ status: 'ACTIVE', errorCode: null })
  // Marked by the old handler: working, but the notice still stands.
  expect(itemStatusAfterSync('REAUTH_REQUIRED', 'PENDING_DISCONNECT')).toEqual({
    status: 'ACTIVE',
    errorCode: 'PENDING_DISCONNECT',
  })
  expect(itemStatusAfterSync('REAUTH_REQUIRED', 'ITEM_LOGIN_REQUIRED')).toBeNull()
  expect(itemStatusAfterSync('ERROR', 'ITEM_LOGIN_REQUIRED')).toBeNull()
  expect(itemStatusAfterSync('ACTIVE', 'PENDING_DISCONNECT')).toBeNull()
  expect(itemStatusAfterSync('PENDING_MAPPING', null)).toBeNull()
  expect(readFileSync('lib/plaid/sync.ts', 'utf8')).toMatch(/itemStatusAfterSync\(/)
})

test('Accounts: a bank that asks to reconnect soon says so while its data is fresh', () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  const sync = accountSyncState(
    {
      balanceLastUpdated: new Date(now - 3_600_000),
      item: { status: 'ACTIVE', errorCode: 'PENDING_DISCONNECT', lastSyncedAt: null },
    },
    now
  )
  expect(sync).toMatchObject({ needsReconnect: true, stale: false, warning: 'Reconnect soon' })
})

test('Settings: a healthy idle item reads as connected; syncing only while a sync runs', () => {
  expect(connectionState('ACTIVE', null)).toBe('connected')
  expect(connectionState('ACTIVE', null, true)).toBe('syncing')
  // A broken connection keeps its warning while a sync runs.
  expect(connectionState('REAUTH_REQUIRED', 'ITEM_LOGIN_REQUIRED', true)).toBe('reconnect')
  expect(connectionState('REAUTH_REQUIRED', 'ITEM_LOGIN_REQUIRED')).toBe('reconnect')
  // Older rows: the webhook stored login codes under ERROR.
  expect(connectionState('ERROR', 'ITEM_LOGIN_REQUIRED')).toBe('reconnect')
  expect(connectionState('ERROR', 'INSTITUTION_DOWN')).toBe('error')
  expect(connectionState('PENDING_MAPPING', null)).toBe('other')
})

test('the one sync applies the rule for both halves: transactions and balances', () => {
  // Every path (cron, Sync, the webhook, a reconnect) runs syncItem, so
  // marking there covers them all.
  const sync = readFileSync('lib/plaid/sync.ts', 'utf8')
  expect(sync).toMatch(/markItemIfReauthRequired\(prisma, plaidItemId, error\)\s*\n\s*throw error/)
  expect(sync.match(/markItemIfReauthRequired\(prisma, plaidItemId, error\)/g)).toHaveLength(2)
  expect(readFileSync('app/api/plaid/webhook/route.ts', 'utf8')).toMatch(
    /itemStatusForWebhookError\(/
  )
})

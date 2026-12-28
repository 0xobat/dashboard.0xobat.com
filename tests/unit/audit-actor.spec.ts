import { test, expect } from '@playwright/test'
import { resolveFinanceActor } from '../../lib/finance/actor'
import { auditJson, recordAudit, type AuditWriter } from '../../lib/finance/audit'

const req = (actor?: string) =>
  new Request('http://local.test/api/finance/rules', {
    headers: actor === undefined ? {} : { 'x-finance-actor': actor },
  })

test('the actor header is honoured with the RW key for a known actor', () => {
  expect(resolveFinanceActor(req('claude'), 'rw')).toBe('claude')
  expect(resolveFinanceActor(req(' Reader '), 'rw')).toBe('reader')
  expect(resolveFinanceActor(req('snapshot'), 'rw')).toBe('snapshot')
})

test('the actor header is ignored with the RO key or no key', () => {
  expect(resolveFinanceActor(req('claude'), 'ro')).toBe('system')
  expect(resolveFinanceActor(req('claude'), null)).toBe('system')
})

test('a missing, unknown or web actor is system', () => {
  expect(resolveFinanceActor(req(), 'rw')).toBe('system')
  expect(resolveFinanceActor(req('root'), 'rw')).toBe('system')
  expect(resolveFinanceActor(req(''), 'rw')).toBe('system')
  // The screens never call the API, so a caller claiming to be the web is not believed.
  expect(resolveFinanceActor(req('web'), 'rw')).toBe('system')
})

test('recordAudit writes one row and returns its id', async () => {
  const rows: unknown[] = []
  const fake = {
    auditLog: {
      create: async ({ data }: { data: unknown }) => {
        rows.push(data)
        return { id: 'audit-1' }
      },
    },
  } as unknown as AuditWriter
  const id = await recordAudit(fake, {
    userId: 'u1',
    actor: 'claude',
    tool: 'update_transaction',
    entityType: 'transaction',
    entityId: 't1',
    before: { categoryId: null, when: new Date('2026-10-01T00:00:00Z') },
    after: { categoryId: 'c1' },
  })
  expect(id).toBe('audit-1')
  expect(rows).toEqual([
    {
      userId: 'u1',
      actor: 'claude',
      tool: 'update_transaction',
      entityType: 'transaction',
      entityId: 't1',
      before: { categoryId: null, when: '2026-10-01T00:00:00.000Z' },
      after: { categoryId: 'c1' },
    },
  ])
})

test('auditJson stores no value as SQL null and drops undefined fields', () => {
  expect(auditJson(null)).toBeUndefined()
  expect(auditJson(undefined)).toBeUndefined()
  expect(auditJson({ a: 1, b: undefined })).toEqual({ a: 1 })
})

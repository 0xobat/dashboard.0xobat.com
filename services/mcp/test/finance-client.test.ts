import { describe, expect, test } from 'bun:test'

import { ToolError } from '../src/errors'
import { apiPath, createFinanceClient, errorForResponse } from '../src/finance-client'
import { createFakeFinanceApi, RO_KEY, RW_KEY } from './fake-finance-api'

const BASE = 'http://localhost:3000'

function clients() {
  const api = createFakeFinanceApi()
  const claude = createFinanceClient({
    baseUrl: BASE,
    roKey: RO_KEY,
    rwKey: RW_KEY,
    actor: 'claude',
    fetch: api.fetch,
  })
  const reader = createFinanceClient({
    baseUrl: BASE,
    roKey: RO_KEY,
    actor: 'reader',
    fetch: api.fetch,
  })
  return { api, claude, reader }
}

describe('finance client', () => {
  test('reads with the RO key, no actor, and the query without undefined values', async () => {
    const { api, claude } = clients()
    await claude.read(apiPath('transactions'), {
      from: '2026-10-01',
      needsReview: true,
      limit: 50,
      q: undefined,
    })
    expect(api.seen[0]).toMatchObject({
      method: 'GET',
      path: '/api/finance/transactions',
      query: { from: '2026-10-01', needsReview: 'true', limit: '50' },
      authorization: `Bearer ${RO_KEY}`,
      actor: null,
    })
  })

  test('writes with the RW key and the caller as actor', async () => {
    const { api, claude } = clients()
    const result = await claude.write('PATCH', apiPath('transactions', 'tx-1'), { notes: 'x' })
    expect(result).toEqual({
      ok: true,
      result: { path: '/api/finance/transactions/tx-1' },
      auditId: 'audit-1',
    })
    expect(api.seen[0]).toMatchObject({
      method: 'PATCH',
      authorization: `Bearer ${RW_KEY}`,
      actor: 'claude',
      body: { notes: 'x' },
    })
  })

  test('a client without the RW key cannot write and sends nothing', async () => {
    const { api, reader } = clients()
    await expect(reader.write('POST', apiPath('sync'))).rejects.toBeInstanceOf(ToolError)
    expect(api.seen).toHaveLength(0)
  })

  test('the API refuses the RO key on a write route with 403 (gateway bypassed)', async () => {
    const api = createFakeFinanceApi()
    const sneaky = createFinanceClient({
      baseUrl: BASE,
      roKey: RO_KEY,
      rwKey: RO_KEY,
      actor: 'reader',
      fetch: api.fetch,
    })
    await expect(sneaky.write('POST', apiPath('sync'))).rejects.toThrow('read-only')
  })

  test('path segments are encoded and only finance paths are allowed', async () => {
    expect(apiPath('reviews', '2026-10', 'notes')).toBe('/api/finance/reviews/2026-10/notes')
    expect(apiPath('rules', 'a/b')).toBe('/api/finance/rules/a%2Fb')
    const { claude } = clients()
    await expect(claude.read('/api/cron/sync')).rejects.toThrow('non-finance path')
    await expect(claude.read('/api/finance/../cron/sync')).rejects.toThrow('non-finance path')
  })

  test('a network failure becomes a safe ToolError', async () => {
    const client = createFinanceClient({
      baseUrl: BASE,
      roKey: RO_KEY,
      actor: 'reader',
      fetch: (async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:3000')
      }) as unknown as typeof fetch,
    })
    const err = await client.read(apiPath('overview')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ToolError)
    expect((err as Error).message).not.toContain('ECONNREFUSED')
  })

  test('a write that gets no answer says the change may have been made, not "try again"', async () => {
    const client = createFinanceClient({
      baseUrl: BASE,
      roKey: RO_KEY,
      rwKey: RW_KEY,
      actor: 'claude',
      fetch: (async () => {
        throw new DOMException('The operation timed out.', 'TimeoutError')
      }) as unknown as typeof fetch,
    })
    const err = await client
      .write('POST', apiPath('goals'), { title: 'x' })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ToolError)
    expect((err as Error).message).toContain('may or may not have been made')
    expect((err as Error).message).toContain('Check with a read tool')
  })
})

describe('errorForResponse', () => {
  test('4xx become ToolErrors carrying the API message and code', () => {
    const err = errorForResponse(400, {
      error: 'month: month must be YYYY-MM',
      code: 'INVALID_REQUEST',
    })
    expect(err).toBeInstanceOf(ToolError)
    expect(err.message).toBe('month: month must be YYYY-MM (code INVALID_REQUEST)')
    expect(errorForResponse(404, {}).message).toContain('Not found')
    expect(errorForResponse(409, { error: 'Needs a dry run' })).toBeInstanceOf(ToolError)
    expect(errorForResponse(422, null)).toBeInstanceOf(ToolError)
    expect(errorForResponse(429, {}).message).toContain('try again')
  })

  test('401 says the gateway is misconfigured, not the input', () => {
    const err = errorForResponse(401, { error: 'Unauthorized' })
    expect(err).toBeInstanceOf(ToolError)
    expect(err.message).toContain('reconfiguring')
  })

  test('long messages are cut and odd codes dropped', () => {
    const err = errorForResponse(400, { error: 'x'.repeat(2000), code: 'not a code; drop it' })
    expect(err.message.length).toBeLessThan(520)
    expect(err.message).not.toContain('drop it')
  })

  test('5xx stay internal: a plain Error the model never sees', () => {
    const err = errorForResponse(500, { error: 'PrismaClientKnownRequestError: column x' })
    expect(err).not.toBeInstanceOf(ToolError)
  })

  test('a write can take its own timeout, longer or shorter than the default', async () => {
    const seenTimeouts: boolean[] = []
    const hanging = (async (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        seenTimeouts.push(init?.signal !== undefined)
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })) as unknown as typeof fetch
    const client = createFinanceClient({
      baseUrl: BASE,
      roKey: RO_KEY,
      rwKey: RW_KEY,
      actor: 'claude',
      fetch: hanging,
      timeoutMs: 60_000,
    })
    const started = Date.now()
    const err = await client
      .write('POST', apiPath('sync'), undefined, { timeoutMs: 20 })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ToolError)
    expect((err as Error).message).toContain('may or may not have been made')
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(seenTimeouts).toEqual([true])
  })
})

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

import type { Caller } from '../src/auth'
import { createLogger } from '../src/logger'
import { type RunningGateway, startGatewayServer, toolsFor } from '../src/server'
import { BANK_TEXT_NOTICE } from '../src/untrusted'
import { createFakeFinanceApi, RO_KEY, RW_KEY } from './fake-finance-api'

/** Made-up figures only (the fake API's weekly-allowance answer). */
const TOKENS: Record<Caller, string> = {
  claude: 'claude-token-for-weekly-tests-aaaaaaaaaaaaaa',
  reader: 'reader-token-for-weekly-tests-bbbbbbbbbbbbbb',
  snapshot: 'snapshot-token-for-weekly-tests-cccccccccccc',
}

const api = createFakeFinanceApi()
let gateway: RunningGateway

async function connect(caller: Caller): Promise<Client> {
  const client = new Client({ name: `test-${caller}`, version: '0.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${gateway.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${TOKENS[caller]}` } },
    })
  )
  return client
}

const texts = (r: unknown) =>
  ((r as CallToolResult).content as { type: 'text'; text: string }[]).map((c) => c.text)

beforeAll(async () => {
  gateway = await startGatewayServer({
    logger: createLogger('finance-mcp', { sink: () => {} }),
    callers: (Object.keys(TOKENS) as Caller[]).map((caller) => ({ caller, token: TOKENS[caller] })),
    financeApiUrl: 'http://localhost:3000',
    apiKeyRo: RO_KEY,
    apiKeyRw: RW_KEY,
    port: 0,
    host: '127.0.0.1',
    fetch: api.fetch,
  })
})

afterAll(async () => {
  await gateway.close()
})

describe('get_weekly_allowance', () => {
  test('claude and reader have it; the snapshot caller does not', () => {
    expect(toolsFor('claude').map((t) => t.name)).toContain('get_weekly_allowance')
    expect(toolsFor('reader').map((t) => t.name)).toContain('get_weekly_allowance')
    expect(toolsFor('snapshot').map((t) => t.name)).not.toContain('get_weekly_allowance')
  })

  test('reader reads it with the RO key; figures only, no bank-text notice', async () => {
    const reader = await connect('reader')
    const result = await reader.callTool({ name: 'get_weekly_allowance', arguments: {} })
    expect(result.isError).toBeFalsy()
    const all = texts(result)
    expect(all).toHaveLength(1)
    expect(all[0]).not.toContain(BANK_TEXT_NOTICE)
    expect(JSON.parse(all[0]!)).toMatchObject({
      status: 'ok',
      remainingThisMonth: 520,
      spentThisWeek: 80,
      left: 200,
      perDay: 40,
      resetsOn: '2026-11-23',
    })
    expect(api.seen.at(-1)).toMatchObject({
      method: 'GET',
      path: '/api/finance/weekly-allowance',
      authorization: `Bearer ${RO_KEY}`,
    })
    const tool = (await reader.listTools()).tools.find((t) => t.name === 'get_weekly_allowance')
    expect(tool?.annotations?.readOnlyHint).toBe(true)
    await reader.close()
  })
})

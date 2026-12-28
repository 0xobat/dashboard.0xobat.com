import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

import type { Caller } from '../src/auth'
import { CALLER_POLICY } from '../src/config'
import { createLogger } from '../src/logger'
import { type RunningGateway, startGatewayServer, toolsFor } from '../src/server'
import { CALLER_TOOLS, SNAPSHOT_TOOLS } from '../src/tools/callers'
import { READ_TOOLS } from '../src/tools/read'
import { WRITE_TOOLS } from '../src/tools/write'
import { BANK_TEXT_NOTE, BANK_TEXT_NOTICE } from '../src/untrusted'
import { createFakeFinanceApi, INJECTION, RO_KEY, RW_KEY } from './fake-finance-api'

/** Made-up figures only. */
const TOKENS: Record<Caller, string> = {
  claude: 'claude-token-for-business-tests-aaaaaaaaaaaa',
  reader: 'reader-token-for-business-tests-bbbbbbbbbbbb',
  snapshot: 'snapshot-token-for-business-tests-cccccccccc',
}

const SNAPSHOT_ARGS = {
  takenAt: '2026-11-20T11:00:00Z',
  cash: 12000,
  spendMtd: 800,
  revenueMtd: 1500,
  revenueYtd: 20000,
  unpaidInvoices: 2500,
  unpaidInvoiceCount: 2,
  topSpend: [{ label: INJECTION, amount: 300 }],
  months: [
    { month: '2026-10', moneyIn: 1000, moneyOut: 3000 },
    { month: '2026-09', moneyIn: 2000, moneyOut: 3000 },
    { month: '2026-08', moneyIn: 1000, moneyOut: 4000 },
  ],
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const api = createFakeFinanceApi()
api.setOverride((req) => {
  if (req.method === 'GET' && req.path === '/api/finance/business-snapshot') {
    return json(200, {
      snapshot: {
        id: 's1',
        takenAt: '2026-11-20T11:00:00.000Z',
        source: 'venn',
        currency: 'CAD',
        cash: 12000,
        spendMtd: 800,
        revenueMtd: 1500,
        revenueYtd: 20000,
        unpaidInvoices: 2500,
        unpaidInvoiceCount: 2,
        topSpend: [{ merchantName: INJECTION, amount: 300 }],
        months: SNAPSHOT_ARGS.months,
      },
      ageHours: 4,
      stale: false,
      figures: { month: '2026-11', year: '2026', isCurrentMonth: true },
      runway: { burning: true, months: 6, cash: 12000, avgNetBurn: 2000, window: [] },
    })
  }
  return undefined
})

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

describe('caller tool map', () => {
  test('the snapshot caller sees only record_business_snapshot', async () => {
    expect(toolsFor('snapshot').map((t) => t.name)).toEqual(['record_business_snapshot'])
    const snapshot = await connect('snapshot')
    expect((await snapshot.listTools()).tools.map((t) => t.name)).toEqual([...SNAPSHOT_TOOLS])
    await snapshot.close()
  })

  test('claude has both business tools; reader reads the snapshot but cannot record one', () => {
    const claude = toolsFor('claude').map((t) => t.name)
    expect(claude).toContain('get_business_snapshot')
    expect(claude).toContain('record_business_snapshot')
    const reader = toolsFor('reader').map((t) => t.name)
    expect(reader).toContain('get_business_snapshot')
    expect(reader).not.toContain('record_business_snapshot')
  })

  test('every listed tool exists, and only callers with write access get write tools', () => {
    const all = new Map([...READ_TOOLS, ...WRITE_TOOLS].map((t) => [t.name, t]))
    for (const caller of Object.keys(CALLER_TOOLS) as Caller[]) {
      for (const name of CALLER_TOOLS[caller]) {
        const tool = all.get(name)
        expect(tool, `${caller}: ${name}`).toBeDefined()
        if (tool!.access === 'write') expect(CALLER_POLICY[caller].write).toBe(true)
        if (tool!.access === 'read') expect(CALLER_POLICY[caller].read).toBe(true)
      }
    }
  })
})

describe('record_business_snapshot', () => {
  test('the snapshot caller writes with the RW key and actor snapshot', async () => {
    const snapshot = await connect('snapshot')
    const result = await snapshot.callTool({
      name: 'record_business_snapshot',
      arguments: SNAPSHOT_ARGS,
    })
    expect(result.isError).toBeFalsy()
    const seen = api.seen.at(-1)!
    expect(seen).toMatchObject({
      method: 'POST',
      path: '/api/finance/business-snapshots',
      authorization: `Bearer ${RW_KEY}`,
      actor: 'snapshot',
      body: SNAPSHOT_ARGS,
    })
    await snapshot.close()
  })

  test('the snapshot caller cannot read anything', async () => {
    const before = api.seen.length
    const snapshot = await connect('snapshot')
    for (const name of ['get_business_snapshot', 'list_transactions', 'get_overview']) {
      const result = await snapshot.callTool({ name, arguments: {} }).catch((err: unknown) => ({
        isError: true,
        content: [{ type: 'text', text: String(err) }],
      }))
      expect(result.isError).toBe(true)
    }
    expect(api.seen.length).toBe(before)
    await snapshot.close()
  })

  test('reader cannot record a snapshot and nothing reaches the API', async () => {
    const before = api.seen.length
    const reader = await connect('reader')
    const result = await reader
      .callTool({ name: 'record_business_snapshot', arguments: SNAPSHOT_ARGS })
      .catch((err: unknown) => ({ isError: true, content: [{ type: 'text', text: String(err) }] }))
    expect(result.isError).toBe(true)
    expect(api.seen.length).toBe(before)
    await reader.close()
  })

  test('revenue and monthly money in are described as customer money only', async () => {
    const snapshot = await connect('snapshot')
    const tool = (await snapshot.listTools()).tools.find(
      (t) => t.name === 'record_business_snapshot'
    )!
    await snapshot.close()
    const props = tool.inputSchema.properties as Record<string, { description?: string }>
    const monthsText = JSON.stringify(props.months)
    for (const text of [props.revenueMtd?.description, props.revenueYtd?.description, monthsText]) {
      expect(text).toContain('Inbound Transfer')
      expect(text).toMatch(/owner deposits/i)
      expect(text).toMatch(/own-account moves/i)
      expect(text).toMatch(/rewards/i)
    }
    expect(tool.description).toContain('customer money')
    expect(tool.description).toContain('raw.ownerDeposits')
  })

  test('out-of-bounds input is refused before any API call', async () => {
    const before = api.seen.length
    const claude = await connect('claude')
    const bad = [
      { ...SNAPSHOT_ARGS, spendMtd: -5 },
      { ...SNAPSHOT_ARGS, months: SNAPSHOT_ARGS.months.slice(0, 2) },
      { ...SNAPSHOT_ARGS, topSpend: Array.from({ length: 11 }, () => ({ label: 'x', amount: 1 })) },
      { ...SNAPSHOT_ARGS, takenAt: 'yesterday' },
    ]
    for (const args of bad) {
      const result = await claude
        .callTool({ name: 'record_business_snapshot', arguments: args })
        .catch((err: unknown) => ({
          isError: true,
          content: [{ type: 'text', text: String(err) }],
        }))
      expect(result.isError).toBe(true)
    }
    expect(api.seen.length).toBe(before)
    await claude.close()
  })
})

describe('get_business_snapshot', () => {
  test('reads with the RO key and labels top spend names as external text', async () => {
    const reader = await connect('reader')
    const result = await reader.callTool({ name: 'get_business_snapshot', arguments: {} })
    const [notice, body] = texts(result)
    expect(notice).toBe(BANK_TEXT_NOTICE)
    const parsed = JSON.parse(body!)
    expect(parsed.notice).toBe(BANK_TEXT_NOTICE)
    expect(parsed.snapshot.topSpend[0]).toEqual({
      merchantName: { bank_text: INJECTION, note: BANK_TEXT_NOTE },
      amount: 300,
    })
    expect(parsed.runway).toMatchObject({ burning: true, months: 6 })
    expect(api.seen.at(-1)).toMatchObject({
      method: 'GET',
      path: '/api/finance/business-snapshot',
      authorization: `Bearer ${RO_KEY}`,
    })
    const tool = (await reader.listTools()).tools.find((t) => t.name === 'get_business_snapshot')
    expect(tool?.annotations?.readOnlyHint).toBe(true)
    await reader.close()
  })
})

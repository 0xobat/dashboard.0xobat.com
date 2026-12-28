import { describe, expect, test } from 'bun:test'

import { isLocalUrl, loadConfig } from '../src/config'

const claude = 'c'.repeat(40)
const reader = 'v'.repeat(40)
const base = {
  MCP_TOKEN_CLAUDE: claude,
  MCP_TOKEN_READER: reader,
  FINANCE_API_KEY_RO: 'r'.repeat(40),
  FINANCE_API_KEY_RW: 'w'.repeat(40),
}

describe('loadConfig', () => {
  test('defaults the API URL and port and lists configured callers', () => {
    const config = loadConfig(base)
    expect(config.financeApiUrl).toBe('http://localhost:3000')
    expect(config.port).toBe(8787)
    expect(config.host).toBe('127.0.0.1')
    expect(loadConfig({ ...base, HOST: '::' }).host).toBe('::')
    expect(config.callers.map((c) => c.caller)).toEqual(['claude', 'reader'])
  })

  test('refuses a token shorter than 32 characters, naming the variable but not the value', () => {
    expect(() => loadConfig({ ...base, MCP_TOKEN_READER: 'short-token' })).toThrow(
      'MCP_TOKEN_READER must be at least 32 characters'
    )
    try {
      loadConfig({ ...base, MCP_TOKEN_READER: 'short-token' })
    } catch (err) {
      expect((err as Error).message).not.toContain('short-token')
    }
  })

  test('needs at least one caller and the RO key', () => {
    expect(() => loadConfig({ FINANCE_API_KEY_RO: 'r'.repeat(40) })).toThrow('at least one')
    expect(() => loadConfig({ ...base, FINANCE_API_KEY_RO: '' })).toThrow('FINANCE_API_KEY_RO')
  })

  test('needs the RW key only when Claude (a writer) is configured', () => {
    expect(() => loadConfig({ ...base, FINANCE_API_KEY_RW: undefined })).toThrow(
      'FINANCE_API_KEY_RW'
    )
    const readOnly = loadConfig({
      MCP_TOKEN_READER: reader,
      FINANCE_API_KEY_RO: 'r'.repeat(40),
      FINANCE_API_KEY_RW: 'w'.repeat(40),
    })
    expect(readOnly.apiKeyRw).toBeUndefined()
  })

  test('refuses reused secrets, so one leaked token cannot grant another caller', () => {
    expect(() => loadConfig({ ...base, MCP_TOKEN_READER: claude })).toThrow('different value')
    expect(() => loadConfig({ ...base, MCP_TOKEN_CLAUDE: base.FINANCE_API_KEY_RW })).toThrow(
      'different value'
    )
    expect(() => loadConfig({ ...base, FINANCE_API_KEY_RW: base.FINANCE_API_KEY_RO })).toThrow(
      'must differ'
    )
  })

  test('allows plain http only for a local finance API', () => {
    expect(loadConfig({ ...base, FINANCE_API_URL: 'http://127.0.0.1:3000/' }).financeApiUrl).toBe(
      'http://127.0.0.1:3000'
    )
    expect(loadConfig({ ...base, FINANCE_API_URL: 'https://example.test' }).financeApiUrl).toBe(
      'https://example.test'
    )
    expect(() => loadConfig({ ...base, FINANCE_API_URL: 'http://example.test' })).toThrow('https')
  })
})

describe('isLocalUrl', () => {
  test('only loopback hosts count as local', () => {
    expect(isLocalUrl('http://localhost:3000')).toBe(true)
    expect(isLocalUrl('http://127.0.0.1:3000')).toBe(true)
    expect(isLocalUrl('http://[::1]:3000')).toBe(true)
    expect(isLocalUrl('https://dashboard.example.test')).toBe(false)
    expect(isLocalUrl('http://localhost.example.test')).toBe(false)
    expect(isLocalUrl('not a url')).toBe(false)
  })
})

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JSONWebKeySet,
  type JWTPayload,
  type JWTVerifyGetKey,
  SignJWT,
} from 'jose'

import { loadConfig } from '../src/config'
import { createLogger } from '../src/logger'
import {
  bearerChallenge,
  createOAuthVerifier,
  type OAuthConfig,
  protectedResourceMetadata,
  resourceMetadataPaths,
  resourceMetadataUrl,
} from '../src/oauth'
import { type RunningGateway, startGatewayServer } from '../src/server'
import { READ_TOOLS } from '../src/tools/read'
import { WRITE_TOOLS } from '../src/tools/write'
import { createFakeFinanceApi, RO_KEY, RW_KEY } from './fake-finance-api'

// Every key here is generated in-process; nothing touches the network.
const ISSUER = 'https://project-ref.supabase.test/auth/v1'
const RESOURCE = 'https://finance-mcp.example.test/mcp'
const OWNER = '00000000-0000-4000-8000-000000000001'
const STRANGER = '00000000-0000-4000-8000-000000000002'
const CLIENT_ID = 'claude-connector-client'

const CONFIG: OAuthConfig = {
  resource: RESOURCE,
  issuer: ISSUER,
  jwksUrl: `${ISSUER}/.well-known/jwks.json`,
  audiences: ['authenticated'],
  clientIds: [CLIENT_ID],
  ownerSubject: OWNER,
  caller: 'claude',
  scopes: [],
}

type Signer = Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
let es256: Signer
let rs256: Signer
let otherKey: Signer
let keys: JWTVerifyGetKey

beforeAll(async () => {
  const es = await generateKeyPair('ES256', { extractable: true })
  const rs = await generateKeyPair('RS256', { extractable: true })
  const other = await generateKeyPair('ES256', { extractable: true })
  es256 = es.privateKey
  rs256 = rs.privateKey
  otherKey = other.privateKey
  const jwks: JSONWebKeySet = {
    keys: [
      { ...(await exportJWK(es.publicKey)), kid: 'es-1', alg: 'ES256', use: 'sig' },
      { ...(await exportJWK(rs.publicKey)), kid: 'rs-1', alg: 'RS256', use: 'sig' },
    ],
  }
  keys = createLocalJWKSet(jwks)
})

interface MintOptions {
  key?: Signer
  alg?: 'ES256' | 'RS256'
  kid?: string
  expiresIn?: string | number
}

/** A Supabase-shaped OAuth access token. */
async function mint(claims: JWTPayload = {}, opts: MintOptions = {}): Promise<string> {
  const alg = opts.alg ?? 'ES256'
  return new SignJWT({
    role: 'authenticated',
    client_id: CLIENT_ID,
    ...claims,
  })
    .setProtectedHeader({ alg, kid: opts.kid ?? (alg === 'ES256' ? 'es-1' : 'rs-1'), typ: 'JWT' })
    .setIssuer((claims.iss as string | undefined) ?? ISSUER)
    .setAudience((claims.aud as string | undefined) ?? 'authenticated')
    .setSubject((claims.sub as string | undefined) ?? OWNER)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign(opts.key ?? (alg === 'ES256' ? es256 : rs256))
}

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

describe('createOAuthVerifier', () => {
  test('maps the owner to claude, with ES256 or RS256', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    expect(await verifier.verify(await mint())).toEqual({ ok: true, caller: 'claude' })
    expect(await verifier.verify(await mint({}, { alg: 'RS256' }))).toEqual({
      ok: true,
      caller: 'claude',
    })
  })

  test('refuses any other signed-in user with 403', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    expect(await verifier.verify(await mint({ sub: STRANGER }))).toEqual({
      ok: false,
      status: 403,
      reason: 'subject_refused',
    })
  })

  test('refuses expired, wrong-issuer and wrong-audience tokens with 401', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    const past = Math.floor(Date.now() / 1000) - 120
    expect(await verifier.verify(await mint({}, { expiresIn: past }))).toMatchObject({
      status: 401,
      reason: 'expired_token',
    })
    expect(
      await verifier.verify(await mint({ iss: 'https://other.supabase.test/auth/v1' }))
    ).toMatchObject({ status: 401, reason: 'wrong_issuer' })
    expect(await verifier.verify(await mint({ aud: 'https://elsewhere.test/mcp' }))).toMatchObject({
      status: 401,
      reason: 'wrong_audience',
    })
  })

  test('allows a little clock drift but not more', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    const justNow = Math.floor(Date.now() / 1000) - 10
    expect((await verifier.verify(await mint({}, { expiresIn: justNow }))).ok).toBe(true)
  })

  test('refuses a web-session token (no client_id) and another OAuth client', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    expect(await verifier.verify(await mint({ client_id: undefined }))).toMatchObject({
      status: 401,
      reason: 'wrong_client',
    })
    expect(await verifier.verify(await mint({ client_id: 'some-other-app' }))).toMatchObject({
      status: 401,
      reason: 'wrong_client',
    })
  })

  test('checks the audience against the resource when no client list is set', async () => {
    const bound = createOAuthVerifier({ ...CONFIG, audiences: [RESOURCE], clientIds: [] }, { keys })
    expect(await bound.verify(await mint({ aud: RESOURCE, client_id: 'anything' }))).toEqual({
      ok: true,
      caller: 'claude',
    })
    expect(await bound.verify(await mint())).toMatchObject({ reason: 'wrong_audience' })
  })

  test('refuses a bad signature, an unknown key, HS256 and alg none', async () => {
    const verifier = createOAuthVerifier(CONFIG, { keys })
    expect(await verifier.verify(await mint({}, { key: otherKey }))).toMatchObject({
      status: 401,
      reason: 'invalid_token',
    })
    expect(await verifier.verify(await mint({}, { key: otherKey, kid: 'nope' }))).toMatchObject({
      status: 401,
      reason: 'invalid_token',
    })

    const hs = await new SignJWT({ client_id: CLIENT_ID })
      .setProtectedHeader({ alg: 'HS256', kid: 'es-1' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setSubject(OWNER)
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('x'.repeat(32)))
    expect(await verifier.verify(hs)).toMatchObject({ status: 401, reason: 'invalid_token' })

    const exp = Math.floor(Date.now() / 1000) + 3600
    const none = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ iss: ISSUER, aud: 'authenticated', sub: OWNER, exp, client_id: CLIENT_ID })}.sig`
    expect(await verifier.verify(none)).toMatchObject({ status: 401, reason: 'invalid_token' })

    expect(await verifier.verify('not-a-jwt')).toMatchObject({ status: 401 })
  })

  test('answers 503 when the key set cannot be fetched', async () => {
    const failing: JWTVerifyGetKey = () => {
      throw new TypeError('fetch failed')
    }
    const verifier = createOAuthVerifier(CONFIG, { keys: failing })
    expect(await verifier.verify(await mint())).toEqual({
      ok: false,
      status: 503,
      reason: 'keys_unavailable',
    })
  })

  test('answers 503, not 401, when the key set endpoint answers with an error page', async () => {
    const realFetch = globalThis.fetch
    const answers = [
      () => new Response('upstream down', { status: 502 }),
      () => new Response('<html>not json</html>', { status: 200 }),
      () => Response.json({ keys: 'nope' }),
    ]
    try {
      for (const answer of answers) {
        globalThis.fetch = (async () => answer()) as unknown as typeof fetch
        // Default remote key set (opts.keys omitted), so the real fetch path runs.
        const verifier = createOAuthVerifier(CONFIG)
        expect(await verifier.verify(await mint())).toEqual({
          ok: false,
          status: 503,
          reason: 'keys_unavailable',
        })
      }
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('protected resource metadata', () => {
  test('names the resource and the issuer, at the path-specific and root URLs', () => {
    expect(resourceMetadataUrl(RESOURCE)).toBe(
      'https://finance-mcp.example.test/.well-known/oauth-protected-resource/mcp'
    )
    expect(resourceMetadataPaths(RESOURCE)).toEqual([
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ])
    expect(resourceMetadataPaths('https://finance-mcp.example.test')).toEqual([
      '/.well-known/oauth-protected-resource',
    ])
    expect(protectedResourceMetadata(CONFIG)).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
    })
    expect(protectedResourceMetadata(CONFIG)).not.toHaveProperty('scopes_supported')
    expect(protectedResourceMetadata({ ...CONFIG, scopes: ['email'] })).toMatchObject({
      scopes_supported: ['email'],
    })
  })

  test('the 401 challenge points at the metadata', () => {
    expect(bearerChallenge(CONFIG)).toBe(
      'Bearer resource_metadata="https://finance-mcp.example.test/.well-known/oauth-protected-resource/mcp"'
    )
    expect(bearerChallenge({ ...CONFIG, scopes: ['email'] }, 'invalid_token')).toBe(
      'Bearer resource_metadata="https://finance-mcp.example.test/.well-known/oauth-protected-resource/mcp", scope="email", error="invalid_token"'
    )
  })
})

describe('loadConfig OAuth', () => {
  const base = {
    FINANCE_API_KEY_RO: 'r'.repeat(40),
    FINANCE_API_KEY_RW: 'w'.repeat(40),
    MCP_OAUTH_ISSUER: ISSUER,
    MCP_PUBLIC_URL: RESOURCE,
    MCP_OAUTH_OWNER_SUB: OWNER,
    MCP_OAUTH_AUDIENCE: 'authenticated',
    MCP_OAUTH_CLIENT_IDS: CLIENT_ID,
  }

  test('is off unless MCP_OAUTH_ISSUER is set', () => {
    expect(
      loadConfig({ MCP_TOKEN_READER: 'v'.repeat(40), FINANCE_API_KEY_RO: 'r'.repeat(40) }).oauth
    ).toBeUndefined()
    expect(() =>
      loadConfig({
        MCP_TOKEN_READER: 'v'.repeat(40),
        FINANCE_API_KEY_RO: 'r'.repeat(40),
        MCP_OAUTH_OWNER_SUB: OWNER,
      })
    ).toThrow('MCP_OAUTH_OWNER_SUB is set but MCP_OAUTH_ISSUER is not')
  })

  test('runs with no static tokens, defaulting the JWKS URL from the issuer', () => {
    const config = loadConfig(base)
    expect(config.callers).toEqual([])
    expect(config.oauth).toEqual({
      resource: RESOURCE,
      issuer: ISSUER,
      jwksUrl: `${ISSUER}/.well-known/jwks.json`,
      audiences: ['authenticated'],
      clientIds: [CLIENT_ID],
      ownerSubject: OWNER,
      caller: 'claude',
      scopes: [],
    })
    // The owner maps to claude, a writer, so the RW key is still required.
    expect(() => loadConfig({ ...base, FINANCE_API_KEY_RW: undefined })).toThrow(
      'FINANCE_API_KEY_RW'
    )
  })

  test('keeps static tokens working beside OAuth', () => {
    const config = loadConfig({ ...base, MCP_TOKEN_READER: 'v'.repeat(40) })
    expect(config.callers.map((c) => c.caller)).toEqual(['reader'])
    expect(config.oauth?.caller).toBe('claude')
  })

  test('needs the public URL and owner, over https', () => {
    expect(() => loadConfig({ ...base, MCP_PUBLIC_URL: undefined })).toThrow('MCP_PUBLIC_URL')
    expect(() => loadConfig({ ...base, MCP_OAUTH_OWNER_SUB: '' })).toThrow('MCP_OAUTH_OWNER_SUB')
    expect(() =>
      loadConfig({ ...base, MCP_PUBLIC_URL: 'http://finance.example.test/mcp' })
    ).toThrow('https')
    expect(() => loadConfig({ ...base, MCP_OAUTH_ISSUER: 'http://auth.example.test' })).toThrow(
      'https'
    )
  })

  test('requires a client list when the audience is not the resource', () => {
    expect(() => loadConfig({ ...base, MCP_OAUTH_CLIENT_IDS: undefined })).toThrow(
      'MCP_OAUTH_CLIENT_IDS is required'
    )
    const bound = loadConfig({
      ...base,
      MCP_OAUTH_AUDIENCE: undefined,
      MCP_OAUTH_CLIENT_IDS: undefined,
    })
    expect(bound.oauth?.audiences).toEqual([RESOURCE])
  })
})

describe('gateway in OAuth mode', () => {
  const READER = 'reader-token-for-tests-bbbbbbbbbbbbbbbbbbbb'
  const api = createFakeFinanceApi()
  let gateway: RunningGateway

  beforeAll(async () => {
    gateway = await startGatewayServer({
      logger: createLogger('finance-mcp', { sink: () => {} }),
      callers: [{ caller: 'reader', token: READER }],
      oauth: createOAuthVerifier(CONFIG, { keys }),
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

  const listTools = (authorization?: string) =>
    fetch(`${gateway.url}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })

  test('serves the metadata at both well-known paths', async () => {
    for (const path of resourceMetadataPaths(RESOURCE)) {
      const res = await fetch(`${gateway.url}${path}`)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(protectedResourceMetadata(CONFIG))
    }
  })

  test('answers an unauthenticated /mcp with 401 and the resource_metadata pointer', async () => {
    const res = await listTools()
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(bearerChallenge(CONFIG))
    await res.body?.cancel()

    const bad = await listTools(`Bearer ${await mint({}, { key: otherKey })}`)
    expect(bad.status).toBe(401)
    expect(bad.headers.get('www-authenticate')).toContain('error="invalid_token"')
    await bad.body?.cancel()
  })

  test('the owner gets the claude tools through the MCP client', async () => {
    const client = new Client({ name: 'test-oauth', version: '0.0.0' })
    const token = await mint()
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${gateway.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      })
    )
    const names = (await client.listTools()).tools.map((t) => t.name).sort()
    expect(names).toEqual([...READ_TOOLS, ...WRITE_TOOLS].map((t) => t.name).sort())
    await client.close()
  })

  test('the access token is never forwarded to the finance API', async () => {
    const token = await mint()
    const client = new Client({ name: 'test-oauth', version: '0.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${gateway.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      })
    )
    await client.callTool({ name: 'list_categories', arguments: {} })
    await client.close()
    const last = api.seen.at(-1)!
    expect(last.authorization).toBe(`Bearer ${RO_KEY}`)
    expect(JSON.stringify(api.seen)).not.toContain(token)
  })

  test('another user is refused with 403, and static tokens still work', async () => {
    const stranger = await listTools(`Bearer ${await mint({ sub: STRANGER })}`)
    expect(stranger.status).toBe(403)
    await stranger.body?.cancel()

    const reader = await listTools(`Bearer ${READER}`)
    expect(reader.status).toBe(200)
    const body = (await reader.json()) as { result: { tools: { name: string }[] } }
    expect(body.result.tools.map((t) => t.name).sort()).toEqual(
      READ_TOOLS.map((t) => t.name).sort()
    )
  })
})

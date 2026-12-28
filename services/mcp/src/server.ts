import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

import { type Caller, callerFor, type CallerToken } from './auth'
import { CALLER_POLICY, isLocalUrl } from './config'
import { createFinanceClient, type FinanceClient } from './finance-client'
import type { Logger } from './logger'
import {
  bearerChallenge,
  type OAuthVerifier,
  protectedResourceMetadata,
  resourceMetadataPaths,
} from './oauth'
import { currentCorrelationId, withLogContext } from './logger'
import { RateLimiter } from './rate-limit'
import { type AnyTool, registerTool } from './tools/kit'
import { callerTools } from './tools/callers'

export const SERVICE_NAME = 'finance-mcp'
const SERVICE_VERSION = '0.1.0'

/** The tools a caller may see and call. Anything not listed here does not exist for that caller. */
export function toolsFor(caller: Caller): AnyTool[] {
  return callerTools(caller)
}

export interface BuildMcpOptions {
  caller: Caller
  client: FinanceClient
  limiter: RateLimiter
  logger: Logger
}

/** A fresh MCP server holding only this caller's tools (stateless: one per request). */
export function buildMcpServer(opts: BuildMcpOptions): McpServer {
  const server = new McpServer(
    { name: SERVICE_NAME, version: SERVICE_VERSION },
    { capabilities: { tools: {} } }
  )
  const tools = toolsFor(opts.caller)
  for (const tool of tools) registerTool(server, opts, tool)
  // A caller with no tools still gets an empty list, not an error.
  if (tools.length === 0) {
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }))
  }
  return server
}

export interface GatewayServerOptions {
  logger: Logger
  callers: readonly CallerToken[]
  /** OAuth resource-server mode: accepts the authorization server's tokens for the owner. */
  oauth?: OAuthVerifier
  financeApiUrl: string
  apiKeyRo: string
  apiKeyRw?: string
  port: number
  /** `::` binds dual-stack; local runs can pass 127.0.0.1. */
  host?: string
  limiter?: RateLimiter
  /** Injected in tests to stand in for the finance API. */
  fetch?: typeof fetch
  maxBodyBytes?: number
}

export interface RunningGateway {
  server: Server
  url: string
  close(): Promise<void>
}

const CORRELATION_HEADER = 'x-correlation-id'
const CORRELATION_RE = /^[A-Za-z0-9._:-]{1,128}$/

function correlationIdFor(req: IncomingMessage): string {
  const incoming = req.headers[CORRELATION_HEADER] ?? req.headers['x-request-id']
  const value = Array.isArray(incoming) ? incoming[0] : incoming
  return value && CORRELATION_RE.test(value) ? value : randomUUID()
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) {
  if (res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

function jsonRpcError(
  res: ServerResponse,
  status: number,
  message: string,
  headers?: Record<string, string>
) {
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers)
}

class BodyTooLarge extends Error {}

/** Reads and drops a request body, up to `limit` bytes; past that the socket is cut. */
async function discardBody(req: IncomingMessage, limit: number): Promise<void> {
  let size = 0
  try {
    for await (const chunk of req) {
      size += (chunk as Buffer).length
      if (size > limit) {
        req.destroy()
        return
      }
    }
  } catch {
    // The client went away; nothing to answer.
  }
}

async function readJsonBody(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) throw new BodyTooLarge()
    chunks.push(chunk as Buffer)
  }
  if (size === 0) return undefined
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const BEARER_RE = /^Bearer\s+(\S+)\s*$/i

/**
 * The gateway's HTTP front door:
 *   GET  /health  unauthenticated liveness probe; says nothing about callers, and of the
 *                 API only whether it is on this machine (`financeApi: local|remote`, never the
 *                 URL), so the smoke script can refuse a gateway wired to a hosted API
 *   POST /mcp     MCP streamable HTTP, stateless, per-caller bearer token or (OAuth mode) access token
 *   GET  /.well-known/oauth-protected-resource[/mcp]  RFC 9728 metadata, OAuth mode only
 */
export async function startGatewayServer(opts: GatewayServerOptions): Promise<RunningGateway> {
  const { logger, callers, oauth } = opts
  if (callers.length === 0 && !oauth)
    throw new Error('startGatewayServer: at least one caller token or OAuth is required')
  if (callers.some((c) => !c.token))
    throw new Error('startGatewayServer: every token must be non-empty')
  if (new Set(callers.map((c) => c.caller)).size !== callers.length) {
    throw new Error('startGatewayServer: a caller is named more than once')
  }
  const limiter = opts.limiter ?? new RateLimiter()
  const financeApi = isLocalUrl(opts.financeApiUrl) ? 'local' : 'remote'
  const maxBody = opts.maxBodyBytes ?? 1024 * 1024

  // One client per caller, built once. Only a caller with write tools is handed the RW key.
  const clients = new Map<Caller, FinanceClient>()
  const served = new Set<Caller>([
    ...callers.map((c) => c.caller),
    ...(oauth ? [oauth.config.caller] : []),
  ])
  for (const caller of served) {
    const canWrite = CALLER_POLICY[caller].write
    if (canWrite && !opts.apiKeyRw) {
      throw new Error(`startGatewayServer: ${caller} has write tools but no RW key is configured`)
    }
    clients.set(
      caller,
      createFinanceClient({
        baseUrl: opts.financeApiUrl,
        roKey: opts.apiKeyRo,
        ...(canWrite ? { rwKey: opts.apiKeyRw } : {}),
        actor: caller,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      })
    )
  }

  const serveMcp = async (req: IncomingMessage, res: ServerResponse, caller: Caller) => {
    // Stateless mode: no server-initiated streams or sessions to resume or delete.
    if (req.method !== 'POST')
      return jsonRpcError(res, 405, 'Method not allowed', { allow: 'POST' })

    let body: unknown
    try {
      body = await readJsonBody(req, maxBody)
    } catch (err) {
      if (err instanceof BodyTooLarge) return jsonRpcError(res, 413, 'Request body too large')
      return sendJson(res, 400, {
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Parse error' },
        id: null,
      })
    }

    const mcp = buildMcpServer({ caller, client: clients.get(caller)!, limiter, logger })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  }

  const metadata = oauth ? protectedResourceMetadata(oauth.config) : undefined
  const metadataPaths = new Set(oauth ? resourceMetadataPaths(oauth.config.resource) : [])

  /**
   * The caller for this request, or undefined after answering 401/403/503.
   * Static tokens are checked first (constant time); a JWT-shaped bearer then goes to
   * the OAuth verifier. The token itself is never logged or forwarded.
   */
  const authenticate = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<Caller | undefined> => {
    const header = req.headers.authorization
    const challenge = (error?: 'invalid_token') =>
      oauth ? bearerChallenge(oauth.config, error) : 'Bearer realm="mcp"'
    // A refusal reads and discards the body first: Bun's node:http never finishes closing a
    // connection whose body was left unread under an async response, which stalls shutdown.
    const refuse = async (
      status: number,
      message: string,
      headers: Record<string, string> = {}
    ) => {
      await discardBody(req, maxBody)
      jsonRpcError(res, status, message, { connection: 'close', ...headers })
      return undefined
    }

    const staticCaller = callerFor(header, callers)
    if (staticCaller !== undefined) return staticCaller

    const token = header ? BEARER_RE.exec(header)?.[1] : undefined
    if (!oauth || token === undefined) {
      logger.warn('auth.rejected', { reason: header ? 'invalid_token' : 'missing_token' })
      return refuse(401, 'Unauthorized', {
        'www-authenticate': challenge(header ? 'invalid_token' : undefined),
      })
    }

    const decision = await oauth.verify(token)
    if (decision.ok) return decision.caller
    logger.warn('auth.rejected', { reason: decision.reason, mode: 'oauth' })
    if (decision.status === 401) {
      return refuse(401, 'Unauthorized', { 'www-authenticate': challenge('invalid_token') })
    }
    if (decision.status === 403) {
      return refuse(403, 'Forbidden: this account may not use the finance gateway')
    }
    return refuse(503, 'Authorization server keys unavailable; try again shortly', {
      'retry-after': '30',
    })
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const started = Date.now()
    // Query strings stay out of the logs.
    const path = (req.url ?? '/').split('?')[0]
    res.on('finish', () => {
      logger.info('http.request', {
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Date.now() - started,
      })
    })

    if (path === '/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'method not allowed' })
      }
      return sendJson(res, 200, { status: 'ok', service: SERVICE_NAME, financeApi })
    }

    if (oauth && path !== undefined && metadataPaths.has(path)) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'method not allowed' })
      }
      return sendJson(res, 200, metadata, { 'cache-control': 'public, max-age=3600' })
    }

    if (path !== '/mcp') return sendJson(res, 404, { error: 'not found' })

    const caller = await authenticate(req, res)
    if (caller === undefined) return
    return withLogContext({ correlationId: currentCorrelationId() ?? randomUUID(), caller }, () =>
      serveMcp(req, res, caller)
    )
  }

  const server = createServer((req, res) => {
    const correlationId = correlationIdFor(req)
    res.setHeader(CORRELATION_HEADER, correlationId)
    withLogContext({ correlationId }, () => {
      handle(req, res).catch((err) => {
        logger.error('http.unhandled', { err })
        jsonRpcError(res, 500, 'Internal server error')
      })
    })
  })
  // Above SYNC_TIMEOUT_MS, so a slow trigger_sync answers before the socket is cut.
  server.requestTimeout = 150_000
  server.headersTimeout = 30_000

  const listen = (host: string) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(opts.port, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
  try {
    await listen(opts.host ?? '::')
  } catch (err) {
    // Default `::` needs IPv6; fall back to IPv4 on hosts without it.
    if (opts.host !== undefined || (err as NodeJS.ErrnoException).code !== 'EAFNOSUPPORT') throw err
    logger.warn('server.ipv6_unavailable', { fallback: '0.0.0.0' })
    await listen('0.0.0.0')
  }
  const addr = server.address() as AddressInfo
  const hostForUrl =
    addr.family === 'IPv6' ? `[${addr.address === '::' ? '::1' : addr.address}]` : addr.address
  const url = `http://${hostForUrl}:${addr.port}`
  logger.info('server.listening', { port: addr.port, host: addr.address })

  return {
    server,
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          // Bun reports a server whose last connection just closed as not running; that is closed.
          const code = (err as NodeJS.ErrnoException | undefined)?.code
          return err && code !== 'ERR_SERVER_NOT_RUNNING' ? reject(err) : resolve()
        })
        server.closeAllConnections()
      }),
  }
}

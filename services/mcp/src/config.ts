import { assertStrongToken, type Caller, type CallerToken } from './auth'
import type { OAuthConfig } from './oauth'

/** What each caller may do. Which tools each one sees is in tools/callers.ts. */
export const CALLER_POLICY: Record<Caller, { read: boolean; write: boolean }> = {
  claude: { read: true, write: true },
  reader: { read: true, write: false },
  snapshot: { read: false, write: true }, // record_business_snapshot only (tools/callers.ts)
}

const TOKEN_ENV: Record<Caller, string> = {
  claude: 'MCP_TOKEN_CLAUDE',
  reader: 'MCP_TOKEN_READER',
  snapshot: 'MCP_TOKEN_SNAPSHOT',
}

export interface GatewayConfig {
  financeApiUrl: string
  apiKeyRo: string
  /** Present only when a caller with write tools is configured. */
  apiKeyRw?: string
  callers: CallerToken[]
  /** OAuth resource-server mode (the claude.ai connector). Absent: bearer tokens only. */
  oauth?: OAuthConfig
  port: number
  host: string
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** True when a URL points at this machine (loopback), as the API URL check uses. */
export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname)
  } catch {
    return false
  }
}

function optional(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim()
  return value ? value : undefined
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return 8787
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0 || n > 65535) throw new Error(`PORT must be a port number`)
  return n
}

/** The finance API base URL. Plain http only for a local app, so keys never cross a network in clear. */
function parseApiUrl(raw: string | undefined): string {
  const value = raw ?? 'http://localhost:3000'
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('FINANCE_API_URL must be a URL')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('FINANCE_API_URL must use https unless it points at localhost')
  }
  return url.origin
}

const OAUTH_ENV = [
  'MCP_OAUTH_ISSUER',
  'MCP_OAUTH_OWNER_SUB',
  'MCP_OAUTH_AUDIENCE',
  'MCP_OAUTH_CLIENT_IDS',
  'MCP_OAUTH_JWKS_URL',
  'MCP_OAUTH_SCOPES',
] as const

/** An https URL (http only for localhost), without a fragment. */
function parseSecureUrl(raw: string, name: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${name} must be a URL`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error(`${name} must use https unless it points at localhost`)
  }
  if (url.hash || url.search) throw new Error(`${name} must not carry a query or fragment`)
  return url
}

/** Without a trailing slash, as the MCP spec's canonical form asks (keeps `https://host` for a bare origin). */
const canonical = (url: URL) => url.href.replace(/\/$/, '')

const list = (raw: string | undefined) =>
  (raw ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)

/**
 * OAuth resource-server mode, on when MCP_OAUTH_ISSUER is set. The owner maps to
 * the `claude` caller. When the audience is not the resource URL (Supabase signs
 * every token for `authenticated`), at least one OAuth client id is required so a
 * web-session token from the same project is not accepted here.
 */
function parseOAuth(env: NodeJS.ProcessEnv): OAuthConfig | undefined {
  const issuerRaw = optional(env, 'MCP_OAUTH_ISSUER')
  if (issuerRaw === undefined) {
    const stray = OAUTH_ENV.find((name) => optional(env, name) !== undefined)
    if (stray) throw new Error(`${stray} is set but MCP_OAUTH_ISSUER is not`)
    return undefined
  }
  const issuer = canonical(parseSecureUrl(issuerRaw, 'MCP_OAUTH_ISSUER'))

  const publicUrl = optional(env, 'MCP_PUBLIC_URL')
  if (!publicUrl) throw new Error('missing required env var MCP_PUBLIC_URL (OAuth mode)')
  const resource = canonical(parseSecureUrl(publicUrl, 'MCP_PUBLIC_URL'))

  const ownerSubject = optional(env, 'MCP_OAUTH_OWNER_SUB')
  if (!ownerSubject) throw new Error('missing required env var MCP_OAUTH_OWNER_SUB (OAuth mode)')

  const audiences = list(optional(env, 'MCP_OAUTH_AUDIENCE'))
  if (audiences.length === 0) audiences.push(resource)
  const clientIds = list(optional(env, 'MCP_OAUTH_CLIENT_IDS'))
  if (!audiences.every((a) => a === resource) && clientIds.length === 0) {
    throw new Error(
      'MCP_OAUTH_CLIENT_IDS is required when MCP_OAUTH_AUDIENCE is not MCP_PUBLIC_URL'
    )
  }

  const jwksRaw = optional(env, 'MCP_OAUTH_JWKS_URL')
  const jwksUrl = jwksRaw
    ? parseSecureUrl(jwksRaw, 'MCP_OAUTH_JWKS_URL').href
    : `${issuer}/.well-known/jwks.json`

  return {
    resource,
    issuer,
    jwksUrl,
    audiences,
    clientIds,
    ownerSubject,
    caller: 'claude',
    scopes: list(optional(env, 'MCP_OAUTH_SCOPES')),
  }
}

/**
 * Reads and checks the gateway's environment. Fails at startup, naming the
 * variable but never printing a value.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const callers: CallerToken[] = []
  for (const caller of Object.keys(TOKEN_ENV) as Caller[]) {
    const name = TOKEN_ENV[caller]
    const token = optional(env, name)
    if (token !== undefined) callers.push({ caller, token: assertStrongToken(token, name) })
  }
  const oauth = parseOAuth(env)
  if (callers.length === 0 && !oauth) {
    throw new Error(
      'set at least one of MCP_TOKEN_CLAUDE, MCP_TOKEN_READER, MCP_TOKEN_SNAPSHOT, or MCP_OAUTH_ISSUER'
    )
  }

  const apiKeyRo = optional(env, 'FINANCE_API_KEY_RO')
  if (!apiKeyRo) throw new Error('missing required env var FINANCE_API_KEY_RO')

  const needsRw =
    callers.some((c) => CALLER_POLICY[c.caller].write) ||
    (oauth !== undefined && CALLER_POLICY[oauth.caller].write)
  const apiKeyRw = needsRw ? optional(env, 'FINANCE_API_KEY_RW') : undefined
  if (needsRw && !apiKeyRw) {
    throw new Error('missing required env var FINANCE_API_KEY_RW (claude has write tools)')
  }
  if (apiKeyRw && apiKeyRw === apiKeyRo) {
    throw new Error('FINANCE_API_KEY_RO and FINANCE_API_KEY_RW must differ')
  }

  // One leaked token must not grant another's access, and a caller token must never be an API key.
  const secrets = [...callers.map((c) => c.token), apiKeyRo, ...(apiKeyRw ? [apiKeyRw] : [])]
  if (new Set(secrets).size !== secrets.length) {
    throw new Error('every MCP_TOKEN_* and FINANCE_API_KEY_* must be a different value')
  }

  return {
    financeApiUrl: parseApiUrl(optional(env, 'FINANCE_API_URL')),
    apiKeyRo,
    ...(apiKeyRw ? { apiKeyRw } : {}),
    callers,
    ...(oauth ? { oauth } : {}),
    port: parsePort(optional(env, 'PORT')),
    // Loopback unless HOST says otherwise: tokens travel in clear over plain http.
    host: optional(env, 'HOST') ?? '127.0.0.1',
  }
}

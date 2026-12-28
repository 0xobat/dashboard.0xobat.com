/**
 * The smoke script's refusal rules (scripts/mcp/smoke.ts), pure so
 * tests/unit/smoke-guard.spec.ts pins them.
 *
 * The script writes through the gateway and restores with SQL on
 * SMOKE_DATABASE_URL, so all three must be the same local stack: a loopback
 * gateway, a gateway whose FINANCE_API_URL is localhost (its /health says
 * `financeApi: 'local'`), and a local database. Anything else could change
 * production rows and "restore" them in a database that never had them.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function isLoopbackUrl(raw: string): boolean {
  try {
    return LOOPBACK.has(new URL(raw).hostname)
  } catch {
    return false
  }
}

/** The first reason the configured URLs are not a local stack, or null. */
export function smokeTargetProblem(opts: { mcpUrl: string; dbUrl: string }): string | null {
  if (!isLoopbackUrl(opts.mcpUrl)) return 'MCP_URL must point at a gateway on this machine'
  if (!isLoopbackUrl(opts.dbUrl)) return 'SMOKE_DATABASE_URL must point at a local database'
  return null
}

/** The gateway's /health answer must say it forwards to a localhost finance API. */
export function healthProblem(status: number, body: unknown): string | null {
  if (status !== 200) return 'the gateway /health did not answer 200'
  const health = body as { service?: unknown; financeApi?: unknown } | null
  if (!health || health.service !== 'finance-mcp') return 'MCP_URL is not the finance gateway'
  if (health.financeApi !== 'local') {
    return 'the gateway does not forward to a localhost FINANCE_API_URL; refusing to write'
  }
  return null
}

/** The /health URL next to an MCP endpoint URL. */
export function healthUrl(mcpUrl: string): string {
  return new URL('/health', mcpUrl).href
}

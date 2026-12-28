import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Dry runs for large writes (spec §6 Behaviour).
 *
 * Any write touching more than DRY_RUN_THRESHOLD rows needs a dry run first.
 * The dry run returns a `dryRunId`, a stateless signed token:
 *
 *   base64url(JSON {tool, paramsHash, rowsHash, exp}) + "." + base64url(HMAC-SHA256)
 *
 * signed with FINANCE_DRY_RUN_SECRET and valid for 15 minutes. The real call
 * sends the same params and the id; the server selects the rows again and
 * refuses unless they are exactly the rows the dry run counted and sampled (or
 * none are left). A count alone would let new rows take the place of the ones
 * the caller was shown. Nothing is stored, so there is nothing to
 * clean up and nothing an agent can forge without the secret.
 */

export const DRY_RUN_THRESHOLD = 25
export const DRY_RUN_TTL_MS = 15 * 60 * 1000

interface DryRunPayload {
  tool: string
  paramsHash: string
  /** The rows the dry run selected, in no particular order (rowsHash). */
  rowsHash: string
  exp: number
}

export type DryRunCheck = { ok: true } | { ok: false; reason: string }

/** Fail closed: without a secret no dry run can be issued or accepted. */
function secret(): string | null {
  const s = process.env.FINANCE_DRY_RUN_SECRET?.trim()
  return s && s.length >= 16 ? s : null
}

/** JSON with object keys sorted at every level, so equal params hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

export function paramsHash(params: unknown): string {
  return createHash('sha256').update(canonicalJson(params)).digest('base64url')
}

/** One hash for a set of row ids, whatever their order. */
const rowsHash = (ids: readonly string[]) => paramsHash([...ids].sort())

function sign(body: string, key: string): string {
  return createHmac('sha256', key).update(body).digest('base64url')
}

/**
 * Issue a dry-run id for `tool` over `params` (without the dryRun and
 * dryRunId fields) that would touch the rows `ids`. Throws when the server has
 * no FINANCE_DRY_RUN_SECRET.
 */
export function issueDryRun(
  tool: string,
  params: unknown,
  ids: readonly string[],
  now = new Date()
): string {
  const key = secret()
  if (!key) throw new Error('Dry runs are not configured on this server')
  const payload: DryRunPayload = {
    tool,
    paramsHash: paramsHash(params),
    rowsHash: rowsHash(ids),
    exp: now.getTime() + DRY_RUN_TTL_MS,
  }
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${body}.${sign(body, key)}`
}

/**
 * Check a dry-run id against the real call. The reasons are written for the
 * agent: they say what to do next, and never echo the secret or the signature.
 */
export function checkDryRun(
  id: string,
  tool: string,
  params: unknown,
  ids: readonly string[],
  now = new Date()
): DryRunCheck {
  const key = secret()
  if (!key) return { ok: false, reason: 'Dry runs are not configured on this server' }

  const rerun = 'Run the call again with dryRun: true and quote the new dryRunId.'
  const [body, signature, extra] = typeof id === 'string' ? id.split('.') : []
  if (!body || !signature || extra !== undefined) {
    return { ok: false, reason: `dryRunId is not a valid dry-run id. ${rerun}` }
  }

  const expected = Buffer.from(sign(body, key), 'utf8')
  const presented = Buffer.from(signature, 'utf8')
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) {
    return { ok: false, reason: `dryRunId is not a valid dry-run id. ${rerun}` }
  }

  let payload: DryRunPayload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DryRunPayload
  } catch {
    return { ok: false, reason: `dryRunId is not a valid dry-run id. ${rerun}` }
  }

  if (payload.tool !== tool) {
    return { ok: false, reason: `dryRunId was issued for ${payload.tool}, not ${tool}. ${rerun}` }
  }
  if (payload.paramsHash !== paramsHash(params)) {
    return {
      ok: false,
      reason: `The params differ from the dry run's. Send exactly the same params, or run the call again with dryRun: true and quote the new dryRunId.`,
    }
  }
  if (!(typeof payload.exp === 'number' && payload.exp > now.getTime())) {
    return { ok: false, reason: `dryRunId has expired (valid 15 minutes). ${rerun}` }
  }
  if (ids.length > 0 && payload.rowsHash !== rowsHash(ids)) {
    return {
      ok: false,
      reason: `This would now touch ${ids.length} rows, and they are not the same rows the dry run counted. ${rerun}`,
    }
  }
  return { ok: true }
}

export type DryRunGate =
  | { kind: 'dry-run'; dryRunId: string }
  | { kind: 'proceed' }
  | { kind: 'refuse'; reason: string }

/**
 * The gate every large write runs before writing:
 * - `dryRun: true` → issue an id (the caller returns count and sample, writes nothing);
 * - more than DRY_RUN_THRESHOLD rows without a valid id → refuse;
 * - otherwise proceed.
 * An id sent with a small write is still checked, so a stale one is never
 * silently accepted.
 */
export function gateLargeWrite(opts: {
  tool: string
  params: unknown
  /** Every row the write would touch. */
  ids: readonly string[]
  dryRun?: boolean
  dryRunId?: string
  now?: Date
}): DryRunGate {
  const { tool, params, ids, now } = opts
  const count = ids.length
  if (opts.dryRun) return { kind: 'dry-run', dryRunId: issueDryRun(tool, params, ids, now) }
  if (opts.dryRunId !== undefined) {
    const checked = checkDryRun(opts.dryRunId, tool, params, ids, now)
    return checked.ok ? { kind: 'proceed' } : { kind: 'refuse', reason: checked.reason }
  }
  if (count > DRY_RUN_THRESHOLD) {
    return {
      kind: 'refuse',
      reason: `This touches ${count} rows (more than ${DRY_RUN_THRESHOLD}). Run it with dryRun: true first, then repeat the same call with the dryRunId it returns.`,
    }
  }
  return { kind: 'proceed' }
}

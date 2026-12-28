import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import type { ZodError } from 'zod'

/**
 * Bearer guard for the finance API (design.md §2.3).
 *
 * The proxy matcher excludes `/api/*`, so these routes carry no Supabase
 * session — they are bearer-guarded instead, exactly like `/api/cron/sync`.
 *
 * Two keys enforce scope. An agent host may not be able to give a scheduled job
 * a narrower toolset than chat, so enforcement lives here, where we control it:
 *
 *   FINANCE_API_KEY_RO → reads only          (held by the autonomous Job)
 *   FINANCE_API_KEY_RW → reads **and** writes (held by interactive chat)
 *
 * A valid RO key on a write route gets 403, not 401: the key is real, it is just
 * under-privileged, and the caller is an agent that needs to be able to tell the
 * difference. Missing or unknown key is 401 everywhere.
 *
 * Fail-closed: an unset env var grants nothing. Same posture as `/api/cron/sync`,
 * which treats a missing `CRON_SECRET` as "reject everything" rather than
 * "accept everything".
 */

export type FinanceScope = 'ro' | 'rw'

/**
 * Constant-time string comparison.
 *
 * `timingSafeEqual` throws on length mismatch, and comparing lengths first would
 * leak the key length. Hashing both sides to a fixed-width digest sidesteps both
 * problems: the buffers are always 32 bytes, so the comparison is genuinely
 * constant-time with respect to the presented value.
 */
function constantTimeEquals(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

/** The bearer token from an Authorization header, or null when there isn't one. */
function readBearer(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null

  const [scheme, ...rest] = header.split(' ')
  if (scheme?.toLowerCase() !== 'bearer') return null

  const token = rest.join(' ').trim()
  return token.length > 0 ? token : null
}

/**
 * Resolve a request's bearer token to the scope it grants, or null when the
 * token is missing, malformed, or matches neither configured key.
 *
 * RW is checked first so that a deployment which (incorrectly) sets both vars to
 * the same value resolves to the privilege the operator most likely intended,
 * rather than silently downgrading every write to a 403.
 */
export function resolveFinanceScope(request: Request): FinanceScope | null {
  const presented = readBearer(request)
  if (!presented) return null

  const rw = process.env.FINANCE_API_KEY_RW?.trim()
  const ro = process.env.FINANCE_API_KEY_RO?.trim()

  // Identical keys collapse the scope split: RW is tested first, so every
  // request — including the autonomous Job's — would resolve to 'rw'. That
  // silently breaks invariant §7 ("no write-actions in the autonomous path")
  // with nothing visibly wrong, which is the worst failure shape available.
  //
  // Degrade to read-only rather than deny outright: reads keep working, writes
  // stop, and the operator gets a loud reason. Refusing everything would take
  // the brief down for a misconfiguration that does not endanger data.
  if (rw && ro && rw === ro) {
    if (!warnedIdenticalKeys) {
      warnedIdenticalKeys = true
      console.error(
        '[finance-api] FINANCE_API_KEY_RO and FINANCE_API_KEY_RW are identical. ' +
          'The read/write split is not being enforced — all requests are treated as read-only. ' +
          'Set them to different values.'
      )
    }
    return constantTimeEquals(presented, ro) ? 'ro' : null
  }

  if (rw && constantTimeEquals(presented, rw)) return 'rw'
  if (ro && constantTimeEquals(presented, ro)) return 'ro'

  return null
}

/** Module-scoped so the misconfiguration is logged once, not per request. */
let warnedIdenticalKeys = false

/**
 * Guard a finance route.
 *
 * Returns a rejection `NextResponse` when the request must not proceed, or
 * `null` when it may. Call it as the first statement of every handler:
 *
 *   const denied = guardFinanceRequest(request, 'ro')
 *   if (denied) return denied
 */
export function guardFinanceRequest(request: Request, required: FinanceScope): NextResponse | null {
  const scope = resolveFinanceScope(request)

  if (!scope) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (required === 'rw' && scope !== 'rw') {
    return NextResponse.json(
      { error: 'Forbidden: this key is read-only', code: 'INSUFFICIENT_SCOPE' },
      { status: 403 }
    )
  }

  return null
}

/**
 * Guard a route whose only legitimate caller is the scheduler — the jobs
 * that run the autonomous sync and produce the weekly brief. Same trust class as
 * `/api/cron/sync`, so it shares that route's secret rather than the finance
 * keys: a brief producer is not a finance API consumer.
 *
 * Fail-closed on an unset `CRON_SECRET`, and constant-time on the comparison.
 */
export function guardCronRequest(request: Request): NextResponse | null {
  const presented = readBearer(request)
  const secret = process.env.CRON_SECRET?.trim()

  if (!presented || !secret || !constantTimeEquals(presented, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return null
}

// ============================================================================
// ACTOR (pure, in lib/finance/actor.ts so unit specs can load it without Next)
// ============================================================================

import { resolveFinanceActor } from '@/lib/finance/actor'
import type { FinanceActor } from '@/lib/finance/audit'

export { resolveFinanceActor }

/** The actor for a request, from its own key's scope (see resolveFinanceActor). */
export function financeActorOf(request: Request): FinanceActor {
  return resolveFinanceActor(request, resolveFinanceScope(request))
}

// ============================================================================
// SHARED RESPONSE HELPERS
// ============================================================================

/**
 * 400 from a zod failure. The caller is an agent, so the message is its only
 * feedback channel — every failing path and reason is spelled out.
 */
export function badRequest(error: ZodError): NextResponse {
  const issues = error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }))

  return NextResponse.json(
    {
      error: issues.map((i) => `${i.path}: ${i.message}`).join('; '),
      code: 'INVALID_REQUEST',
      issues,
    },
    { status: 400 }
  )
}

/** 400 for a body that isn't parseable JSON at all. */
export function invalidJsonBody(): NextResponse {
  return NextResponse.json(
    { error: 'Request body must be valid JSON', code: 'INVALID_JSON' },
    { status: 400 }
  )
}

/**
 * Map a thrown error to a response.
 *
 * Prisma's P2025 ("record to update not found") is the one that carries real
 * meaning to the caller — the update is scoped by userId, so a missing row means
 * the id is unknown *or* belongs to someone else, and either way it's a 404.
 * Everything else is a 500 the agent can only report.
 */
export function financeErrorResponse(context: string, error: unknown): NextResponse {
  const code = (error as { code?: string } | null)?.code

  if (code === 'P2025') {
    return NextResponse.json({ error: 'Record not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  // P2003 = foreign key violation, i.e. a referenced row does not exist. The
  // mutations validate their references up front, so reaching here means the
  // row was deleted between the check and the write. Still the caller's problem
  // to retry, not a server fault — and a raw 500 carrying a constraint name
  // tells an agent nothing it can act on.
  if (code === 'P2003') {
    return NextResponse.json(
      { error: 'Referenced record no longer exists', code: 'REFERENCE_NOT_FOUND' },
      { status: 409 }
    )
  }

  // A setup problem with a fixed, safe message: tell the caller how to fix it.
  if (code === 'FINANCE_USER_UNRESOLVED') {
    return NextResponse.json(
      { error: (error as Error).message, code: 'FINANCE_USER_UNRESOLVED' },
      { status: 503 }
    )
  }

  // The message stays in the server log. An agent gets the context only, so a
  // database or driver error never leaks table names, ids or query text.
  console.error(`${context} failed:`, error)
  return NextResponse.json({ error: `${context} failed`, code: 'INTERNAL' }, { status: 500 })
}

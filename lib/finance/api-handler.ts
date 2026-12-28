import { NextResponse } from 'next/server'
import type { z } from 'zod'

import {
  badRequest,
  financeActorOf,
  financeErrorResponse,
  guardFinanceRequest,
  invalidJsonBody,
} from '@/lib/finance/api-auth'
import type { FinanceActor } from '@/lib/finance/audit'
import { loadBaseAmount, resolveFinanceUserId } from '@/lib/finance/queries'
import { gateLargeWrite } from '@/lib/finance/dry-run'
import { MonthParam } from '@/lib/finance/api-schemas'
import { assertReviewableMonth } from '@/lib/finance/review'
import { readTimeZone } from '@/lib/finance/user-settings'
import { toApiTransaction, type ApiTransaction } from '@/lib/finance/api-shape'
import { prisma, serialize } from '@/lib/prisma'
import { readWriteBody } from '@/lib/finance/api-body'

/**
 * The shape of every finance API read: guard with the RO key (RW also
 * reads), parse the query strictly, resolve the user server-side, call the
 * shared loader, and map errors to safe responses.
 */
export async function financeRead<S extends z.ZodTypeAny>(
  request: Request,
  context: string,
  schema: S,
  input: unknown,
  load: (userId: string, query: z.output<S>) => Promise<unknown>
): Promise<NextResponse> {
  const denied = guardFinanceRequest(request, 'ro')
  if (denied) return denied

  const parsed = schema.safeParse(input)
  if (!parsed.success) return badRequest(parsed.error)

  try {
    const userId = await resolveFinanceUserId()
    return NextResponse.json(await load(userId, parsed.data))
  } catch (error) {
    return financeErrorResponse(context, error)
  }
}

// ============================================================================
// WRITES
// ============================================================================

/** Status for each typed write failure. Anything unlisted is a 400. */
const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  DUPLICATE_NAME: 409,
  DUPLICATE_PATTERN: 409,
  NOT_STAGED: 409,
  CHECKS_FAILED: 409,
  CLOSE_BLOCKED: 409,
  DRY_RUN_REQUIRED: 409,
  DRY_RUN_INVALID: 409,
  DRY_RUN_UNAVAILABLE: 503,
}

/** A typed failure as a response: `{ ok: false, error, code, ...details }`. */
export function writeFailure(failure: {
  code: string
  error: string
  details?: Record<string, unknown>
}): NextResponse {
  return NextResponse.json(
    { ok: false, error: failure.error, code: failure.code, ...(failure.details ?? {}) },
    { status: STATUS_BY_CODE[failure.code] ?? 400 }
  )
}

/** The success shape every write returns. */
export function writeOk(result: unknown, auditId: string | null, status = 200): NextResponse {
  return NextResponse.json({ ok: true, result, auditId }, { status })
}

/** A dry run's answer: nothing was written. */
export function dryRunOk(count: number, sample: unknown[], dryRunId: string): NextResponse {
  return NextResponse.json({ ok: true, dryRun: true, count, sample, dryRunId })
}

/**
 * The shape of every finance API write: guard with the RW key, read the actor
 * from that key's scope, parse the JSON body strictly (an empty body reads as
 * `{}`, one over MAX_WRITE_BODY_BYTES is a 413), resolve the user server-side, run the write, map errors to safe
 * responses.
 */
export async function financeWrite<S extends z.ZodTypeAny>(
  request: Request,
  context: string,
  schema: S,
  run: (ctx: { userId: string; actor: FinanceActor; body: z.output<S> }) => Promise<NextResponse>
): Promise<NextResponse> {
  const denied = guardFinanceRequest(request, 'rw')
  if (denied) return denied
  const actor = financeActorOf(request)

  const body = await readWriteBody(request)
  if (!body.ok) {
    return body.code === 'INVALID_JSON'
      ? invalidJsonBody()
      : NextResponse.json(
          { ok: false, error: body.error, code: body.code },
          { status: body.status }
        )
  }

  const parsed = schema.safeParse(body.raw)
  if (!parsed.success) return badRequest(parsed.error)

  try {
    const userId = await resolveFinanceUserId()
    return await run({ userId, actor, body: parsed.data })
  } catch (error) {
    return financeErrorResponse(context, error)
  }
}

export type GateOutcome =
  | { kind: 'proceed' }
  | { kind: 'dry-run'; dryRunId: string }
  | { kind: 'respond'; response: NextResponse }

/** gateLargeWrite with its refusals as responses (409, or 503 without a dry-run secret). */
export function gateWrite(opts: Parameters<typeof gateLargeWrite>[0]): GateOutcome {
  let outcome: ReturnType<typeof gateLargeWrite>
  try {
    outcome = gateLargeWrite(opts)
  } catch {
    return {
      kind: 'respond',
      response: writeFailure({
        code: 'DRY_RUN_UNAVAILABLE',
        error: 'Dry runs are not configured on this server',
      }),
    }
  }
  if (outcome.kind === 'refuse') {
    return {
      kind: 'respond',
      response: writeFailure({
        code: opts.dryRunId === undefined ? 'DRY_RUN_REQUIRED' : 'DRY_RUN_INVALID',
        error: outcome.reason,
      }),
    }
  }
  return outcome
}

/** Up to five of the rows a write would touch, shaped like list_transactions rows. */
export async function transactionSample(userId: string, ids: string[]): Promise<ApiTransaction[]> {
  if (ids.length === 0) return []
  const [rows, toCad] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId, id: { in: ids.slice(0, 5) } },
      include: { account: true, category: true },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    }),
    loadBaseAmount(userId),
  ])
  return serialize(rows).map((t) => toApiTransaction(t, toCad))
}

/** A 400 for a month that is malformed or not finished yet (in the user's time zone), else null. */
export async function reviewableOrFailure(userId: string, month: string) {
  if (!MonthParam.safeParse({ month }).success) {
    return writeFailure({ code: 'INVALID_INPUT', error: 'month must be YYYY-MM' })
  }
  // Read outside the try: a database error must reach the caller's handler, not the response text.
  const timeZone = await readTimeZone(userId)
  try {
    assertReviewableMonth(month, timeZone)
    return null
  } catch (error) {
    return writeFailure({ code: 'MONTH_NOT_REVIEWABLE', error: (error as Error).message })
  }
}

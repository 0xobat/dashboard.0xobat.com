import { NextResponse } from 'next/server'
import { z } from 'zod'

import {
  badRequest,
  financeActorOf,
  financeErrorResponse,
  guardFinanceRequest,
  invalidJsonBody,
} from '@/lib/finance/api-auth'
import { readWriteBody } from '@/lib/finance/api-body'
import { recategorizeTransaction } from '@/lib/finance/mutations'
import { resolveFinanceUserId } from '@/lib/finance/queries'

export const dynamic = 'force-dynamic'

/**
 * `null` clears the category. That is deliberately distinct from omitting the
 * field, which is a 400 — an agent that forgot to send a category should be told,
 * not have it read as "clear it".
 */
const Body = z
  .object({
    categoryId: z.string().min(1).nullable(),
  })
  .strict()

/**
 * POST /api/finance/transactions/[id]/category — write, RW key only
 * (design.md §2.3).
 *
 * Sticky by design: `lib/plaid/sync.ts` only assigns a category when the
 * existing one is null, so no later sync revisits an explicit recategorize.
 * `POST /api/finance/rules` is the generalizing alternative.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = guardFinanceRequest(request, 'rw')
  if (denied) return denied

  const body = await readWriteBody(request)
  if (!body.ok) {
    return body.code === 'INVALID_JSON'
      ? invalidJsonBody()
      : NextResponse.json({ error: body.error, code: body.code }, { status: body.status })
  }

  const parsed = Body.safeParse(body.raw)
  if (!parsed.success) return badRequest(parsed.error)

  const { id } = await params

  try {
    // userId is resolved server-side and never accepted from the caller; the
    // mutation scopes its update by it, so a foreign id can never be written.
    const userId = await resolveFinanceUserId()
    const result = await recategorizeTransaction(
      userId,
      id,
      parsed.data.categoryId,
      financeActorOf(request)
    )

    // An unknown or foreign categoryId is a client error, not a server fault.
    if (!result.success) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    return NextResponse.json(result)
  } catch (error) {
    return financeErrorResponse('Recategorize transaction', error)
  }
}

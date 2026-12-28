import type { FinanceActor } from './audit'

/** Same type as lib/finance/api-auth.ts FinanceScope; kept here so this file needs no Next import. */
type FinanceScope = 'ro' | 'rw'

/**
 * Actors an API caller may name in `X-Finance-Actor`. `web` is not one: the
 * screens write through server actions, never this API, so a request claiming
 * to be the web is not believed.
 */
const HEADER_ACTORS: ReadonlySet<FinanceActor> = new Set(['claude', 'reader', 'snapshot', 'system'])

/**
 * Who a finance API write is recorded as. The gateway sends
 * `X-Finance-Actor` with the RW key. The header is honoured only with the RW
 * scope and only for a known actor; with the RO key, without the header, or
 * with any other value the actor is `system`. So a caller holding only the RO
 * key can never make a row read as `claude`.
 */
export function resolveFinanceActor(request: Request, scope: FinanceScope | null): FinanceActor {
  if (scope !== 'rw') return 'system'
  const raw = request.headers.get('x-finance-actor')?.trim().toLowerCase()
  return raw && HEADER_ACTORS.has(raw as FinanceActor) ? (raw as FinanceActor) : 'system'
}

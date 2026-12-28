import type { CategorySource, TransactionSource } from '@prisma/client'
import type { Transaction as PlaidTransaction } from 'plaid'

import { ECHO_MATCH_DAYS, findCutoverEcho, inCutoverEchoWindow, sameMerchant } from './cutover'
import { normalizeAmount } from './normalize'
import { splitModifiedForCategorising } from './sync-category'

/**
 * What to do with each transaction Plaid sends as "added": create it, or give
 * it to a row that already holds it. Plaid ids alone cannot tell: a pending
 * charge posts under a new id, and a bank connected again sends its whole
 * history under new ids. Pure, pinned by tests/unit/plaid-persist.spec.ts.
 */

/** Days a pending charge may take to post. */
export const PENDING_MATCH_DAYS = 7
/** How far before the first added row its stored match can be dated. */
export const LOOKBACK_DAYS = Math.max(ECHO_MATCH_DAYS, PENDING_MATCH_DAYS)

export interface StoredRow {
  id: string
  accountId: string
  plaidTransactionId: string | null
  date: Date
  amount: { toString(): string }
  description: string
  originalDescription: string | null
  descriptionEdited: boolean
  isPending: boolean
  importBatchId: string | null
  source: TransactionSource
  categoryId: string | null
  categorySource: CategorySource | null
  isTransfer: boolean
}

export interface AddedRow {
  txn: PlaidTransaction
  accountId: string
  cutoverDate: Date | null
}

export type AddedAction =
  | { kind: 'create'; added: AddedRow }
  /** The stored row is this transaction: it only takes the Plaid id. */
  | { kind: 'link'; added: AddedRow; row: StoredRow }
  /** The stored row is this transaction while pending: it takes the posted fields too. */
  | { kind: 'post'; added: AddedRow; row: StoredRow }

const cents = (amount: { toString(): string }) => Math.round(Number(amount.toString()) * 100)
const dayNumber = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000
const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const text = (s: string | null) => (s ?? '').trim().toLowerCase()

/** The name a transaction shows: Plaid's merchant, else the bank's text. */
export const plaidDescription = (t: PlaidTransaction) => t.merchant_name || t.name

/** A row that came from Plaid, as opposed to a file import. */
const isPlaidRow = (r: StoredRow) => r.importBatchId === null && r.source === 'PLAID'

function sameText(t: PlaidTransaction, r: StoredRow): boolean {
  return (
    text(r.originalDescription) === text(t.name) ||
    text(r.description) === text(plaidDescription(t))
  )
}

function containsText(t: PlaidTransaction, r: StoredRow): boolean {
  const start = text(plaidDescription(t).slice(0, 20))
  return (
    start !== '' &&
    (text(r.description).includes(start) || text(r.originalDescription).includes(start))
  )
}

function namesSameMerchant(t: PlaidTransaction, r: StoredRow): boolean {
  return (
    sameText(t, r) ||
    sameMerchant([t.merchant_name ?? '', t.name], [r.description, r.originalDescription ?? ''])
  )
}

/**
 * One action per added transaction that needs one, in Plaid's order. A
 * transaction that repeats an imported charge around the cutover gets none.
 *
 * `added` holds only rows an account keeps and no stored row has the id of.
 * `stored` holds the same accounts' rows. `isGone` says a row has no Plaid id
 * that still exists (none, removed, or missing from a full history).
 *
 * Strongest evidence first, each stored row used once:
 * 1. Plaid's pending_transaction_id names the stored pending row;
 * 2. a row that is gone (its Plaid id was replaced, it was imported, or a
 *    disconnected bank left it) has the same day, amount and text;
 * 3. an imported row just before the cutover is the same charge (cutover.ts);
 * 4. a row that is gone has the same day and amount and similar text, or has
 *    no Plaid id but came from Plaid, whose text for one charge can change;
 * 5. a pending row that is gone has the same amount and merchant, up to
 *    PENDING_MATCH_DAYS earlier.
 */
export function planAdded(
  added: readonly AddedRow[],
  stored: readonly StoredRow[],
  isGone: (row: StoredRow) => boolean
): AddedAction[] {
  const used = new Set<string>()
  const actions = new Map<AddedRow, AddedAction>()
  const settled = new Set<AddedRow>()

  const take = (a: AddedRow, row: StoredRow, wasPending = row.isPending) => {
    used.add(row.id)
    settled.add(a)
    // An imported row keeps the import's own date, amount and text.
    const kind = wasPending && row.importBatchId === null ? 'post' : 'link'
    actions.set(a, { kind, added: a, row })
  }
  const open = () => added.filter((a) => !settled.has(a))

  const byPlaidId = new Map(stored.map((r) => [r.plaidTransactionId, r]))
  for (const a of added) {
    const pendingId = a.txn.pending_transaction_id
    const row = pendingId ? byPlaidId.get(pendingId) : undefined
    if (row && !used.has(row.id)) take(a, row, true)
  }

  const key = (accountId: string, day: string, amount: number) => `${accountId}|${day}|${amount}`
  const amountOf = (a: AddedRow) => Math.round(normalizeAmount(a.txn.amount) * 100)
  const unlinked = new Map<string, StoredRow[]>()
  // Rows whose id was replaced come first: the new id is most likely theirs.
  const free = stored.filter(isGone)
  for (const r of [
    ...free.filter((r) => r.plaidTransactionId !== null),
    ...free.filter((r) => r.plaidTransactionId === null),
  ]) {
    const k = key(r.accountId, isoDay(r.date), cents(r.amount))
    unlinked.set(k, [...(unlinked.get(k) ?? []), r])
  }
  const takeSameDay = (matches: (t: PlaidTransaction, r: StoredRow) => boolean) => {
    for (const a of open()) {
      const rows = unlinked.get(key(a.accountId, a.txn.date.slice(0, 10), amountOf(a))) ?? []
      const row = rows.find((r) => !used.has(r.id) && matches(a.txn, r))
      if (row) take(a, row)
    }
  }

  takeSameDay(sameText)

  const echoed = new Set<string>()
  const imports = stored.filter((r) => r.importBatchId !== null)
  for (const a of open()) {
    if (!inCutoverEchoWindow(a.txn.date, a.cutoverDate)) continue
    const echoOf = findCutoverEcho(
      {
        date: a.txn.date,
        amount: normalizeAmount(a.txn.amount).toFixed(2),
        descriptions: [a.txn.merchant_name ?? '', a.txn.name],
      },
      a.cutoverDate,
      imports
        .filter((r) => r.accountId === a.accountId)
        .map((r) => ({
          id: r.id,
          date: isoDay(r.date),
          amount: Number(r.amount.toString()).toFixed(2),
          descriptions: [r.description, r.originalDescription ?? ''],
        })),
      echoed
    )
    if (echoOf) {
      echoed.add(echoOf)
      settled.add(a)
    }
  }

  takeSameDay(containsText)
  takeSameDay((_, r) => r.plaidTransactionId === null && isPlaidRow(r))

  const gone = stored.filter((r) => r.isPending && r.importBatchId === null && isGone(r))
  const pairs = open()
    .flatMap((a) =>
      gone.flatMap((row) => {
        const gap = dayNumber(a.txn.date) - dayNumber(isoDay(row.date))
        const close = gap >= 0 && gap <= PENDING_MATCH_DAYS
        return close &&
          row.accountId === a.accountId &&
          cents(row.amount) === amountOf(a) &&
          namesSameMerchant(a.txn, row)
          ? [{ a, row, gap }]
          : []
      })
    )
    .sort((x, y) => x.gap - y.gap)
  for (const { a, row } of pairs) {
    if (!settled.has(a) && !used.has(row.id)) take(a, row)
  }

  return added.flatMap((a) => {
    const action = actions.get(a)
    if (action) return [action]
    return settled.has(a) ? [] : [{ kind: 'create' as const, added: a }]
  })
}

/**
 * The added transactions to categorise, split as splitModifiedForCategorising
 * splits modified ones. A `link` row only takes the Plaid id, so it is never
 * asked for: a bank connected again does not send its history to the AI.
 */
export function splitAddedForCategorising(actions: readonly AddedAction[]): {
  fill: AddedRow[]
  ruleOnly: AddedRow[]
} {
  const { fill, ruleOnly } = splitModifiedForCategorising(
    actions.flatMap((a) => {
      if (a.kind === 'link') return []
      const { categoryId, categorySource } =
        a.kind === 'post' ? a.row : { categoryId: null, categorySource: null }
      return [{ added: a.added, categoryId, categorySource }]
    })
  )
  return { fill: fill.map((r) => r.added), ruleOnly: ruleOnly.map((r) => r.added) }
}

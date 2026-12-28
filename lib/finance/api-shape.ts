import type { CategoryType } from '@prisma/client'
import type { TransactionFilters } from '@/types/finance'
import { isCalendarDay } from './calendar-day'

/**
 * Response shaping for the finance API. Pure, pinned by
 * tests/unit/finance-api-read.spec.ts.
 *
 * Bank text travels only under the names `description` and `merchantName`, so
 * the MCP gateway can label exactly those fields as data from the bank.
 */

export interface ApiTransaction {
  id: string
  /** YYYY-MM-DD */
  date: string
  /** Signed, in the account's currency: money out negative. */
  amount: number
  currency: string
  /** Signed, in CAD. */
  amountCad: number
  accountId: string
  accountName: string | null
  categoryId: string | null
  categoryName: string | null
  categoryType: CategoryType | null
  isTransfer: boolean
  isExcluded: boolean
  isPending: boolean
  /** No category and not a transfer: waiting in the review queue. */
  needsReview: boolean
  notes: string | null
  /** Bank text: the merchant as the ledger shows it (what MERCHANT rules match). */
  merchantName: string
  /** Bank text: the original statement line (what STATEMENT rules match). */
  description: string
}

/** A transaction as listTransactions returns it (serialised). */
export interface LedgerTransaction {
  id: string
  date: string | Date
  amount: number | string | { toString(): string }
  accountId: string
  description: string
  originalDescription: string | null
  categoryId: string | null
  isTransfer: boolean
  isExcluded: boolean
  isPending: boolean
  notes: string | null
  account?: { name: string; currency: string } | null
  category?: { name: string; type: CategoryType } | null
}

const isoDay = (d: string | Date) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100

export function toApiTransaction(
  t: LedgerTransaction,
  toCad: (accountId: string, amount: number, when: Date | string) => number
): ApiTransaction {
  const amount = Number(t.amount)
  return {
    id: t.id,
    date: isoDay(t.date),
    amount,
    currency: t.account?.currency ?? 'CAD',
    amountCad: round2(toCad(t.accountId, amount, t.date)),
    accountId: t.accountId,
    accountName: t.account?.name ?? null,
    categoryId: t.categoryId,
    categoryName: t.category?.name ?? null,
    categoryType: t.category?.type ?? null,
    isTransfer: t.isTransfer,
    isExcluded: t.isExcluded,
    isPending: t.isPending,
    needsReview: t.categoryId === null && !t.isTransfer,
    notes: t.notes,
    merchantName: t.description,
    description: t.originalDescription || t.description,
  }
}

/** Keyset cursor over (date desc, id desc): opaque to the caller. */
export function encodeCursor(row: { date: string | Date; id: string }): string {
  return Buffer.from(JSON.stringify([isoDay(row.date), row.id]), 'utf8').toString('base64url')
}

export function decodeCursor(cursor: string): { date: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      isCalendarDay(parsed[0]) &&
      typeof parsed[1] === 'string' &&
      parsed[1].length > 0 &&
      parsed[1].length <= 64
    ) {
      return { date: parsed[0], id: parsed[1] }
    }
  } catch {
    // fall through
  }
  return null
}

/**
 * One page from `limit + 1` fetched rows: the extra row only says another
 * page exists, and the cursor points at the last row returned.
 */
export function page<T extends { date: string | Date; id: string }>(
  rows: T[],
  limit: number
): { rows: T[]; nextCursor: string | null } {
  if (rows.length <= limit) return { rows, nextCursor: null }
  const kept = rows.slice(0, limit)
  return { rows: kept, nextCursor: encodeCursor(kept[kept.length - 1]!) }
}

/** The list_transactions filter names, as GET /api/finance/transactions and bulk_recategorize take them. */
export interface ApiTransactionFilter {
  month?: string
  from?: string
  to?: string
  accountId?: string
  categoryId?: string
  merchant?: string
  q?: string
  minAmount?: number
  maxAmount?: number
  needsReview?: boolean
}

/**
 * The ledger filters for a list_transactions filter. One mapping for the list
 * and the bulk recategorise, so a filter selects the same rows in both.
 * `needsReview: true` is the review queue's rule: no category, not a
 * transfer, not hidden.
 */
export function toTransactionFilters(f: ApiTransactionFilter): TransactionFilters {
  return {
    month: f.month,
    from: f.from,
    to: f.to,
    accountId: f.accountId,
    categoryId: f.categoryId,
    merchant: f.merchant,
    q: f.q,
    minAmount: f.minAmount,
    maxAmount: f.maxAmount,
    ...(f.needsReview ? { uncategorizedOnly: true, hiddenFilter: 'exclude' as const } : {}),
  }
}

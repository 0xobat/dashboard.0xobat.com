import type { AccountRole } from '@prisma/client'

/**
 * Which linked accounts keep their Plaid transactions. Pure, pinned by
 * tests/unit/plaid-ledger.spec.ts.
 *
 * Cash flow accounts (chequing, cards) always do. Savings and investment
 * accounts are linked with tracksCashflow off, yet Reports counts money
 * arriving in them as saved or invested (lib/finance/saving.ts), so an
 * account whose role is SAVINGS or INVESTMENT keeps its rows too. Without
 * them a transfer into savings would show as nothing saved.
 */
export interface LedgerAccount {
  tracksCashflow: boolean
  role: AccountRole
}

export function keepsPlaidTransactions(a: LedgerAccount): boolean {
  return a.tracksCashflow || a.role !== 'SPENDING'
}

/**
 * True when an edit starts keeping an account's rows. Past syncs skipped
 * them, so the Item's cursor is reset and the next sync delivers its history
 * again (rows already stored are kept, see lib/plaid/sync.ts).
 */
export function startsKeepingTransactions(before: LedgerAccount, after: LedgerAccount): boolean {
  return !keepsPlaidTransactions(before) && keepsPlaidTransactions(after)
}

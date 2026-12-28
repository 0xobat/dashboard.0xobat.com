import type { AccountType } from '@prisma/client'
import { isLiability } from './account-types'

/**
 * Pure helpers for adding account balances across currencies. Balances are
 * stored in each account's own currency; every total shown in the base
 * currency must convert each balance first, the way getNetWorthHistory does.
 * Pinned by tests/unit/account-totals.spec.ts.
 */

/** A snapshot as getNetWorthHistory returns it: `baseBalance` is already converted. */
export interface BaseSnapshot {
  baseBalance: number
  account: { type: AccountType }
}

/** Sum of base-currency snapshot balances of the given account types. */
export function sumSnapshotsInBase(snapshots: BaseSnapshot[], types: AccountType[]): number {
  return snapshots
    .filter((s) => types.includes(s.account.type))
    .reduce((sum, s) => sum + (Number.isFinite(s.baseBalance) ? s.baseBalance : 0), 0)
}

/** Assets and debts in the base currency, for balances in each account's own. */
export function balanceTotals(
  entries: readonly { type: AccountType; balance: number; baseRate: number | null | undefined }[]
): { assets: number; debts: number } {
  let assets = 0
  let debts = 0
  for (const e of entries) {
    const base = toBase(e.balance, e.baseRate)
    if (isLiability(e.type)) debts += base
    else assets += base
  }
  return { assets, debts }
}

/**
 * A balance in the account's currency converted with its base rate (base units
 * per one unit of the account's currency). A missing rate means no conversion
 * was possible, so the amount is used as-is, matching convertWithRates.
 */
export function toBase(amount: number, baseRate: number | null | undefined): number {
  const rate = baseRate != null && Number.isFinite(baseRate) && baseRate > 0 ? baseRate : 1
  return amount * rate
}

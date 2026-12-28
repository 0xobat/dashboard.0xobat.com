/**
 * Writing Plaid balances to plaid_accounts. The one sync (lib/plaid/sync.ts,
 * `syncItem`) reads them from /accounts/get and writes them here, then saves
 * each linked account's balance for the day (`dailyBalanceRows`), which the
 * month close reads.
 *
 * No Prisma client import, pinned by tests/unit/plaid-balances.spec.ts.
 */

import type { AccountType } from '@prisma/client'
import { plaidBalanceForAccount } from '@/lib/finance/account-types'
import { dayInZone } from '@/lib/finance/weekly-allowance'

export interface PlaidBalanceAccount {
  account_id: string
  balances: {
    current: number | null
    available: number | null
    limit: number | null
    iso_currency_code?: string | null
  }
}

type UpdateTime = { last_successful_update?: string | null } | null

/**
 * When Plaid last got data from the bank (/item/get), which is how old the
 * balances /accounts/get returns are. Plaid can stop getting updates without
 * an error and still answer with what it has, so the time of the call says
 * nothing about the balance. `now` for an Item it has not updated yet: its
 * balances were read when it was connected.
 */
export function bankUpdatedAt(
  status: { transactions?: UpdateTime; investments?: UpdateTime } | null | undefined,
  now: Date
): Date {
  const raw =
    status?.transactions?.last_successful_update ?? status?.investments?.last_successful_update
  const at = raw ? new Date(raw) : now
  return Number.isNaN(at.getTime()) || at > now ? now : at
}

interface BalanceWriter {
  plaidAccount: {
    updateMany(args: {
      where: { plaidAccountId: string; plaidItemId: string }
      data: {
        balanceCurrent: number | null
        balanceAvailable: number | null
        balanceLimit: number | null
        balanceLastUpdated: Date
        isoCurrencyCode: string | undefined
      }
    }): PromiseLike<{ count: number }>
  }
}

/**
 * Writes each account's balances, dated `asOf` (bankUpdatedAt). Returns the
 * number of rows written, not accounts returned.
 */
export async function writeBalances(
  db: BalanceWriter,
  plaidItemId: string,
  accounts: PlaidBalanceAccount[],
  asOf = new Date()
): Promise<number> {
  let updated = 0
  for (const account of accounts) {
    const { count } = await db.plaidAccount.updateMany({
      where: { plaidAccountId: account.account_id, plaidItemId },
      data: {
        balanceCurrent: account.balances.current,
        balanceAvailable: account.balances.available,
        balanceLimit: account.balances.limit,
        balanceLastUpdated: asOf,
        isoCurrencyCode: account.balances.iso_currency_code ?? undefined,
      },
    })
    updated += count
  }
  return updated
}

export interface DailyBalanceInput {
  accountId: string
  accountType: AccountType
  plaidType: string
  current: number | null
  /** When the bank reported the balance; `capturedAt` when left out. */
  asOf?: Date | null
}

/** Links of one account whose balances are further apart than this do not add up to a day's balance. */
const MAX_SPREAD_MS = 36 * 60 * 60 * 1000

export interface DailyBalanceRow {
  accountId: string
  /** YYYY-MM-DD in the account owner's time zone. */
  day: string
  balance: number
}

/**
 * One balance per account for the day its bank reported it, read in its
 * owner's time zone (`timeZoneOf`, by account id), in
 * the app's convention (liabilities as the amount owed, plaidBalanceForAccount).
 * Several Plaid accounts linked to one account are summed, on the newest of
 * their days, and skipped while one is well behind the others; a Plaid account
 * with no current balance is left out, and an account with none is skipped
 * rather than saved as zero. Rounded to cents.
 */
export function dailyBalanceRows(
  accounts: DailyBalanceInput[],
  capturedAt: Date,
  timeZoneOf: (accountId: string) => string
): DailyBalanceRow[] {
  const totals = new Map<string, { total: number; oldest: number; newest: number }>()
  for (const a of accounts) {
    if (a.current == null) continue
    const value = plaidBalanceForAccount(a.accountType, a.plaidType, a.current)
    if (!Number.isFinite(value)) continue
    const at = (a.asOf ?? capturedAt).getTime()
    const t = totals.get(a.accountId) ?? { total: 0, oldest: at, newest: at }
    totals.set(a.accountId, {
      total: t.total + value,
      oldest: Math.min(t.oldest, at),
      newest: Math.max(t.newest, at),
    })
  }
  return [...totals]
    .filter(([, t]) => t.newest - t.oldest <= MAX_SPREAD_MS)
    .map(([accountId, t]) => ({
      accountId,
      day: dayInZone(new Date(t.newest), timeZoneOf(accountId)),
      balance: Math.round(t.total * 100) / 100,
    }))
}

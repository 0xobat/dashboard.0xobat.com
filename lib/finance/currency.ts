/**
 * Currency arithmetic. Pure, pinned by tests/unit/base-currency.spec.ts; the
 * rates themselves come from lib/finance/fx-rates.ts.
 */

/** The dashboard's base display currency */
export const BASE_CURRENCY = 'CAD'

/**
 * Currencies an account made by hand can be in: the base, and the ones offered
 * of those the Bank of Canada publishes a daily CAD rate for (fx-rates.ts
 * fetches any FX<code>CAD series). A bank-linked account keeps its bank's own.
 */
export const ACCOUNT_CURRENCIES = ['CAD', 'USD', 'EUR', 'GBP'] as const
export type AccountCurrency = (typeof ACCOUNT_CURRENCIES)[number]

/** Base units (CAD) for one unit of a currency, in one month. */
export interface MonthRate {
  /** YYYY-MM */
  month: string
  rate: number
}

/** Month rates per currency, oldest first. BASE_CURRENCY is never listed. */
export type FxRates = Readonly<Record<string, readonly MonthRate[]>>

/** What stands behind a currency's rate, for the notices and the finance API. */
export interface FxStatus {
  currency: string
  /** Day of the latest rate, YYYY-MM-DD, or null when none is stored. */
  rateDate: string | null
  /** The rates have not been confirmed lately, or there are none. */
  stale: boolean
}

/**
 * Base units per one unit of `currency`. A past month uses its own rate (its
 * last business day); without a month, or for one with no rate yet, the last
 * rate before it. A month older than every stored rate uses the first one.
 * Null when the currency has no rate at all.
 */
export function rateToBase(rates: FxRates, currency: string, month?: string | null): number | null {
  if (currency === BASE_CURRENCY) return 1
  const months = rates[currency]
  if (!months || months.length === 0) return null
  if (!month) return months[months.length - 1]!.rate
  for (let i = months.length - 1; i >= 0; i--) {
    if (months[i]!.month <= month) return months[i]!.rate
  }
  return months[0]!.rate
}

/** Converts at `month`'s rate, or the latest when omitted. Without a rate the amount stays as it is. */
export function convertWithRates(
  amount: number,
  from: string,
  to: string,
  rates: FxRates,
  month?: string | null
): number {
  if (from === to) return amount
  const fromRate = rateToBase(rates, from, month)
  const toRate = rateToBase(rates, to, month)
  if (!fromRate || !toRate) return amount
  return (amount * fromRate) / toRate
}

/** The YYYY-MM of a stored calendar day (UTC midnight), an ISO day or a month. */
function monthKey(when: Date | string | null | undefined): string | null {
  if (!when) return null
  return (when instanceof Date ? when.toISOString() : when).slice(0, 7)
}

/** Converts an account's amount to BASE_CURRENCY at the rate for `when`, or the latest without it. */
export type BaseAmount = (
  accountId: string,
  amount: number | { toString(): string },
  when?: Date | string | null
) => number

/**
 * Converts one transaction amount to BASE_CURRENCY by its account's currency,
 * the way toSavingRows does, for code that sums ledger rows across accounts.
 * An unknown account or a missing currency counts as BASE_CURRENCY. Pass the
 * row's date: money already spent keeps the rate of its month.
 */
export function baseAmountConverter(
  accounts: readonly { id: string; currency: string | null }[],
  rates: FxRates
): BaseAmount {
  const currencyOf = new Map(accounts.map((a) => [a.id, a.currency ?? BASE_CURRENCY]))
  return (accountId, amount, when) =>
    convertWithRates(
      Number(amount),
      currencyOf.get(accountId) ?? BASE_CURRENCY,
      BASE_CURRENCY,
      rates,
      monthKey(when)
    )
}

/** What to tell the owner about stale or missing rates; null when all are fresh. */
export function fxNotice(status: readonly FxStatus[]): string | null {
  const lines = status
    .filter((s) => s.stale)
    .map((s) => {
      if (!s.rateDate)
        return `No exchange rate for ${s.currency} yet, so its amounts are counted without converting them.`
      const day = new Date(`${s.rateDate}T00:00:00Z`).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      })
      return `${s.currency} amounts use the exchange rate from ${day}. A newer one could not be loaded.`
    })
  return lines.length > 0 ? lines.join(' ') : null
}

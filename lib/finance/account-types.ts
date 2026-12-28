import { AccountType } from '@prisma/client'

/**
 * Account types whose balances are liabilities. Their snapshot balances are
 * stored positive and negated wherever net worth is totaled — keep every
 * total in sync by using this helper instead of comparing against 'DEBT'.
 */
export function isLiability(type: AccountType): boolean {
  return type === 'DEBT' || type === 'CREDIT_CARD'
}

/**
 * A Plaid balance in the app's convention. Plaid reports what a credit or
 * loan account owes as a positive balance, which is already how liabilities
 * are stored. A liability Plaid files under another type (a Wealthsimple line
 * of credit is an "investment" account) has no stable sign: until November
 * 2026 Plaid sent it negative, from the holder's side, and then started
 * sending the same debt positive. Negating it turned that into a negative
 * amount owed, so it is read as the size of the debt whichever sign arrives.
 */
export function plaidBalanceIsFlipped(
  accountType: AccountType,
  plaidType: string | null | undefined
): boolean {
  return isLiability(accountType) && plaidType !== 'credit' && plaidType !== 'loan'
}

export function plaidBalanceForAccount(
  accountType: AccountType,
  plaidType: string | null | undefined,
  balance: number
): number {
  return plaidBalanceIsFlipped(accountType, plaidType) ? Math.abs(balance) : balance
}

/**
 * Whether an account counts in a month's net worth. A closed account keeps
 * its history but counts in no month after the one it closed in.
 */
export function isOpenInMonth(
  closedAt: Date | string | null | undefined,
  month: string // YYYY-MM
): boolean {
  if (!closedAt) return true
  const closed = typeof closedAt === 'string' ? closedAt : closedAt.toISOString()
  return month <= closed.slice(0, 7)
}

/**
 * Curated subtype vocabulary per account type, offered as a strict select
 * in the settings UI so manual edits can't drift. It covers the values the
 * Plaid mapping commonly writes (actions/finance/plaid.ts and
 * app/api/plaid/exchange-token/route.ts) plus Canadian account kinds, but
 * is NOT exhaustive: Plaid passes raw subtypes through for non-checking
 * accounts (e.g. 'cd', 'money market', 'gic', '401k'), and those off-list
 * values stay editable via the settings page's legacy-value injection.
 * Display metadata only: runway counts the accounts flagged countsAsRunway.
 */
export const SUBTYPE_OPTIONS: Record<AccountType, string[]> = {
  CASH: ['checking', 'savings', 'hisa', 'emergency'],
  CREDIT_CARD: ['credit-card'],
  INVESTMENT: ['tfsa', 'rrsp', 'fhsa', 'resp', 'lira', 'brokerage', 'crypto exchange', 'emergency'],
  DEBT: ['loan', 'mortgage', 'line of credit', 'student', 'auto'],
  OTHER: [],
}

/** How a stored subtype reads on screen. Anything off this list shows as stored. */
const SUBTYPE_LABELS: Record<string, string> = {
  checking: 'Chequing',
  savings: 'Savings',
  hisa: 'High-interest savings',
  emergency: 'Emergency fund',
  'credit-card': 'Credit card',
  tfsa: 'TFSA',
  rrsp: 'RRSP',
  fhsa: 'FHSA',
  resp: 'RESP',
  lira: 'LIRA',
  brokerage: 'Brokerage',
  'crypto exchange': 'Crypto exchange',
  loan: 'Loan',
  mortgage: 'Mortgage',
  'line of credit': 'Line of credit',
  student: 'Student loan',
  auto: 'Car loan',
}

export function subtypeLabel(subtype: string): string {
  return SUBTYPE_LABELS[subtype] ?? subtype
}

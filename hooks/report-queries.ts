/**
 * Query keys of the figures built from transactions and balances. A mutation
 * that changes either invalidates the matching list below, so a mounted panel,
 * or one reopened within its fresh time, never keeps figures from before the
 * change. Pinned by tests/unit/report-queries.spec.ts.
 */
export const CASHFLOW_KEY = 'cashflow'
export const SAVING_INVESTING_KEY = 'saving-investing'
/** Personal runway: its fixed costs and guardrails read transactions too. */
export const PERSONAL_RUNWAY_KEY = 'personal-runway'
/** Home's left to spend this week: flexible spending, so every change can move it. */
export const WEEKLY_ALLOWANCE_KEY = 'weekly-allowance'
export const BUDGET_KEY = 'budget'
/** Goals: balances, and what a linked budget line has moved. */
export const GOALS_KEY = 'goals'
/** Recurring: whether each bill is paid, and the detector's suggestions. */
export const RECURRING_KEY = 'recurring'
export const MONTHLY_REVIEW_KEY = 'monthly-review'

/** Everything a transaction change can move: the lists and every figure built from them. */
export const TRANSACTION_KEYS = [
  'transactions',
  'uncategorized-count',
  'cashflow-summary',
  'category-breakdown',
  'savings-rate',
  CASHFLOW_KEY,
  SAVING_INVESTING_KEY,
  PERSONAL_RUNWAY_KEY,
  WEEKLY_ALLOWANCE_KEY,
  BUDGET_KEY,
  GOALS_KEY,
  RECURRING_KEY,
  MONTHLY_REVIEW_KEY,
] as const

/** Everything an account balance, live or month-end, can move. */
export const BALANCE_KEYS = [
  'accounts',
  'nw-history',
  // Investment growth is measured between month-end balances.
  SAVING_INVESTING_KEY,
  PERSONAL_RUNWAY_KEY,
  GOALS_KEY,
  MONTHLY_REVIEW_KEY,
] as const

/** Everything: a category, account, rule or import change can move any figure and any picker. */
export const LEDGER_KEYS: readonly string[] = [
  ...new Set<string>(['categories', 'plaid-items', ...TRANSACTION_KEYS, ...BALANCE_KEYS]),
]

interface Invalidator {
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => unknown
}

/** Resolves once the screens in view have their new figures. */
function invalidate(client: Invalidator, keys: readonly string[]): Promise<unknown> {
  return Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })))
}

/** After a transaction is recategorised, excluded, or marked a transfer. */
export const invalidateTransactions = (client: Invalidator) => invalidate(client, TRANSACTION_KEYS)

/** After month-end balances are saved, by hand or by closing a month. */
export const invalidateBalances = (client: Invalidator) => invalidate(client, BALANCE_KEYS)

/** After a sync, or a change in Settings. */
export const invalidateLedger = (client: Invalidator) => invalidate(client, LEDGER_KEYS)

/**
 * Why personal runway has no answer yet, and the one next action for each
 * cause. Pure, so the Runway screen and the Home card say the same thing;
 * pinned by tests/unit/personal-runway.spec.ts.
 */

export type RunwayBlocker = 'no-transactions' | 'no-fixed-costs' | 'no-accounts' | 'no-balances'

export interface RunwayBlockerInput {
  /** Any counted transaction in the last 3 finished months. */
  hasCompleteMonth: boolean
  /** Average monthly fixed costs over those months; 0 when there are none. */
  avgFixed: number
  /** The balance of each account marked as runway; null where there is none yet. */
  flagged: readonly (number | null)[]
}

/** The first thing missing, in the order a new hub fills in; null when runway has an answer. */
export function runwayBlocker(input: RunwayBlockerInput): RunwayBlocker | null {
  if (input.avgFixed <= 0) return input.hasCompleteMonth ? 'no-fixed-costs' : 'no-transactions'
  if (input.flagged.length === 0) return 'no-accounts'
  if (input.flagged.every((b) => b === null)) return 'no-balances'
  return null
}

export const RUNWAY_BLOCKERS: Record<
  RunwayBlocker,
  {
    /** One line, for the Home card and the guardrail row. */
    short: string
    description: string
    action: string
    /** A route, or an anchor on the Runway screen. */
    href: string
  }
> = {
  'no-transactions': {
    short: 'Needs one finished month of transactions',
    description:
      'Runway divides by your fixed costs over the last 3 finished months, and there are no transactions in them yet. It fills in after your first full month, or sooner if you import older transactions.',
    action: 'Import transactions',
    href: '/settings/import',
  },
  'no-fixed-costs': {
    short: 'No spending in a Fixed category yet',
    description:
      'None of your spending in the last 3 finished months is in a Fixed category, so runway has no costs to divide by. Give your regular bills the Fixed budget bucket.',
    action: 'Edit categories',
    href: '/settings/categories',
  },
  'no-accounts': {
    short: 'Choose the accounts that count as runway',
    description: 'Mark the accounts that count as runway below.',
    action: 'Choose runway accounts',
    href: '#runway-accounts',
  },
  'no-balances': {
    short: 'Runway accounts have no balance yet',
    description:
      'None of your runway accounts has a balance yet, so there is nothing to divide. Enter them under Accounts, in Month-end balances.',
    action: 'Enter balances',
    href: '/accounts',
  },
}

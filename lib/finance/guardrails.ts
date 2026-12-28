import type { AccountType } from '@prisma/client'

/**
 * Personal runway and its guardrails (spec section 7). Pure,
 * pinned by tests/unit/guardrails.spec.ts.
 */

export interface PersonalRunwayInput {
  /** Sum of accounts with countsAsRunway; null when no account is flagged. */
  runwayCash: number | null
  /** Fixed-cost magnitudes (positive) for the last 3 complete months. */
  fixedByMonth: number[]
}

export interface PersonalRunway {
  /** Null when there are no fixed costs to divide by, or no account counts as runway. */
  months: number | null
  avgFixed: number
}

export interface GuardrailSettings {
  minRunwayMonths: number
  minChequingMonths: number
  requireZeroCredit: boolean
}

export interface GuardrailInput {
  runwayMonths: number | null
  /** Null when no chequing account is found. */
  chequingBalance: number | null
  avgFixed: number
  /** Line of credit balance owed, positive. Null when a debt account's balance is unknown. */
  creditBalance: number | null
  settings: GuardrailSettings
}

export type GuardrailKey = 'runway' | 'chequing' | 'credit'

export interface Guardrail {
  key: GuardrailKey
  label: string
  /** Null when the check has no answer yet (no fixed costs, no chequing account). */
  pass: boolean | null
  value: number | null
  /** Months for runway, dollars for chequing and credit. */
  threshold: number
}

export const DEFAULT_GUARDRAIL_SETTINGS: GuardrailSettings = {
  minRunwayMonths: 6,
  minChequingMonths: 1,
  requireZeroCredit: true,
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function personalRunway({ runwayCash, fixedByMonth }: PersonalRunwayInput): PersonalRunway {
  const avgFixed =
    fixedByMonth.length === 0
      ? 0
      : round2(fixedByMonth.reduce((s, v) => s + v, 0) / fixedByMonth.length)
  return { months: avgFixed > 0 && runwayCash !== null ? runwayCash / avgFixed : null, avgFixed }
}

/** Chequing: a cash account whose subtype or name says chequing (or checking). */
export function isChequingAccount(a: {
  type: AccountType
  subtype: string | null
  name: string
}): boolean {
  if (a.type !== 'CASH') return false
  return /cheq|check/i.test(`${a.subtype ?? ''} ${a.name}`)
}

/**
 * Total owed across debt accounts. One account with no live balance or
 * snapshot makes the total unknown (null), never zero; no debt accounts owe 0.
 */
export function debtOwed(balances: readonly (number | null)[]): number | null {
  if (balances.some((b) => b === null)) return null
  return round2(balances.reduce<number>((s, b) => s + (b ?? 0), 0))
}

const plural = (n: number) => (n === 1 ? 'month' : 'months')

export function guardrails(input: GuardrailInput): Guardrail[] {
  const { runwayMonths, chequingBalance, avgFixed, creditBalance, settings } = input
  const chequingThreshold = round2(settings.minChequingMonths * avgFixed)

  const out: Guardrail[] = [
    {
      key: 'runway',
      label: `Runway of at least ${settings.minRunwayMonths} ${plural(settings.minRunwayMonths)} of fixed costs`,
      pass: runwayMonths === null ? null : runwayMonths >= settings.minRunwayMonths,
      value: runwayMonths,
      threshold: settings.minRunwayMonths,
    },
    {
      key: 'chequing',
      label: `Chequing covers ${settings.minChequingMonths} ${plural(settings.minChequingMonths)} of fixed costs`,
      pass: chequingBalance === null || avgFixed <= 0 ? null : chequingBalance >= chequingThreshold,
      value: chequingBalance,
      threshold: chequingThreshold,
    },
  ]

  if (settings.requireZeroCredit) {
    out.push({
      key: 'credit',
      label: 'Line of credit paid off',
      pass: creditBalance === null ? null : round2(creditBalance) <= 0,
      value: creditBalance,
      threshold: 0,
    })
  }
  return out
}

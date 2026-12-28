import type { AmountOp } from '@prisma/client'
import { paramsHash } from './dry-run'

/**
 * Pure rule helpers shared by create, update and the dry-run gate. Pinned by
 * tests/unit/rule-conditions.spec.ts.
 */

const AMOUNT_RE = /^-?\d+(\.\d{1,2})?$/

export type AmountConditionChange =
  /** Nothing about the amount condition changes. */
  | { ok: true; change: null }
  /** The condition after the write: an operator and a decimal string, or both null to clear it. */
  | { ok: true; change: { amountOp: AmountOp | null; amountValue: string | null } }
  | { ok: false; error: string }

/**
 * The amount condition a write leaves on a rule. Fields left out keep the
 * stored value, so `{ amountValue }` alone changes the amount under the saved
 * operator and `{ amountOp }` alone keeps the saved amount. `amountOp: null`
 * clears the condition. A half that has nothing stored to pair with is a
 * readable error, never a silent no-op.
 */
export function resolveAmountCondition(
  stored: { amountOp: AmountOp | null; amountValue: { toString(): string } | null } | null,
  input: { amountOp?: AmountOp | null; amountValue?: string | number | null }
): AmountConditionChange {
  const { amountOp, amountValue } = input
  if (amountOp === undefined && amountValue === undefined) return { ok: true, change: null }

  if (amountOp === null) {
    if (amountValue !== undefined && amountValue !== null) {
      return {
        ok: false,
        error: 'amountValue needs an amountOp; send amountOp: null alone to remove the amount',
      }
    }
    return { ok: true, change: { amountOp: null, amountValue: null } }
  }

  if (amountValue === null) {
    return {
      ok: false,
      error: 'To remove the amount condition send amountOp: null; amountValue alone cannot be null',
    }
  }

  const op = amountOp ?? stored?.amountOp ?? null
  if (op === null) {
    return { ok: false, error: 'amountValue needs an amountOp (EQ, GT or LT)' }
  }

  const rawInput =
    amountValue !== undefined
      ? String(amountValue)
      : stored?.amountValue != null
        ? stored.amountValue.toString()
        : null
  if (rawInput === null) {
    return { ok: false, error: 'amountOp needs an amountValue, such as -50 or 120.00' }
  }
  const raw = rawInput.replace(/[$,\s]/g, '')
  if (!AMOUNT_RE.test(raw)) {
    return { ok: false, error: 'Enter an amount such as -50 or 120.00' }
  }
  return { ok: true, change: { amountOp: op, amountValue: raw } }
}

/** The stored fields a rule's "apply to past" plan depends on. */
export interface RuleState {
  pattern: string
  field: string
  matchType: string
  amountOp: string | null
  amountValue: { toString(): string } | null
  accountId: string | null
  categoryId: string
  priority: number
  isActive: boolean
  updatedAt: Date
}

/**
 * A hash of the rule as stored, bound into an update's dry-run id: editing the
 * rule anywhere between the dry run and the real call changes it, so the old
 * preview is refused instead of applying a different match set or category.
 */
export function ruleStateFingerprint(rule: RuleState): string {
  return paramsHash({
    pattern: rule.pattern,
    field: rule.field,
    matchType: rule.matchType,
    amountOp: rule.amountOp,
    amountValue: rule.amountValue === null ? null : rule.amountValue.toString(),
    accountId: rule.accountId,
    categoryId: rule.categoryId,
    priority: rule.priority,
    isActive: rule.isActive,
    updatedAt: rule.updatedAt.toISOString(),
  })
}

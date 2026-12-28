import { Prisma } from '@prisma/client'
import type { AmountOp, RuleField, RuleMatchType } from '@prisma/client'
import { normaliseName } from './normalise'

/** The part of a categorisation rule the import matcher needs. */
export interface MatchableRule {
  id?: string
  pattern: string
  field: RuleField
  matchType: RuleMatchType
  amountOp: AmountOp | null
  amountValue: Prisma.Decimal | null
  accountId: string | null
  categoryId: string
  priority: number
}

export interface MatchableRow {
  accountId: string
  amount: Prisma.Decimal
  description: string
  originalDescription: string
}

/** Longest text a rule is ever matched against; bank descriptions are far shorter. */
export const MAX_MATCH_TEXT = 300

/** `normaliseName` plus accent folding, so `Café` matches `cafe`. */
const fold = (s: string) => normaliseName(s.normalize('NFD').replace(/\p{M}/gu, ''))

/**
 * True when the rule matches the row. Text compares after `normaliseName` and
 * accent folding on both sides (so case, accents, punctuation and emoji never
 * matter); MERCHANT reads the
 * description, STATEMENT the original statement text. The amount condition
 * compares the row's signed amount with `amountValue`.
 */
export function matchRule(rule: MatchableRule, row: MatchableRow): boolean {
  if (rule.accountId && rule.accountId !== row.accountId) return false
  if (rule.amountOp && rule.amountValue) {
    const cmp = row.amount.comparedTo(rule.amountValue)
    if (rule.amountOp === 'EQ' && cmp !== 0) return false
    if (rule.amountOp === 'GT' && cmp <= 0) return false
    if (rule.amountOp === 'LT' && cmp >= 0) return false
  }
  const raw = (rule.field === 'STATEMENT' ? row.originalDescription : row.description).slice(
    0,
    MAX_MATCH_TEXT
  )
  // Regex rules are retired: a JavaScript regex can backtrack catastrophically,
  // and rules run server-side over every transaction (and can be written
  // by an agent). No rule in use was a regex. They never match.
  if (rule.matchType === 'REGEX') return false
  const text = fold(raw)
  const pattern = fold(rule.pattern)
  if (!pattern) return false
  if (rule.matchType === 'EXACT') return text === pattern
  return text.includes(pattern)
}

/** The part of a rule that decides which rows it matches. */
export type RuleConditionFields = Pick<
  MatchableRule,
  'pattern' | 'field' | 'matchType' | 'amountOp' | 'amountValue' | 'accountId'
>

/**
 * Equal for two rules that match exactly the same rows: same text as
 * `matchRule` compares it, and same field, match type, amount and account.
 */
export function ruleConditionKey(r: RuleConditionFields): string {
  const amount = r.amountOp && r.amountValue ? [r.amountOp, r.amountValue.toFixed(2)] : null
  return JSON.stringify([fold(r.pattern), r.field, r.matchType, amount, r.accountId || null])
}

type Conditions = Pick<MatchableRule, 'amountOp' | 'amountValue' | 'accountId'>

/** How many of the optional conditions (amount, account) a rule sets. */
const conditionCount = (r: Conditions) =>
  (r.amountOp && r.amountValue ? 1 : 0) + (r.accountId ? 1 : 0)

/** True when every amount `a` accepts, `b` accepts too. */
function amountWithin(a: Conditions, b: Conditions): boolean {
  if (!b.amountOp || !b.amountValue) return true
  if (!a.amountOp || !a.amountValue) return false
  const cmp = a.amountValue.comparedTo(b.amountValue)
  if (a.amountOp === b.amountOp) {
    return b.amountOp === 'EQ' ? cmp === 0 : b.amountOp === 'GT' ? cmp >= 0 : cmp <= 0
  }
  if (a.amountOp !== 'EQ') return false
  return b.amountOp === 'GT' ? cmp > 0 : cmp < 0
}

/** True when `b` asks for no account, or for the same one, and `a`'s amounts fit in `b`'s. */
const conditionsWithin = (a: Conditions, b: Conditions) =>
  (!b.accountId || a.accountId === b.accountId) && amountWithin(a, b)

/**
 * Whether `a` is the exception to `b`: the same text with a tighter amount or
 * account, or with the same ones and "Exactly" against "Contains".
 */
function isNarrower(a: RuleConditionFields, b: RuleConditionFields): boolean {
  if (!conditionsWithin(a, b) || fold(a.pattern) !== fold(b.pattern)) return false
  if (!conditionsWithin(b, a)) return true
  return a.matchType === 'EXACT' && b.matchType === 'CONTAINS'
}

/**
 * The priority of a new rule when none is given: above every existing rule, so
 * a newly stated preference wins. A narrower rule on the same text still goes
 * first, whatever its priority (firstMatchingRule).
 */
export function defaultRulePriority(existing: readonly { priority: number }[]): number {
  return Math.max(0, ...existing.map((r) => r.priority)) + 10
}

/**
 * The rule that files the row, or null: the highest priority one that matches
 * (on equal priority, the one with more conditions), unless a narrower rule on
 * the same text matches too. "Rent when it is exactly 850" goes before the
 * plain rule on that text at any priority, or it would never apply.
 */
export function firstMatchingRule<R extends MatchableRule>(
  rules: readonly R[],
  row: MatchableRow
): R | null {
  const matches = rules
    .filter((r) => matchRule(r, row))
    .sort((a, b) => b.priority - a.priority || conditionCount(b) - conditionCount(a))
  let rule = matches[0]
  let narrower = rule
  while (narrower) {
    rule = narrower
    narrower = matches.find((r) => isNarrower(r, rule!))
  }
  return rule ?? null
}

// ---------------------------------------------------------------------------
// Monarch rules (monarch-connector/rules.json)
// ---------------------------------------------------------------------------

export interface MonarchRule {
  id: string
  criteria: {
    merchant_names?: string[] | null
    merchant_names_legacy?: string[] | null
    original_statement_values?: string[] | null
    account_names?: string[] | null
    amount?: { operator: string; is_expense: boolean; value: number | null } | null
  }
  actions: { set_category_name?: string | null }
}

export interface RuleDraft {
  pattern: string
  field: RuleField
  matchType: RuleMatchType
  amountOp: AmountOp | null
  amountValue: Prisma.Decimal | null
  accountId: string | null
  categoryId: string
  priority: number
  monarchIds: string[]
}

export interface ConvertedRules {
  rules: RuleDraft[]
  dropped: { id: string; reason: string }[]
  merged: { patterns: string[]; into: string }[]
}

const FEE_MERCHANT = 'monarch'

/** Words two patterns share as one unbroken run, longest first; '' if none. */
function commonWordRun(a: string, b: string): string {
  const aw = a.split(' ')
  const bw = b.split(' ')
  let best: string[] = []
  for (let i = 0; i < aw.length; i++) {
    for (let j = 0; j < bw.length; j++) {
      let k = 0
      while (aw[i + k] !== undefined && aw[i + k] === bw[j + k]) k++
      if (k > best.length) best = aw.slice(i, i + k)
    }
  }
  return best.join(' ')
}

/** Shared character prefix of two patterns. */
function commonPrefix(a: string, b: string): string {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(0, i).trim()
}

/** The longer of a shared run of words and a shared prefix, when it spans at least two words. */
function mergedPattern(a: string, b: string): string | null {
  const candidates = [commonWordRun(a, b), commonPrefix(a, b)]
    .filter((p) => p.split(' ').length >= 2 && p.length >= 8)
    .sort((x, y) => y.length - x.length)
  return candidates[0] ?? null
}

function amountCondition(
  amount: MonarchRule['criteria']['amount']
): { amountOp: AmountOp; amountValue: Prisma.Decimal } | null {
  if (!amount || amount.value === null || amount.value === undefined) return null
  const magnitude = new Prisma.Decimal(String(amount.value)).abs()
  const op = amount.operator.toLowerCase()
  // Monarch compares the unsigned amount of an expense; rows here are signed (out negative).
  if (amount.is_expense) {
    const value = magnitude.negated()
    if (op === 'eq') return { amountOp: 'EQ', amountValue: value }
    if (op === 'gt') return { amountOp: 'LT', amountValue: value }
    if (op === 'lt') return { amountOp: 'GT', amountValue: value }
    return null
  }
  if (op === 'eq') return { amountOp: 'EQ', amountValue: magnitude }
  if (op === 'gt') return { amountOp: 'GT', amountValue: magnitude }
  if (op === 'lt') return { amountOp: 'LT', amountValue: magnitude }
  return null
}

/**
 * Turns Monarch rules into CONTAINS rules, one per merchant (or statement
 * text) and account the Monarch rule lists. Drops, with the reason, the rule
 * that categorises Monarch's own fee, rules whose category or any account does
 * not resolve, and rules needing merchant and statement text at once. Merges
 * spelling-variant pairs (same category, no conditions, a shared run of words)
 * into one rule on the shared text.
 */
export function convertMonarchRules(
  input: readonly MonarchRule[],
  resolveCategory: (name: string) => string | undefined,
  resolveAccount: (name: string) => string | undefined,
  basePriority = 350
): ConvertedRules {
  const dropped: ConvertedRules['dropped'] = []
  const drafts: RuleDraft[] = []

  for (const rule of input) {
    const c = rule.criteria
    const merchants = [...(c.merchant_names ?? []), ...(c.merchant_names_legacy ?? [])]
    const statements = c.original_statement_values ?? []
    if (merchants.some((m) => normaliseName(m) === FEE_MERCHANT)) {
      dropped.push({ id: rule.id, reason: 'Monarch fee rule' })
      continue
    }
    const categoryName = rule.actions.set_category_name ?? ''
    const categoryId = resolveCategory(categoryName)
    if (!categoryId) {
      dropped.push({ id: rule.id, reason: `category "${categoryName.trim()}" not found` })
      continue
    }
    // Monarch ORs the values inside each list and ANDs the lists, so a rule
    // becomes one rule per merchant (or statement text) per account.
    const accountNames = c.account_names ?? []
    const accountIds: (string | null)[] = []
    const unmapped = accountNames.filter((name) => {
      const resolved = resolveAccount(name)
      if (resolved && !accountIds.includes(resolved)) accountIds.push(resolved)
      return !resolved
    })
    if (unmapped.length > 0) {
      const names = unmapped.map((n) => `"${n.trim().replace(/\s+/g, ' ')}"`).join(', ')
      dropped.push({ id: rule.id, reason: `account ${names} not mapped` })
      continue
    }
    if (accountIds.length === 0) accountIds.push(null)
    if (merchants.length > 0 && statements.length > 0) {
      // A rule here reads one field, so merchant AND statement text cannot be kept.
      dropped.push({ id: rule.id, reason: 'merchant and statement text together not supported' })
      continue
    }
    const field: RuleField = merchants.length > 0 ? 'MERCHANT' : 'STATEMENT'
    const texts = [
      ...new Set(
        (merchants.length > 0 ? merchants : statements)
          .map((t) => normaliseName((t ?? '').toString()))
          .filter(Boolean)
      ),
    ]
    if (texts.length === 0) {
      dropped.push({ id: rule.id, reason: 'no merchant or statement text' })
      continue
    }
    const amount = amountCondition(c.amount)
    for (const text of texts) {
      for (const accountId of accountIds) {
        const conditioned = Boolean(amount || accountId)
        drafts.push({
          pattern: text,
          field,
          matchType: 'CONTAINS',
          amountOp: amount?.amountOp ?? null,
          amountValue: amount?.amountValue ?? null,
          accountId,
          categoryId,
          priority: basePriority + (conditioned ? 10 : 0),
          monarchIds: [rule.id],
        })
      }
    }
  }

  const merged: ConvertedRules['merged'] = []
  const out: RuleDraft[] = []
  const used = new Set<number>()
  drafts.forEach((a, i) => {
    if (used.has(i)) return
    const plain = (r: RuleDraft) => !r.amountOp && !r.accountId
    if (plain(a)) {
      for (let j = i + 1; j < drafts.length; j++) {
        const b = drafts[j]!
        if (used.has(j) || !plain(b) || b.categoryId !== a.categoryId || b.field !== a.field) {
          continue
        }
        const pattern = mergedPattern(a.pattern, b.pattern)
        if (!pattern) continue
        used.add(j)
        merged.push({ patterns: [a.pattern, b.pattern], into: pattern })
        out.push({ ...a, pattern, monarchIds: [...a.monarchIds, ...b.monarchIds] })
        used.add(i)
        return
      }
    }
    out.push(a)
  })

  return { rules: out, dropped, merged }
}

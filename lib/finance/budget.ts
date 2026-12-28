import type { BudgetLevel, CategoryType, CategoryVariability } from '@prisma/client'
import { dayInZone } from '@/lib/finance/weekly-allowance'

/**
 * Budget month maths over plain objects. No database access, so the rules are
 * pinned by tests/unit/budget.spec.ts.
 *
 * Months are 'YYYY-MM' calendar months. Expense actuals are spent amounts
 * (money out positive, refunds reduce them); income actuals are received
 * amounts. A group budgeted at GROUP level is one line; otherwise each
 * category is a line. TRANSFER and INVESTMENT categories and categories with
 * excludeFromBudget are never budgeted.
 *
 * A line's budget for a month is its stored row for that month, or else its
 * latest stored row before it (carry-forward); a zero row is a value and stops
 * the carry. Rollover runs per calendar year: the chain starts at January of
 * the month's year, or at the line's first budgeted month if later.
 */

export type BudgetSectionKey = 'FIXED' | 'FLEXIBLE' | 'NON_MONTHLY' | 'INCOME'

export interface BudgetGroupInput {
  id: string
  name: string
  type: CategoryType
  budgetLevel: BudgetLevel
  sortOrder: number
}

export interface BudgetCategoryInput {
  id: string
  name: string
  type: CategoryType
  groupId: string | null
  variability: CategoryVariability | null
  rollover: boolean
  excludeFromBudget: boolean
  sortOrder: number
}

/** One stored budget amount. Exactly one of categoryId and groupId is set. */
export interface BudgetAmountInput {
  month: string
  categoryId?: string | null
  groupId?: string | null
  amount: number
}

/** Signed sum of a category's counted rows in one month (money out negative). */
export interface CategoryActual {
  categoryId: string
  amount: number
}

export interface MonthActual extends CategoryActual {
  month: string
}

export interface BudgetLine {
  /** 'cat:<id>' or 'group:<id>' */
  key: string
  kind: 'category' | 'group'
  /** Category id or group id */
  id: string
  name: string
  budget: number
  /** True when a stored row resolves for the month, zero included. */
  hasBudget: boolean
  /** Spent for expenses, received for income. */
  actual: number
  rolloverIn: number
  /** budget + rolloverIn − actual. For income, what is still to come in. */
  remaining: number
  rollover: boolean
}

export interface BudgetTotals {
  budget: number
  actual: number
  rolloverIn: number
  remaining: number
}

export interface BudgetSection {
  key: BudgetSectionKey
  label: string
  lines: BudgetLine[]
  totals: BudgetTotals
}

export interface BudgetMonth {
  month: string
  /** Always the four sections in order INCOME, FIXED, FLEXIBLE, NON_MONTHLY. */
  sections: BudgetSection[]
  /** FIXED + FLEXIBLE + NON_MONTHLY */
  expense: BudgetTotals
  income: BudgetTotals
}

export interface BuildBudgetMonthInput {
  month: string
  groups: BudgetGroupInput[]
  categories: BudgetCategoryInput[]
  /**
   * Budget amounts for this month and every earlier month: the latest row on
   * or before a month is that month's budget, and earlier months feed rollover.
   */
  budgets: BudgetAmountInput[]
  /** This month's signed sums per category. */
  actuals: CategoryActual[]
  /** Earlier months' signed sums per category (for rollover). */
  priorMonths: MonthActual[]
  /**
   * Hidden categories left out of `categories` (archivedCategories). They have
   * no line, but what they spent earlier still came out of their group's line.
   */
  archived?: Pick<BudgetCategoryInput, 'id' | 'groupId'>[]
}

const SECTION_LABELS: Record<BudgetSectionKey, string> = {
  FIXED: 'Fixed',
  FLEXIBLE: 'Flexible',
  NON_MONTHLY: 'Non-monthly',
  INCOME: 'Income',
}

const SECTION_ORDER: BudgetSectionKey[] = ['INCOME', 'FIXED', 'FLEXIBLE', 'NON_MONTHLY']

const round2 = (n: number) => Math.round(n * 100) / 100

/** 'YYYY-MM' of a Date, UTC. */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7)

/** 'YYYY-MM' shifted by `delta` months. */
export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return monthOf(new Date(Date.UTC(y, m - 1 + delta, 1)))
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function isBudgetable(c: Pick<BudgetCategoryInput, 'type' | 'excludeFromBudget'>): boolean {
  return !c.excludeFromBudget && c.type !== 'TRANSFER' && c.type !== 'INVESTMENT'
}

/**
 * A line's budget for `month`: the latest stored row on or before it, or null
 * when there is none.
 */
export function resolveBudget(
  budgets: BudgetAmountInput[],
  month: string,
  kind: 'category' | 'group',
  id: string
): number | null {
  let hit: BudgetAmountInput | undefined
  for (const b of budgets) {
    if (b.month > month) continue
    if ((kind === 'category' ? b.categoryId : b.groupId) !== id) continue
    if (!hit || b.month > hit.month) hit = b
  }
  return hit ? hit.amount : null
}

/**
 * First month of the rollover chain into `month`: January of its year, or the
 * line's first budgeted month if later.
 */
export function rolloverStart(firstBudgeted: string, month: string): string {
  const january = `${month.slice(0, 4)}-01`
  return firstBudgeted > january ? firstBudgeted : january
}

/** One month in a rollover chain, oldest first. */
export interface RolloverMonth {
  month: string
  /** Null when the month has no budget line. */
  budget: number | null
  spent: number
}

/**
 * The carry into the month after the last one in `chain`.
 * Starts at the first month with a budget line; months before it are ignored.
 * Each month carries budget + carry − spent, negative included.
 * `buildBudgetMonth` starts the chain at `rolloverStart` (January, or the
 * line's first budgeted month if later) and fills each month's budget with the
 * carried-forward amount, so earlier years never reach the carry.
 */
export function rolloverFor(chain: RolloverMonth[]): number {
  let started = false
  let carry = 0
  for (const m of chain) {
    if (!started && m.budget === null) continue
    started = true
    carry = (m.budget ?? 0) + carry - m.spent
  }
  return round2(carry)
}

export interface PaceInput {
  budget: number
  spent: number
  today: Date
  month: string
  /** The user's time zone: today's day is read in it. */
  timeZone: string
}

export interface Pace {
  expected: number | null
  status: 'ahead' | 'on-pace' | null
}

/**
 * Expected spend by today = budget × day ÷ days in month, with
 * today read in the user's time zone.
 * Only the current month has a pace; past and future months, and lines with
 * no budget, return nulls.
 */
export function paceFor({ budget, spent, today, month, timeZone }: PaceInput): Pace {
  const day = dayInZone(today, timeZone)
  if (day.slice(0, 7) !== month || budget <= 0) return { expected: null, status: null }
  const expected = round2((budget * Number(day.slice(8))) / daysInMonth(month))
  return { expected, status: spent > expected ? 'ahead' : 'on-pace' }
}

function sectionFor(type: CategoryType, variability: CategoryVariability | null): BudgetSectionKey {
  if (type === 'INCOME') return 'INCOME'
  return variability ?? 'FLEXIBLE'
}

/** Budgetable categories in budget order: by group, then category sort order and name. */
function budgetOrder(
  groups: BudgetGroupInput[],
  categories: BudgetCategoryInput[]
): BudgetCategoryInput[] {
  const groupById = new Map(groups.map((g) => [g.id, g]))
  return categories.filter(isBudgetable).sort((a, b) => {
    const ga = a.groupId ? (groupById.get(a.groupId)?.sortOrder ?? 0) : Number.MAX_SAFE_INTEGER
    const gb = b.groupId ? (groupById.get(b.groupId)?.sortOrder ?? 0) : Number.MAX_SAFE_INTEGER
    return ga - gb || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
  })
}

/**
 * The section each budgetable category's actuals count in, keyed by category
 * id. A category's own section comes from its type and variability; every
 * category of a group budgeted at GROUP level counts in the section of the
 * group's line, which is its first category in budget order. Categories that
 * are never budgeted (transfers, investments, excluded) are absent.
 * buildBudgetMonth places lines with this map, so anything that asks "is this
 * row flexible spending?" agrees with the Budget screen.
 */
export function categorySections(
  groups: BudgetGroupInput[],
  categories: BudgetCategoryInput[]
): Map<string, BudgetSectionKey> {
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const out = new Map<string, BudgetSectionKey>()
  const groupSection = new Map<string, BudgetSectionKey>()
  for (const c of budgetOrder(groups, categories)) {
    const group = c.groupId ? groupById.get(c.groupId) : undefined
    if (group && group.budgetLevel === 'GROUP') {
      let section = groupSection.get(group.id)
      if (!section) {
        section = sectionFor(c.type, c.variability)
        groupSection.set(group.id, section)
      }
      out.set(c.id, section)
    } else {
      out.set(c.id, sectionFor(c.type, c.variability))
    }
  }
  return out
}

/**
 * The categories and groups a budget loader builds from (Budget screen,
 * weekly allowance, Monthly review, Dashboard budget card). Active ones always;
 * a hidden (`isActive: false`) category only when it has counted rows in the
 * loaded window (`usedCategoryIds`), so its spending still counts as Reports
 * counts it. A hidden group comes along only for a hidden category of its own
 * that is kept. Hidden categories are never offered for new use elsewhere.
 */
export function selectBudgetCategories<
  G extends BudgetGroupInput & { isActive: boolean },
  C extends BudgetCategoryInput & { isActive: boolean },
>(
  groups: G[],
  categories: C[],
  usedCategoryIds: Iterable<string>
): { groups: G[]; categories: C[] } {
  const used = new Set(usedCategoryIds)
  const kept = categories.filter((c) => c.isActive || used.has(c.id))
  const hiddenGroups = new Set(
    kept.filter((c) => !c.isActive && c.groupId).map((c) => c.groupId as string)
  )
  return {
    groups: groups.filter((g) => g.isActive || hiddenGroups.has(g.id)),
    categories: kept,
  }
}

/**
 * The hidden categories selectBudgetCategories dropped that a group line may
 * have paid for in earlier months: pass them to buildBudgetMonth as `archived`.
 */
export function archivedCategories<C extends BudgetCategoryInput & { isActive: boolean }>(
  all: C[],
  selected: C[]
): C[] {
  const kept = new Set(selected.map((c) => c.id))
  return all.filter((c) => !c.isActive && !kept.has(c.id) && isBudgetable(c) && c.type !== 'INCOME')
}

function totalsOf(lines: BudgetLine[]): BudgetTotals {
  return lines.reduce<BudgetTotals>(
    (t, l) => ({
      budget: round2(t.budget + l.budget),
      actual: round2(t.actual + l.actual),
      rolloverIn: round2(t.rolloverIn + l.rolloverIn),
      remaining: round2(t.remaining + l.remaining),
    }),
    { budget: 0, actual: 0, rolloverIn: 0, remaining: 0 }
  )
}

export function buildBudgetMonth(input: BuildBudgetMonthInput): BudgetMonth {
  const { month, groups, categories, budgets, actuals, priorMonths, archived = [] } = input
  const groupById = new Map(groups.map((g) => [g.id, g]))

  const thisMonth = new Map<string, number>()
  for (const a of actuals)
    thisMonth.set(a.categoryId, (thisMonth.get(a.categoryId) ?? 0) + a.amount)

  const prior = new Map<string, number>()
  for (const a of priorMonths) {
    if (a.month >= month) continue
    const k = `${a.month}|${a.categoryId}`
    prior.set(k, (prior.get(k) ?? 0) + a.amount)
  }

  // Spent (expense) or received (income) for a set of categories.
  const actualOf = (ids: string[], income: boolean, m?: string) => {
    const signed = ids.reduce(
      (s, id) => s + (m === undefined ? (thisMonth.get(id) ?? 0) : (prior.get(`${m}|${id}`) ?? 0)),
      0
    )
    return round2(income ? signed : -signed)
  }

  const carryInto = (kind: 'category' | 'group', id: string, ids: string[]) => {
    let first: string | undefined
    for (const b of budgets) {
      if (b.month >= month) continue
      if ((kind === 'category' ? b.categoryId : b.groupId) !== id) continue
      if (!first || b.month < first) first = b.month
    }
    if (!first) return 0
    const chain: RolloverMonth[] = []
    for (let m = rolloverStart(first, month); m < month; m = addMonths(m, 1)) {
      chain.push({
        month: m,
        budget: resolveBudget(budgets, m, kind, id),
        spent: actualOf(ids, false, m),
      })
    }
    return rolloverFor(chain)
  }

  const eligible = budgetOrder(groups, categories)
  const sectionOf = categorySections(groups, categories)

  const sections = new Map<BudgetSectionKey, BudgetLine[]>(SECTION_ORDER.map((k) => [k, []]))
  const doneGroups = new Set<string>()

  for (const c of eligible) {
    const group = c.groupId ? groupById.get(c.groupId) : undefined
    const income = c.type === 'INCOME'

    if (group && group.budgetLevel === 'GROUP') {
      if (doneGroups.has(group.id)) continue
      doneGroups.add(group.id)
      const members = eligible.filter((x) => x.groupId === group.id)
      const ids = members.map((x) => x.id)
      // A group line rolls over only when every category in it does.
      const rollover = !income && members.every((x) => x.rollover)
      const resolved = resolveBudget(budgets, month, 'group', group.id)
      const budget = resolved ?? 0
      const actual = actualOf(ids, income)
      const past = archived.filter((x) => x.groupId === group.id).map((x) => x.id)
      const rolloverIn = rollover ? carryInto('group', group.id, [...ids, ...past]) : 0
      sections.get(sectionOf.get(c.id)!)!.push({
        key: `group:${group.id}`,
        kind: 'group',
        id: group.id,
        name: group.name,
        budget,
        hasBudget: resolved !== null,
        actual,
        rolloverIn,
        remaining: round2(budget + rolloverIn - actual),
        rollover,
      })
      continue
    }

    const rollover = !income && c.rollover
    const resolved = resolveBudget(budgets, month, 'category', c.id)
    const budget = resolved ?? 0
    const actual = actualOf([c.id], income)
    const rolloverIn = rollover ? carryInto('category', c.id, [c.id]) : 0
    sections.get(sectionOf.get(c.id)!)!.push({
      key: `cat:${c.id}`,
      kind: 'category',
      id: c.id,
      name: c.name,
      budget,
      hasBudget: resolved !== null,
      actual,
      rolloverIn,
      remaining: round2(budget + rolloverIn - actual),
      rollover,
    })
  }

  const built: BudgetSection[] = SECTION_ORDER.map((key) => {
    const lines = sections.get(key)!
    return { key, label: SECTION_LABELS[key], lines, totals: totalsOf(lines) }
  })

  return {
    month,
    sections: built,
    expense: totalsOf(built.filter((s) => s.key !== 'INCOME').flatMap((s) => s.lines)),
    income: built.find((s) => s.key === 'INCOME')!.totals,
  }
}

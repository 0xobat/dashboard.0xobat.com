import type { AccountRole, BudgetBucket, CategoryType, CategoryVariability } from '@prisma/client'
import { PAIR_DAYS } from '@/lib/finance/saving'
import {
  categorySections,
  daysInMonth,
  resolveBudget,
  type BudgetAmountInput,
  type BudgetCategoryInput,
  type BudgetGroupInput,
  type BudgetLine,
  type BudgetSection,
  type BudgetTotals,
  type CategoryActual,
} from '@/lib/finance/budget'

/**
 * The Budget screen's four allocation buckets over a built budget month. No
 * database access, so the rules are pinned by tests/unit/budget-buckets.spec.ts.
 *
 * Fixed and Spending are spend-down budgets and reuse the month's own lines.
 * Build and Goals are money set aside: each line says how much has landed
 * against its target, net of money taken back out.
 */

export const BUCKET_ORDER: BudgetBucket[] = ['FIXED', 'BUILD', 'GOALS', 'SPENDING']

const BUCKET_LABELS: Record<BudgetBucket, string> = {
  FIXED: 'Fixed',
  BUILD: 'Build',
  GOALS: 'Goals',
  SPENDING: 'Spending',
}

export interface BucketCategoryInput extends BudgetCategoryInput {
  bucket: BudgetBucket | null
  isActive: boolean
}

export interface BudgetBucketView {
  key: BudgetBucket
  label: string
  /** 'spend' counts down a budget; 'transfer' waits for money to land. */
  kind: 'spend' | 'transfer'
  lines: BudgetLine[]
  totals: BudgetTotals
}

export const isTransferBucket = (b: BudgetBucket | null): boolean => b === 'BUILD' || b === 'GOALS'

/**
 * The buckets a category type may be set to. Income and transfers never show
 * on the Budget screen, and an investment is never spending.
 */
export function bucketAllowed(type: CategoryType, bucket: BudgetBucket | null): boolean {
  if (bucket === null) return true
  if (type === 'INCOME' || type === 'TRANSFER') return false
  return type !== 'INVESTMENT' || isTransferBucket(bucket)
}

/**
 * A category's bucket: its own, or else Fixed for fixed costs and Spending for
 * every other expense. Null keeps it off the Budget screen (income, transfers,
 * excluded categories, and investments with no bucket).
 */
export function bucketOf(c: {
  type: CategoryType
  variability: CategoryVariability | null
  bucket: BudgetBucket | null
  excludeFromBudget: boolean
}): BudgetBucket | null {
  if (c.excludeFromBudget || c.type === 'INCOME' || c.type === 'TRANSFER') return null
  if (c.bucket && bucketAllowed(c.type, c.bucket)) return c.bucket
  if (c.type === 'INVESTMENT') return null
  return c.variability === 'FIXED' ? 'FIXED' : 'SPENDING'
}

type BucketSource = Parameters<typeof bucketOf>[0]

/** The buckets Settings › Categories offers a category of `type`, in page order. */
export const bucketChoices = (type: CategoryType): BudgetBucket[] =>
  BUCKET_ORDER.filter((b) => bucketAllowed(type, b))

export const bucketLabel = (bucket: BudgetBucket): string => BUCKET_LABELS[bucket]

/**
 * What a category made on Settings › Categories is stored with, so that
 * leaving the bucket on Automatic lands it where its type says: a Fixed
 * category in Fixed (through its variability, so a bucket picked by hand can
 * be undone), an Investment category in Build. Other types need nothing.
 */
export function newCategoryDefaults(
  type: CategoryType,
  bucket: BudgetBucket | null
): { variability?: CategoryVariability; bucket: BudgetBucket | null } {
  if (type === 'FIXED') return { variability: 'FIXED', bucket }
  if (type === 'INVESTMENT') return { bucket: bucket ?? 'BUILD' }
  return { bucket }
}

/**
 * A category's bucket in words for its row on Settings › Categories, marked
 * automatic when it was not picked by hand. Null for income and transfers,
 * which are never on the Budget screen.
 */
export function bucketSummary(c: BucketSource): string | null {
  if (c.type === 'INCOME' || c.type === 'TRANSFER') return null
  const bucket = bucketOf(c)
  if (bucket === null) return 'Not on Budget'
  return bucket === c.bucket ? BUCKET_LABELS[bucket] : `${BUCKET_LABELS[bucket]}, automatic`
}

/**
 * Whether a bucket card is folded. A month opened with no budget shows every
 * bucket that has rows, so there is a row to type the first amount in; folding
 * one then lasts for the visit. Otherwise the remembered state decides.
 */
export function bucketCollapsed(card: {
  /** The month had no budget when it was opened. */
  firstRun: boolean
  /** What the user chose on this first run, if anything. */
  folded: boolean | undefined
  lines: number
  /** The remembered state. */
  saved: boolean
}): boolean {
  if (!card.firstRun) return card.saved
  return card.folded ?? card.lines === 0
}

/**
 * Build and Goals categories, each its own line. A category inside a group
 * budgeted as one line stays in that line, so it is never counted twice.
 */
export function transferCategories<C extends BucketCategoryInput>(
  groups: Pick<BudgetGroupInput, 'id' | 'budgetLevel'>[],
  categories: C[]
): C[] {
  const grouped = new Set(groups.filter((g) => g.budgetLevel === 'GROUP').map((g) => g.id))
  return categories.filter(
    (c) =>
      isTransferBucket(bucketOf(c)) &&
      (c.type === 'INVESTMENT' || !c.groupId || !grouped.has(c.groupId))
  )
}

/** Which side of the budget a category's lines are on. TRANSFER has none. */
const budgetSide = (type: CategoryType) =>
  type === 'INCOME' || type === 'TRANSFER' ? type : 'SPENDING'

/** What a category delete needs to know about a category to move its budget. */
export interface BudgetMoveSource {
  type: CategoryType
  variability: CategoryVariability | null
  bucket: BudgetBucket | null
  excludeFromBudget: boolean
  isActive: boolean
  group: { budgetLevel: BudgetGroupInput['budgetLevel'] } | null
}

/**
 * What happens to a deleted category's budget lines when its transactions move
 * to a category of type `target`. The month totals must not change, so only
 * amounts that counted move:
 * - 'removed': the target is on another side of the budget (a spending budget
 *   is not expected income, and transfers have none), or the category had no
 *   line of its own: left out of the budget, or in a group budgeted as one line.
 * - 'used-months': a hidden category counts only in months it has rows in.
 * - 'all': every month.
 */
export function budgetMove(
  from: BudgetMoveSource,
  target: CategoryType
): 'all' | 'used-months' | 'removed' {
  const income = from.type === 'INCOME'
  if (budgetSide(from.type) !== budgetSide(target)) return 'removed'
  if (from.excludeFromBudget || (!income && bucketOf(from) === null)) return 'removed'
  if (from.group?.budgetLevel === 'GROUP' && from.type !== 'INVESTMENT') return 'removed'
  return from.isActive ? 'all' : 'used-months'
}

const round2 = (n: number) => Math.round(n * 100) / 100

function totalsOf(lines: BudgetLine[]): BudgetTotals {
  const sum = (pick: (l: BudgetLine) => number) =>
    round2(lines.reduce((total, l) => total + pick(l), 0))
  return {
    budget: sum((l) => l.budget),
    actual: sum((l) => l.actual),
    rolloverIn: sum((l) => l.rolloverIn),
    remaining: sum((l) => l.remaining),
  }
}

/** Lines that spend a budget: Fixed and Spending. Money set aside is not spending. */
export const spendLines = (buckets: BudgetBucketView[]): BudgetLine[] =>
  buckets.filter((b) => b.kind === 'spend').flatMap((b) => b.lines)

/** The Dashboard Budget card's total, and get_overview's. */
export const spendTotals = (buckets: BudgetBucketView[]): BudgetTotals =>
  totalsOf(spendLines(buckets))

/**
 * What the weekly allowance may spend: the Spending bucket's lines less the
 * non-monthly ones. Fixed costs and money set aside in Build or Goals are not
 * spendable, whatever the category's variability says.
 */
export function allowanceTotals(month: {
  sections: BudgetSection[]
  buckets: BudgetBucketView[]
}): Pick<BudgetTotals, 'budget' | 'rolloverIn' | 'actual'> {
  const nonMonthly = new Set(
    month.sections.filter((s) => s.key === 'NON_MONTHLY').flatMap((s) => s.lines.map((l) => l.key))
  )
  const lines = month.buckets
    .filter((b) => b.key === 'SPENDING')
    .flatMap((b) => b.lines)
    .filter((l) => !nonMonthly.has(l.key))
  const { budget, rolloverIn, actual } = totalsOf(lines)
  return { budget, rolloverIn, actual }
}

/** The categories whose rows count in allowanceTotals' lines. */
export function allowanceCategoryIds(
  groups: BudgetGroupInput[],
  categories: BucketCategoryInput[]
): string[] {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const oneLine = new Set(groups.filter((g) => g.budgetLevel === 'GROUP').map((g) => g.id))
  return [...categorySections(groups, categories)]
    .filter(([id, section]) => {
      const c = byId.get(id)!
      if (c.groupId && oneLine.has(c.groupId)) return section === 'FLEXIBLE'
      return section !== 'NON_MONTHLY' && bucketOf(c) === 'SPENDING'
    })
    .map(([id]) => id)
}

/**
 * The categories runway counts as fixed costs: those whose rows count in the
 * Fixed bucket's lines. A group budgeted as one line is Fixed or not as a
 * whole. A category left off the budget has no line but is still a cost to
 * cover, so its own bucket decides.
 */
export function fixedCostCategoryIds(
  groups: BudgetGroupInput[],
  categories: BucketCategoryInput[]
): string[] {
  const oneLine = new Set(groups.filter((g) => g.budgetLevel === 'GROUP').map((g) => g.id))
  const sections = categorySections(groups, categories)
  return categories
    .filter((c) => {
      const section = sections.get(c.id)
      if (section && c.groupId && oneLine.has(c.groupId)) return section === 'FIXED'
      return bucketOf({ ...c, excludeFromBudget: false }) === 'FIXED'
    })
    .map((c) => c.id)
}

/** A row filed under a Build or Goals category, signed (money out negative). */
export interface MoveRow {
  date: Date
  accountId: string
  categoryId: string
  amount: number
}

/**
 * The rows with each move counted once. When both sides of a transfer sit in
 * the category (out of a spending account, into a savings or investment one,
 * or back), they would cancel to zero, so the saving account's side is dropped
 * and the spending account's says how much moved. Pairs as lib/finance/saving.ts
 * does: same amount, opposite sign, within PAIR_DAYS days, nearest first.
 */
export function movesOnce(
  rows: readonly MoveRow[],
  roles: ReadonlyMap<string, AccountRole>
): MoveRow[] {
  const isSaving = (r: MoveRow) => (roles.get(r.accountId) ?? 'SPENDING') !== 'SPENDING'
  const candidates: { spending: MoveRow; saving: MoveRow; days: number }[] = []
  const saving = rows.filter(isSaving)
  for (const a of rows) {
    if (a.amount === 0 || isSaving(a)) continue
    for (const b of saving) {
      if (a.categoryId !== b.categoryId || Math.abs(a.amount + b.amount) >= 0.005) continue
      const days = Math.abs(a.date.getTime() - b.date.getTime()) / 86_400_000
      if (days <= PAIR_DAYS) candidates.push({ spending: a, saving: b, days })
    }
  }
  candidates.sort((x, y) => x.days - y.days)
  const paired = new Set<MoveRow>()
  const dropped = new Set<MoveRow>()
  for (const c of candidates) {
    if (paired.has(c.spending) || dropped.has(c.saving)) continue
    paired.add(c.spending)
    dropped.add(c.saving)
  }
  return rows.filter((r) => !dropped.has(r))
}

export interface BuildBucketsInput {
  month: string
  /** The month's sections from buildBudgetMonth. */
  sections: BudgetSection[]
  groups: BudgetGroupInput[]
  /** Every category, archived ones included. */
  categories: BucketCategoryInput[]
  budgets: BudgetAmountInput[]
  /**
   * This month's signed rows for transferCategories, transfer-flagged ones
   * included, each move once (movesOnce).
   */
  moved: CategoryActual[]
}

export function buildBuckets(input: BuildBucketsInput): BudgetBucketView[] {
  const { month, sections, groups, categories, budgets, moved } = input
  const lines = new Map<BudgetBucket, BudgetLine[]>(BUCKET_ORDER.map((k) => [k, []]))

  const transfers = transferCategories(groups, categories)
  const transferIds = new Set(transfers.map((c) => c.id))
  const byId = new Map(categories.map((c) => [c.id, c]))

  for (const section of sections) {
    if (section.key === 'INCOME') continue
    const fallback: BudgetBucket = section.key === 'FIXED' ? 'FIXED' : 'SPENDING'
    for (const line of section.lines) {
      if (line.kind === 'group') {
        lines.get(fallback)!.push(line)
        continue
      }
      if (transferIds.has(line.id)) continue
      const category = byId.get(line.id)
      lines.get((category && bucketOf(category)) ?? fallback)!.push(line)
    }
  }

  const movedBy = new Map<string, number>()
  for (const m of moved) movedBy.set(m.categoryId, (movedBy.get(m.categoryId) ?? 0) + m.amount)

  for (const c of [...transfers].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
  )) {
    // `0 -` keeps an untouched line at 0 rather than -0.
    const actual = round2(0 - (movedBy.get(c.id) ?? 0))
    if (!c.isActive && actual === 0) continue
    const resolved = resolveBudget(budgets, month, 'category', c.id)
    const budget = resolved ?? 0
    lines.get(bucketOf(c)!)!.push({
      key: `cat:${c.id}`,
      kind: 'category',
      id: c.id,
      name: c.name,
      budget,
      hasBudget: resolved !== null,
      actual,
      rolloverIn: 0,
      remaining: round2(budget - actual),
      rollover: false,
    })
  }

  return BUCKET_ORDER.map((key) => {
    const own = lines.get(key)!
    return {
      key,
      label: BUCKET_LABELS[key],
      kind: isTransferBucket(key) ? ('transfer' as const) : ('spend' as const),
      lines: own,
      totals: totalsOf(own),
    }
  })
}

/**
 * What a bucket's header measures against: budget plus rollover, as its lines
 * and the summary line do. Null with no target set and nothing carried in.
 */
export function bucketTarget(totals: BudgetTotals): number | null {
  if (totals.budget <= 0 && totals.rolloverIn === 0) return null
  return round2(totals.budget + totals.rolloverIn)
}

/** Nothing budgeted, spent or carried: tucked behind "Show unused". */
export const isUnused = (l: BudgetLine): boolean =>
  l.budget === 0 && l.actual === 0 && l.rolloverIn === 0

export interface LandedState {
  /** True once the month's target is met, or money moved where there is no target. */
  done: boolean
  landed: number
  /** Still to land. 0 when done or when there is no target. */
  due: number
  /** Net money taken back out this month. */
  takenOut: number
}

/** What a Build or Goals line says about this month's transfer. */
export function landedState(line: Pick<BudgetLine, 'budget' | 'actual'>): LandedState {
  const landed = Math.max(0, line.actual)
  const due = Math.max(0, round2(line.budget - landed))
  return {
    done: landed > 0 && due === 0,
    landed,
    due,
    takenOut: line.actual < 0 ? -line.actual : 0,
  }
}

/**
 * Build as a percent of the month's income. Income is the budgeted figure until
 * actual pay passes it, so a transfer on the 1st does not read as 100% saved.
 * Null when the month has no income to divide by.
 */
export function buildRate(
  build: number,
  income: Pick<BudgetTotals, 'budget' | 'actual'>
): number | null {
  const base = Math.max(income.budget, income.actual)
  return base > 0 ? (build / base) * 100 : null
}

/** Days after `today` (YYYY-MM-DD) in `month`: all of a future month, null for a past one. */
export function daysLeftIn(month: string, today: string): number | null {
  const current = today.slice(0, 7)
  if (month < current) return null
  if (month > current) return daysInMonth(month)
  return daysInMonth(month) - Number(today.slice(8, 10))
}

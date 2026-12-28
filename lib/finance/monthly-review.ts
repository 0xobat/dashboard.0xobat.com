import type { CategoryType } from '@prisma/client'
import type { BudgetMonth } from '@/lib/finance/budget'
import { savingsRateOf } from '@/lib/finance/cashflow'

/**
 * The figures a monthly review shows and saves. Pure and
 * JSON-serialisable, pinned by tests/unit/monthly-review.spec.ts.
 */

/**
 * One category's signed sum for a month (money out negative). `type` null is
 * uncategorised money: it counts by sign in the totals, as Reports cash flow
 * does (lib/finance/cashflow.ts), so pass money in and money out as separate
 * rows. It never appears in top categories or changes.
 */
export interface CategoryTotal {
  categoryId: string
  name: string
  type: CategoryType | null
  amount: number
}

export interface ReviewGoalInput {
  id: string
  title: string
  current: number | null
  target: number | null
}

export interface ReviewFiguresInput {
  month: string
  thisMonth: CategoryTotal[]
  lastMonth: CategoryTotal[]
  budgetMonth: BudgetMonth | null
  netWorthStart: number | null
  netWorthEnd: number | null
  goals: ReviewGoalInput[]
  /** Net saved and invested per month, from lib/finance/saving.ts. */
  saving?: { thisMonth: SavingInput; lastMonth: SavingInput }
}

export interface SavingInput {
  saved: number
  invested: number
}

export interface MonthSaving extends SavingInput {
  /** Percent of income kept (savingsRateOf). Null when income is zero or less. */
  savingsRate: number | null
}

export interface MonthTotals {
  income: number
  /** Spent, positive. */
  expense: number
  net: number
}

export interface ReviewCategory {
  categoryId: string
  name: string
  /** Spent, positive. */
  amount: number
}

export interface ReviewChange {
  categoryId: string
  name: string
  thisMonth: number
  lastMonth: number
  /** thisMonth − lastMonth; positive means more spent. */
  change: number
}

export interface ReviewBudgetLine {
  key: string
  name: string
  budget: number
  /** Carried in from earlier months; absent from reviews saved before it was kept. */
  rolloverIn?: number
  actual: number
  /** budget + rolloverIn − actual, as Budget shows it. */
  remaining: number
}

/**
 * What a line had to spend this month: its budget plus what rolled in. A
 * review saved before rollover was kept still has `remaining`, which already
 * includes it, so the amount comes back from that.
 */
export function budgetAvailable(
  line: Pick<ReviewBudgetLine, 'budget' | 'rolloverIn' | 'actual' | 'remaining'>
): number {
  return line.rolloverIn === undefined
    ? round2(line.actual + line.remaining)
    : round2(line.budget + line.rolloverIn)
}

export interface ReviewFigures {
  month: string
  totals: { thisMonth: MonthTotals; lastMonth: MonthTotals; change: MonthTotals }
  topCategories: ReviewCategory[]
  topChanges: ReviewChange[]
  budget: { hits: ReviewBudgetLine[]; misses: ReviewBudgetLine[] } | null
  netWorth: { start: number | null; end: number | null; change: number | null }
  goals: Array<ReviewGoalInput & { pct: number | null }>
  /** Absent from reviews saved before saving was tracked. */
  saving?: {
    thisMonth: MonthSaving
    lastMonth: MonthSaving
    /** Differences; the rate's is in percentage points, null when either rate is. */
    change: MonthSaving
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100
const isExpense = (t: CategoryType | null) => t === 'FIXED' || t === 'PERSONAL'

function totalsOf(rows: CategoryTotal[]): MonthTotals {
  let income = 0
  let expense = 0
  for (const r of rows) {
    if (r.type === 'INCOME' || (r.type === null && r.amount > 0)) income += r.amount
    else if (isExpense(r.type) || (r.type === null && r.amount < 0)) expense -= r.amount
  }
  return { income: round2(income), expense: round2(expense), net: round2(income - expense) }
}

/** Spent per expense category, positive. */
function spentById(rows: CategoryTotal[]): Map<string, { name: string; amount: number }> {
  const out = new Map<string, { name: string; amount: number }>()
  for (const r of rows) {
    if (!isExpense(r.type)) continue
    const prev = out.get(r.categoryId)
    out.set(r.categoryId, { name: r.name, amount: (prev?.amount ?? 0) - r.amount })
  }
  return out
}

export function reviewFigures(input: ReviewFiguresInput): ReviewFigures {
  const { month, thisMonth, lastMonth, budgetMonth, netWorthStart, netWorthEnd, goals, saving } =
    input

  const a = totalsOf(thisMonth)
  const b = totalsOf(lastMonth)

  const spentNow = spentById(thisMonth)
  const spentBefore = spentById(lastMonth)

  const topCategories = [...spentNow.entries()]
    .map(([categoryId, v]) => ({ categoryId, name: v.name, amount: round2(v.amount) }))
    .filter((c) => c.amount > 0)
    .sort((x, y) => y.amount - x.amount)
    .slice(0, 5)

  const ids = new Set([...spentNow.keys(), ...spentBefore.keys()])
  const topChanges = [...ids]
    .map((categoryId) => {
      const now = round2(spentNow.get(categoryId)?.amount ?? 0)
      const before = round2(spentBefore.get(categoryId)?.amount ?? 0)
      const name = spentNow.get(categoryId)?.name ?? spentBefore.get(categoryId)!.name
      return { categoryId, name, thisMonth: now, lastMonth: before, change: round2(now - before) }
    })
    .filter((c) => c.change !== 0)
    .sort((x, y) => Math.abs(y.change) - Math.abs(x.change))
    .slice(0, 5)

  let budget: ReviewFigures['budget'] = null
  if (budgetMonth) {
    const lines = budgetMonth.sections
      .filter((s) => s.key !== 'INCOME')
      .flatMap((s) => s.lines)
      // A set budget counts, a stored $0 included, so spending against it is a miss.
      // A line with only a carry from earlier months still counts, as on Budget.
      .filter((l) => l.hasBudget || l.rolloverIn !== 0)
      .map((l) => ({
        key: l.key,
        name: l.name,
        budget: l.budget,
        rolloverIn: l.rolloverIn,
        actual: l.actual,
        remaining: l.remaining,
      }))
    budget = {
      hits: lines.filter((l) => l.remaining >= 0).sort((x, y) => y.remaining - x.remaining),
      misses: lines.filter((l) => l.remaining < 0).sort((x, y) => x.remaining - y.remaining),
    }
  }

  let savingFigures: ReviewFigures['saving']
  if (saving) {
    const now: MonthSaving = {
      saved: round2(saving.thisMonth.saved),
      invested: round2(saving.thisMonth.invested),
      savingsRate: savingsRateOf(a.income, a.expense),
    }
    const before: MonthSaving = {
      saved: round2(saving.lastMonth.saved),
      invested: round2(saving.lastMonth.invested),
      savingsRate: savingsRateOf(b.income, b.expense),
    }
    savingFigures = {
      thisMonth: now,
      lastMonth: before,
      change: {
        saved: round2(now.saved - before.saved),
        invested: round2(now.invested - before.invested),
        savingsRate:
          now.savingsRate === null || before.savingsRate === null
            ? null
            : now.savingsRate - before.savingsRate,
      },
    }
  }

  return {
    month,
    ...(savingFigures ? { saving: savingFigures } : {}),
    totals: {
      thisMonth: a,
      lastMonth: b,
      change: {
        income: round2(a.income - b.income),
        expense: round2(a.expense - b.expense),
        net: round2(a.net - b.net),
      },
    },
    topCategories,
    topChanges,
    budget,
    netWorth: {
      start: netWorthStart,
      end: netWorthEnd,
      change:
        netWorthStart === null || netWorthEnd === null ? null : round2(netWorthEnd - netWorthStart),
    },
    goals: goals.map((g) => ({
      ...g,
      pct:
        g.current === null || g.target === null || g.target <= 0
          ? null
          : Math.min(Math.max((g.current / g.target) * 100, 0), 100),
    })),
  }
}

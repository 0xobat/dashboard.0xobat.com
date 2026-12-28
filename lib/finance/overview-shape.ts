import { paceFor } from './budget'
import { spendingOfSummary, type SpendingParts } from './spending'
import { staleAccounts, type StaleAccount } from './account-status'
import {
  businessSummary,
  toBusinessView,
  type BusinessSummary,
  type BusinessView,
} from './business'

/**
 * The get_overview response, shaped from what the dashboard's loaders return.
 * Pure, pinned by tests/unit/finance-api-bank-text.spec.ts.
 *
 * Bank text travels only under `merchantName` (a bill's name comes from the
 * merchant text its stream was detected from), so the MCP gateway labels it.
 */

export interface Overview {
  /** This month in the user's time zone, YYYY-MM. */
  month: string
  spending: { thisMonth: number | null; lastMonth: number | null; previousMonth: string }
  /** Null when this month has no expense budget. */
  budget: {
    /** Budget plus rollover. */
    available: number
    spent: number
    /** Where spending would be on an even pace today; null outside the month. */
    expectedByToday: number | null
    remaining: number
  } | null
  netWorth: {
    month: string | null
    total: number | null
    changeAmount: number | null
    changePercent: number | null
  }
  bills: {
    stillDue: number
    paid: number
    total: number
    /** merchantName is bank text. */
    nextDue: { merchantName: string; amount: number; expectedDate: string }[]
  }
  runway: { months: number | null; guardrailsFailing: number; guardrailsUnanswered: number }
  goals: {
    id: string
    title: string
    kind: string
    current: number | null
    target: number | null
    pct: number | null
    status: string | null
    pacePerMonth: number | null
  }[]
  /** Transactions this month still needing a category. */
  reviewCount: number
  /** Last finished month when it has not been reviewed yet. */
  monthToReview: string | null
  staleFeeds: StaleAccount[]
  /** The latest Venn snapshot's spend, revenue and runway, with its age. */
  business: BusinessSummary
}

export interface OverviewParts {
  month: string
  previous: string
  current: SpendingParts | undefined
  last: SpendingParts | undefined
  budget: { expense: { budget: number; rolloverIn: number; actual: number } }
  netWorth: {
    month: string | null
    total: number | null
    changeAmount: number | null
    changePercent: number | null
  }
  recurring: {
    stillDue: number
    expenses: { name: string; amount: number; expectedDate: string; paid: boolean }[]
  }
  runway: { runway: { months: number | null }; guardrails: { pass: boolean | null }[] }
  goals: {
    id: string
    title: string
    kind: string
    current: number | null
    targetValue: number | null
    progress?: { pct: number | null; status: string | null } | null
    pace?: { perMonth: number | null } | null
  }[]
  reviewCount: number
  monthToReview: string | null
  accounts: Parameters<typeof staleAccounts>[0]
  /** Omitted reads as no snapshot yet. */
  business?: BusinessView
}

export function shapeOverview(p: OverviewParts, now: Date, timeZone: string): Overview {
  const available = p.budget.expense.budget + p.budget.expense.rolloverIn
  const spent = p.budget.expense.actual
  const due = p.recurring.expenses.filter((b) => !b.paid)

  return {
    month: p.month,
    spending: {
      thisMonth: spendingOfSummary(p.current),
      lastMonth: spendingOfSummary(p.last),
      previousMonth: p.previous,
    },
    budget:
      p.budget.expense.budget > 0
        ? {
            available,
            spent,
            expectedByToday: paceFor({
              budget: available,
              spent,
              today: now,
              month: p.month,
              timeZone,
            }).expected,
            remaining: Math.round((available - spent) * 100) / 100,
          }
        : null,
    netWorth: {
      month: p.netWorth.month,
      total: p.netWorth.total,
      changeAmount: p.netWorth.changeAmount,
      changePercent: p.netWorth.changePercent,
    },
    bills: {
      stillDue: p.recurring.stillDue,
      paid: p.recurring.expenses.length - due.length,
      total: p.recurring.expenses.length,
      nextDue: due.slice(0, 3).map((b) => ({
        merchantName: b.name,
        amount: Math.abs(b.amount),
        expectedDate: b.expectedDate,
      })),
    },
    runway: {
      months: p.runway.runway.months,
      guardrailsFailing: p.runway.guardrails.filter((g) => g.pass === false).length,
      guardrailsUnanswered: p.runway.guardrails.filter((g) => g.pass === null).length,
    },
    goals: p.goals.map((g) => ({
      id: g.id,
      title: g.title,
      kind: g.kind,
      current: g.current,
      target: g.targetValue,
      pct: g.progress?.pct ?? null,
      status: g.progress?.status ?? null,
      pacePerMonth: g.pace?.perMonth ?? null,
    })),
    reviewCount: p.reviewCount,
    monthToReview: p.monthToReview,
    staleFeeds: staleAccounts(p.accounts, now.getTime()),
    business: businessSummary(p.business ?? toBusinessView(null, now, timeZone)),
  }
}

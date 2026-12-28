import { readTimeZone } from '@/lib/finance/user-settings'
import { prisma } from '@/lib/prisma'
import { loadLiveNetWorth } from '@/lib/finance/accounts'
import { computeGoalProgress, sumAccountBalances, type GoalView } from '@/lib/finance/goal-progress'
import { goalCurrent, paceDay, paceNeeded } from '@/lib/finance/goal-kinds'
import { revenueProgress } from '@/lib/finance/business'
import { latestSnapshot } from '@/lib/finance/business-snapshots'
import { contributionFrom } from '@/lib/finance/goal-contribution'
import { loadBudgetMonth } from '@/lib/finance/budget-month'
import { dayInZone } from '@/lib/finance/weekly-allowance'

/**
 * The Goals screen's list, session-free (moved from actions/goals.ts). The
 * screen and the finance API's list_goals both call it.
 */

export const GOAL_ORDER = [{ priority: 'asc' as const }, { createdAt: 'asc' as const }]

/**
 * Today's balances in CAD, keyed by account id, and today's net worth: the
 * Accounts screen's sum (loadLiveNetWorth), so a NET_WORTH goal and
 * the net-worth headline agree. Null when no account has a balance.
 */
async function latestBalances(userId: string) {
  const live = await loadLiveNetWorth(userId)
  if (live.total === null) return null
  return { balances: live.allBalances, netWorth: live.total }
}

/** Goals with their current value, progress and pace. Active by default; `archived` lists the rest. */
export async function listGoalViews(
  userId: string,
  filters?: { archived?: boolean }
): Promise<GoalView[]> {
  const [goals, latest, snapshot, timeZone] = await Promise.all([
    prisma.goal.findMany({
      where: { userId, isActive: !filters?.archived },
      include: {
        accounts: { include: { account: true } },
        category: { select: { id: true, name: true } },
        progress: {
          where: { value: { not: null } },
          orderBy: [{ recordedAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
      orderBy: GOAL_ORDER,
    }),
    latestBalances(userId),
    latestSnapshot(userId),
    readTimeZone(userId),
  ])

  const today = new Date()

  // The Budget screen's own month, so a goal and its line show one figure.
  const budget = goals.some((g) => g.category)
    ? await loadBudgetMonth(userId, dayInZone(today, timeZone).slice(0, 7))
    : null

  return goals.map((goal) => {
    const linked = goal.accounts.map((l) => l.account)
    const manual = goal.progress[0] ?? null

    const linkedBalances = !latest
      ? null
      : goal.scope === 'ALL_ACCOUNTS'
        ? latest.netWorth
        : sumAccountBalances(
            linked.map((a) => ({ balance: latest.balances.get(a.id) ?? 0, type: a.type }))
          )

    const revenue =
      goal.kind === 'REVENUE' ? revenueProgress(goal.targetUnit, snapshot, today, timeZone) : null

    const current = goalCurrent(goal, {
      linkedBalances,
      netWorth: latest?.netWorth ?? null,
      latestManual: manual?.value == null ? null : Number(manual.value),
      revenue: revenue?.current ?? null,
    })

    const targetValue = goal.targetValue === null ? null : Number(goal.targetValue)

    const progress =
      current === null
        ? null
        : computeGoalProgress(
            { targetValue, targetDate: goal.targetDate, status: goal.status },
            current,
            today,
            timeZone
          )

    // A monthly revenue target resets each month, so a pace to a date means nothing.
    const pace =
      current !== null &&
      targetValue !== null &&
      targetValue > 0 &&
      revenue?.detail.period !== 'month'
        ? paceNeeded({
            target: targetValue,
            current,
            targetDate: goal.targetDate,
            today: paceDay(today, timeZone),
          })
        : null

    return {
      id: goal.id,
      title: goal.title,
      kind: goal.kind,
      priority: goal.priority,
      isActive: goal.isActive,
      targetValue,
      targetDate: goal.targetDate ? goal.targetDate.toISOString() : null,
      accountIds: goal.kind === 'SAVINGS' ? linked.map((a) => a.id) : [],
      accountNames: goal.kind === 'SAVINGS' ? linked.map((a) => a.name) : [],
      current,
      latestManualAt: manual ? manual.recordedAt.toISOString() : null,
      progress,
      pace,
      revenue: revenue?.detail ?? null,
      contribution: goal.category && budget ? contributionFrom(budget, goal.category) : null,
    }
  })
}

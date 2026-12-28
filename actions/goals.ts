'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { recordAudit } from '@/lib/finance/audit'
import { getCurrentUserId } from '@/actions/finance/auth'
import { movePriorities, type GoalFormInput, type GoalView } from '@/lib/finance/goal-progress'
import { GOAL_ORDER, listGoalViews } from '@/lib/finance/goals'
import { isCalendarDay } from '@/lib/finance/calendar-day'
import { readTimeZone } from '@/lib/finance/user-settings'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import {
  archiveGoal as archiveGoalFor,
  createGoal as createGoalFor,
  deleteGoal as deleteGoalFor,
  nextGoalPriority,
  updateGoal as updateGoalFor,
} from '@/lib/finance/mutations'

const ORDER = GOAL_ORDER

function revalidate() {
  revalidatePath('/goals')
  revalidatePath('/')
}

/** Parses YYYY-MM-DD as a UTC date, which is how @db.Date columns read back. */
function toDate(value: string | null): Date | null {
  return value ? new Date(`${value}T00:00:00Z`) : null
}

/** Goals with their current value, progress and pace. Active by default; `archived` lists the rest. */
export async function listGoals(filters?: { archived?: boolean }): Promise<GoalView[]> {
  const userId = await getCurrentUserId()
  return listGoalViews(userId, filters)
}

/** Delegates to lib/finance/mutations.ts createGoal, shared with the finance API. */
export async function createGoal(raw: GoalFormInput) {
  const userId = await getCurrentUserId()
  const result = await createGoalFor(userId, raw, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidate()
  return { id: result.result.id }
}

export async function updateGoal(id: string, raw: GoalFormInput) {
  const userId = await getCurrentUserId()
  const result = await updateGoalFor(userId, id, raw, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidate()
  return { success: true as const }
}

/** Archive keeps the goal and its history; it leaves every active list. */
export async function archiveGoal(id: string) {
  const userId = await getCurrentUserId()
  const result = await archiveGoalFor(userId, id, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidate()
  return { success: true as const }
}

/** Deletes an archived goal and its history for good. Active goals are refused. */
export async function deleteGoal(id: string) {
  const userId = await getCurrentUserId()
  const result = await deleteGoalFor(userId, id, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidate()
  return { success: true as const }
}

/** Restores an archived goal to the bottom of the active list. */
export async function restoreGoal(id: string) {
  const userId = await getCurrentUserId()
  await prisma.$transaction(async (tx) => {
    const before = await tx.goal.findFirst({
      where: { id, userId, isActive: false },
      select: { isActive: true, priority: true },
    })
    if (!before) throw new Error('Goal not found')
    const after = { isActive: true, priority: await nextGoalPriority(userId, tx) }
    await tx.goal.updateMany({ where: { id, userId }, data: after })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'restore_goal',
      entityType: 'goal',
      entityId: id,
      before,
      after,
    })
  })
  revalidate()
  return { success: true as const }
}

/** Moves an active goal one place up or down, renumbering priorities in order. */
export async function moveGoal(id: string, direction: 'up' | 'down') {
  const userId = await getCurrentUserId()
  if (direction !== 'up' && direction !== 'down') throw new Error('Unknown direction')

  await prisma.$transaction(async (tx) => {
    const goals = await tx.goal.findMany({
      where: { userId, isActive: true },
      orderBy: ORDER,
      select: { id: true, priority: true },
    })
    const current = new Map(goals.map((g) => [g.id, g.priority]))
    const changes = movePriorities(
      goals.map((g) => g.id),
      id,
      direction
    ).filter((c) => current.get(c.id) !== c.priority)
    if (changes.length === 0) return

    for (const c of changes) {
      await tx.goal.updateMany({ where: { id: c.id, userId }, data: { priority: c.priority } })
    }
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'move_goal',
      entityType: 'goal',
      entityId: id,
      before: { priorities: changes.map((c) => ({ id: c.id, priority: current.get(c.id) })) },
      after: { priorities: changes.map((c) => ({ id: c.id, priority: c.priority })) },
    })
  })

  revalidate()
  return { success: true as const }
}

/** Records a hand-entered value for a CUSTOM goal. `date` is YYYY-MM-DD, today when omitted. */
export async function recordGoalValue(id: string, value: number, date?: string) {
  const userId = await getCurrentUserId()
  if (!Number.isFinite(value)) throw new Error('Enter a number')
  if (date !== undefined && !isCalendarDay(date)) throw new Error('Pick a valid date')

  const goal = await prisma.goal.findFirst({
    where: { id, userId },
    select: { id: true, kind: true },
  })
  if (!goal) throw new Error('Goal not found')
  if (goal.kind !== 'CUSTOM') throw new Error('Only custom goals take a value by hand')

  // Today where the user is: a UTC day is already tomorrow on a Canadian evening.
  const day = date ?? dayInZone(new Date(), await readTimeZone(userId))

  await prisma.$transaction(async (tx) => {
    const entry = await tx.goalProgress.create({
      data: {
        goalId: goal.id,
        recordedAt: toDate(day)!,
        value,
      },
      select: { id: true, recordedAt: true, value: true },
    })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'record_goal_value',
      entityType: 'goal',
      entityId: goal.id,
      after: entry,
    })
  })

  revalidate()
  return { success: true as const }
}

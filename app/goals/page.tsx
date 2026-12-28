'use client'

import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { useState } from 'react'
import { Archive, Plus, Target } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { GoalCard, type GoalCardActions } from '@/components/goals/goal-card'
import { GoalDeleteDialog } from '@/components/goals/goal-delete-dialog'
import { GoalFormModal } from '@/components/goals/goal-form-modal'
import { GoalValueModal } from '@/components/goals/goal-value-modal'
import { useArchiveGoal, useGoals, useMoveGoal, useRestoreGoal } from '@/hooks/use-goals'
import { errorText } from '@/lib/error-text'
import type { GoalView } from '@/lib/finance/goal-progress'

type View = 'active' | 'archived'

const PRIMARY =
  'inline-flex min-h-11 items-center gap-2 rounded-control bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

export default function Goals() {
  const [view, setView] = useState<View>('active')
  const archived = view === 'archived'
  const { data, isLoading, refetch } = useGoals(archived)
  const move = useMoveGoal()
  const archive = useArchiveGoal()
  const restore = useRestoreGoal()

  const [editingGoal, setEditingGoal] = useState<GoalView | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [valueGoal, setValueGoal] = useState<GoalView | null>(null)
  const [deletingGoal, setDeletingGoal] = useState<GoalView | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const openNew = () => {
    setEditingGoal(null)
    setFormOpen(true)
  }

  const run = (p: Promise<unknown>) => {
    setActionError(null)
    p.catch((e: unknown) => setActionError(errorText(e, 'Could not update the goal')))
  }

  const actions: GoalCardActions = {
    onEdit: (g) => {
      setEditingGoal(g)
      setFormOpen(true)
    },
    onUpdateValue: setValueGoal,
    onMove: (g, dir) => run(move.mutateAsync([g.id, dir])),
    onArchive: (g) => run(archive.mutateAsync([g.id])),
    onRestore: (g) => run(restore.mutateAsync([g.id])),
    onDelete: setDeletingGoal,
  }

  const goals = data ?? []

  return (
    <AppShell
      title="Goals"
      actions={
        <button
          type="button"
          onClick={openNew}
          aria-label="New goal"
          className="inline-flex size-11 items-center justify-center rounded-control text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Plus className="size-5" aria-hidden="true" />
        </button>
      }
    >
      <div className="mb-4 max-w-xs">
        <Segmented<View>
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ]}
          value={view}
          onChange={setView}
        />
      </div>

      <div className="mb-4 empty:hidden">
        <ExchangeRateNotice />
      </div>

      {actionError ? (
        <p role="alert" className="mb-4 text-sm text-negative">
          {actionError}
        </p>
      ) : null}

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading goals">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-44 rounded-card" />
          ))}
        </div>
      ) : !data ? (
        <div className="rounded-card border border-line bg-surface">
          <LoadError title="Could not load your goals" onRetry={() => void refetch()} />
        </div>
      ) : goals.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {goals.map((goal, i) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              index={i}
              isFirst={i === 0}
              isLast={i === goals.length - 1}
              actions={actions}
            />
          ))}
        </div>
      ) : archived ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState
            icon={Archive}
            title="No archived goals"
            description="Goals you archive show up here, ready to restore."
            action={
              <button type="button" onClick={() => setView('active')} className={PRIMARY}>
                Show active goals
              </button>
            }
          />
        </div>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState
            icon={Target}
            title="No goals yet"
            description="Set a target for savings, net worth or anything you track by hand."
            action={
              <button type="button" onClick={openNew} className={PRIMARY}>
                <Plus className="size-4" aria-hidden="true" />
                New goal
              </button>
            }
          />
        </div>
      )}

      <GoalFormModal open={formOpen} goal={editingGoal} onClose={() => setFormOpen(false)} />
      <GoalValueModal goal={valueGoal} onClose={() => setValueGoal(null)} />
      <GoalDeleteDialog goal={deletingGoal} onClose={() => setDeletingGoal(null)} />
    </AppShell>
  )
}

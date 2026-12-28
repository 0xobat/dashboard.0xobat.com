'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { BudgetBucket } from '@prisma/client'
import { Check, ChevronDown } from 'lucide-react'
import type { BudgetGroupMember } from '@/actions/finance/budget'
import { signedWhole } from '@/components/dashboard/format'
import { Amount } from '@/components/ui/amount'
import { ProgressBar, type ProgressTone } from '@/components/ui/progress-bar'
import type { BudgetLine } from '@/lib/finance/budget'
import type { GoalView } from '@/lib/finance/goal-progress'
import {
  bucketTarget,
  isUnused,
  landedState,
  type BudgetBucketView,
} from '@/lib/finance/budget-buckets'
import { cn } from '@/lib/utils'
import { BudgetAmountInput } from './budget-amount-input'
import { GoalProgressLines } from './goal-progress-lines'

const TONE: Record<BudgetBucket, ProgressTone> = {
  FIXED: 'neutral',
  BUILD: 'positive',
  GOALS: 'blue',
  SPENDING: 'accent',
}

const ROW = 'flex flex-col gap-1.5 border-t border-line py-2.5'

function TargetInput({ month, line }: { month: string; line: BudgetLine }) {
  return (
    <BudgetAmountInput
      quiet
      month={month}
      kind={line.kind}
      id={line.id}
      name={line.name}
      amount={line.budget}
      hasBudget={line.hasBudget}
    />
  )
}

function SpendRow({
  month,
  line,
  tone,
  members,
  goals,
}: {
  month: string
  line: BudgetLine
  tone: ProgressTone
  members: BudgetGroupMember[]
  goals: GoalView[]
}) {
  const available = line.budget + line.rolloverIn
  const budgeted = line.hasBudget || line.rolloverIn !== 0
  const over = budgeted && line.remaining < 0
  const notes: React.ReactNode[] = []
  if (over) {
    notes.push(
      <span key="over" className="text-negative">
        <Amount value={-line.remaining} /> over
      </span>
    )
  }
  if (line.rolloverIn !== 0) {
    notes.push(
      <span key="rollover">
        <Amount value={line.rolloverIn} signed className="text-muted" /> carried in
      </span>
    )
  }
  if (line.actual < 0) notes.push(<span key="refund">Refunds above spending</span>)

  return (
    <li className={ROW}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] text-text">{line.name}</p>
          {notes.length > 0 ? (
            <p className="flex flex-wrap gap-x-3 text-[13px] text-muted">{notes}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1 text-sm">
          <Amount value={line.actual} className={over ? 'text-negative' : 'text-text'} />
          {line.hasBudget ? <span className="text-muted">of</span> : null}
          <TargetInput month={month} line={line} />
        </div>
      </div>
      {available > 0 ? (
        <ProgressBar
          label={`${line.name} budget spent`}
          value={line.actual}
          max={available}
          tone={tone}
          overLimit
          size="sm"
        />
      ) : null}
      {members.length > 0 ? (
        <ul className="flex flex-col gap-1 pl-3 text-[13px] text-muted">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">{m.name}</span>
              <Amount value={m.actual} className="shrink-0" />
            </li>
          ))}
        </ul>
      ) : null}
      <GoalProgressLines goals={goals} tone={tone} />
    </li>
  )
}

function TransferRow({
  month,
  line,
  tone,
  goals,
}: {
  month: string
  line: BudgetLine
  tone: ProgressTone
  goals: GoalView[]
}) {
  const { done, due, takenOut } = landedState(line)
  return (
    <li className={ROW}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] text-text">{line.name}</p>
          <p className="flex flex-wrap gap-x-3 text-[13px] text-muted">
            {done ? (
              <span>Landed</span>
            ) : due > 0 ? (
              <span>
                <Amount value={due} /> due
              </span>
            ) : takenOut === 0 ? (
              <span>Nothing landed</span>
            ) : null}
            {takenOut > 0 ? (
              <span>
                <Amount value={takenOut} /> taken out
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1 text-sm">
          {done ? (
            <Check size={18} strokeWidth={2.25} aria-hidden="true" className="text-positive" />
          ) : null}
          <Amount value={line.actual} className={done ? 'font-medium text-text' : 'text-text'} />
          {line.hasBudget ? <span className="text-muted">of</span> : null}
          <TargetInput month={month} line={line} />
        </div>
      </div>
      <GoalProgressLines goals={goals} tone={tone} />
    </li>
  )
}

export function BudgetBucketCard({
  month,
  bucket,
  members,
  goals,
  collapsed,
  onToggle,
  firstRun = false,
}: {
  month: string
  bucket: BudgetBucketView
  members: Record<string, BudgetGroupMember[]>
  /** Goals by the category that feeds them. */
  goals: Map<string, GoalView[]>
  collapsed: boolean
  onToggle: () => void
  /** The month had no budget when it was opened: its unused rows start shown. */
  firstRun?: boolean
}) {
  const [showUnused, setShowUnused] = useState(firstRun)
  const spend = bucket.kind === 'spend'
  // Build and Goals are short lists where a line at zero is the point.
  const unused = spend ? bucket.lines.filter((l) => isUnused(l) && !goals.has(l.id)) : []
  const shown = showUnused ? bucket.lines : bucket.lines.filter((l) => !unused.includes(l))
  const { actual } = bucket.totals
  const target = bucketTarget(bucket.totals)
  const bodyId = `budget-lines-${bucket.key}`

  return (
    <section
      aria-labelledby={`budget-${bucket.key}`}
      className="rounded-card border border-line bg-surface px-4 py-2 sm:px-6"
    >
      <h2 id={`budget-${bucket.key}`}>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex min-h-11 w-full items-center gap-2 rounded-control text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              '-ml-1 h-5 w-5 shrink-0 text-muted transition-transform motion-reduce:transition-none',
              collapsed && '-rotate-90'
            )}
          />
          <span className="min-w-0 flex-1 truncate text-lg font-semibold text-text">
            {bucket.label}
          </span>
          <span className="shrink-0 text-[15px] font-medium text-muted tabular-nums">
            <span className="text-text">{signedWhole(actual)}</span>
            {target === null ? ', no target' : ` of ${signedWhole(target)}`}
          </span>
        </button>
      </h2>
      {target !== null ? (
        <div className="pt-1 pb-3">
          <ProgressBar
            label={`${bucket.label} total`}
            value={actual}
            max={target}
            tone={TONE[bucket.key]}
            overLimit={spend}
          />
        </div>
      ) : null}
      <div id={bodyId} hidden={collapsed}>
        <ul className="flex flex-col">
          {shown.map((line) =>
            spend ? (
              <SpendRow
                key={line.key}
                month={month}
                line={line}
                tone={TONE[bucket.key]}
                goals={goals.get(line.id) ?? []}
                members={(members[line.id] ?? []).filter(
                  (m) => m.actual !== 0 && line.kind === 'group'
                )}
              />
            ) : (
              <TransferRow
                key={line.key}
                month={month}
                line={line}
                tone={TONE[bucket.key]}
                goals={goals.get(line.id) ?? []}
              />
            )
          )}
        </ul>
        {shown.length === 0 && unused.length === 0 ? (
          <p className="border-t border-line py-1 text-sm text-muted">
            No categories in {bucket.label} yet.{' '}
            <Link
              href="/settings/categories"
              className="inline-flex min-h-11 items-center rounded-control font-medium text-accent hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              Choose categories for {bucket.label}
            </Link>
          </p>
        ) : null}
        {unused.length > 0 ? (
          <button
            type="button"
            aria-expanded={showUnused}
            onClick={() => setShowUnused((v) => !v)}
            className="flex min-h-11 w-full items-center border-t border-line text-sm font-medium text-accent hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {showUnused ? 'Hide unused' : `Show unused (${unused.length})`}
          </button>
        ) : null}
      </div>
    </section>
  )
}

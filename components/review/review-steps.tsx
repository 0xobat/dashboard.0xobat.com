'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Landmark, Loader2, Minus, PiggyBank, Target, TrendingUp, Wallet } from 'lucide-react'
import { saveNWSnapshots } from '@/actions/finance'
import type { MonthClose } from '@/actions/finance/monthly-review'
import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { ReconnectButton } from '@/components/finance/reconnect-button'
import { Amount, formatAmount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { Skeleton } from '@/components/ui/loading-skeleton'
import { ProgressBar } from '@/components/ui/progress-bar'
import { invalidateBalances } from '@/hooks/report-queries'
import { useAccounts } from '@/hooks/use-accounts'
import { useSyncBanks } from '@/hooks/use-plaid'
import { BASE_CURRENCY } from '@/lib/finance/currency'
import type { Blocker } from '@/lib/finance/month-close'
import { closeBalanceNote } from '@/lib/finance/month-close-view'
import { budgetAvailable, type MonthTotals, type ReviewFigures } from '@/lib/finance/monthly-review'
import { flipBalanceSign, isBalanceDraft, parseBalanceInput } from '@/lib/finance/snapshot-months'
import { cn } from '@/lib/utils'
import { formatRate } from '@/components/dashboard/format'

/** "Up $120.00", "Down $40.00" or "No change": the words carry the direction, not colour. */
function changeText(n: number): string {
  if (!Number.isFinite(n) || n === 0) return 'No change'
  return `${n > 0 ? 'Up' : 'Down'} ${formatAmount(n)}`
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-sm font-medium text-muted">{children}</h3>
}

// ----------------------------------------------------------------------------
// 0. Balances (the month close)
// ----------------------------------------------------------------------------

const PILL_BUTTON =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-chip px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60'

function blockerText(b: Blocker): string {
  if (b.kind === 'reconnect') return 'Needs reconnecting'
  if (b.kind === 'not-synced') return 'Not synced since the month ended'
  if (b.kind === 'rate-missing') return 'Exchange rate for this month has not loaded yet'
  return 'No month-end balance'
}

function SyncButton({ plaidItemId, name }: { plaidItemId: string; name: string }) {
  const sync = useSyncBanks()
  return (
    <button
      type="button"
      onClick={() => sync.mutate(plaidItemId)}
      disabled={sync.isPending}
      aria-label={`Sync ${name}`}
      className={cn(PILL_BUTTON, 'bg-accent text-accent-ink hover:bg-accent-hover')}
    >
      {sync.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      Sync
    </button>
  )
}

/** A balance box for an account the close cannot fill from Plaid. */
function ManualBalanceBox({
  month,
  accountId,
  name,
}: {
  month: string
  accountId: string
  name: string
}) {
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const inputId = `close-balance-${accountId}`

  const onChange = (next: string) => {
    if (!isBalanceDraft(next)) return
    setValue(next)
    setInvalid(false)
  }

  const onSave = async () => {
    const parsed = parseBalanceInput(value)
    if (typeof parsed !== 'number') {
      setInvalid(true)
      return
    }
    setSaving(true)
    try {
      await saveNWSnapshots(month, [{ accountId, balance: parsed }])
      await invalidateBalances(queryClient)
    } catch {
      toast.error(`Could not save the balance for ${name}`)
    } finally {
      setSaving(false)
    }
  }

  const negative = value.startsWith('-')
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <label htmlFor={inputId} className="sr-only">
        Month-end balance for {name}
      </label>
      {/* The iPhone decimal keypad has no minus key, so the sign is a button. */}
      <button
        type="button"
        aria-label={`Negative balance for ${name}`}
        aria-pressed={negative}
        onClick={() => onChange(flipBalanceSign(value))}
        className={cn(
          'flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-line text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          negative && 'border-line-strong bg-surface-3 text-text'
        )}
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="relative w-[132px] shrink-0">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
        >
          $
        </span>
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0"
          aria-invalid={invalid || undefined}
          className="h-11 w-full rounded-control border border-line-strong bg-bg pr-3 pl-7 text-right text-base text-text tabular-nums placeholder:text-faint focus:border-accent aria-invalid:border-negative"
        />
      </div>
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className={cn(PILL_BUTTON, 'bg-accent text-accent-ink hover:bg-accent-hover')}
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        Save
      </button>
      {invalid ? (
        <span role="alert" className="w-full text-[13px] text-negative">
          Enter a number, with a minus sign if it is overdrawn.
        </span>
      ) : null}
    </div>
  )
}

/**
 * The first review step: what blocks the close, then each account's
 * month-end balance and where it came from. Marking the month reviewed
 * writes the Plaid-derived ones.
 */
export function BalancesStep({
  month,
  close,
  blockers,
  isLoading,
  onRetry,
}: {
  month: string
  close: MonthClose | undefined
  /** The blockers that stop marking this month (none when the saved figures are kept). */
  blockers: Blocker[]
  isLoading: boolean
  onRetry: () => void
}) {
  // The close lists balances without their currency; the accounts already loaded carry it.
  const { data: accounts } = useAccounts()
  const currencyOf = new Map((accounts ?? []).map((a) => [a.id, a.currency]))
  if (isLoading) {
    return (
      <div aria-busy="true" className="flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-4 w-16 shrink-0" />
          </div>
        ))}
      </div>
    )
  }
  if (!close) return <LoadError title="Could not load this month's balances" onRetry={onRetry} />
  if (blockers.length === 0 && close.balances.length === 0) {
    return (
      <EmptyState
        icon={Landmark}
        title="No accounts for this month"
        description="Add an account to record its month-end balance."
        action={
          <Link href="/accounts" className="font-medium text-accent">
            Open accounts
          </Link>
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-6">
      <ExchangeRateNotice />
      {blockers.length > 0 ? (
        <div className="flex flex-col gap-1">
          <SubHeading>Before this month can close</SubHeading>
          <ul className="flex flex-col divide-y divide-line">
            {blockers.map((b) => (
              <li
                key={`${b.kind}-${b.id}`}
                className="flex flex-col gap-2 py-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-base text-text">{b.name}</span>
                  <span className="text-[13px] text-negative">{blockerText(b)}</span>
                </div>
                {b.kind === 'reconnect' ? (
                  <ReconnectButton
                    plaidItemId={b.id}
                    name={b.name}
                    className="self-start sm:self-auto"
                  />
                ) : b.kind === 'not-synced' ? (
                  <span className="self-start sm:self-auto">
                    <SyncButton plaidItemId={b.id} name={b.name} />
                  </span>
                ) : b.kind === 'manual-missing' ? (
                  <ManualBalanceBox month={month} accountId={b.id} name={b.name} />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {close.balances.length > 0 ? (
        <div className="flex flex-col gap-1">
          <SubHeading>Month-end balances</SubHeading>
          <ul className="flex flex-col divide-y divide-line">
            {close.balances.map((b) => {
              // Balances are in each account's own currency: say which when it is not CAD.
              const currency = currencyOf.get(b.accountId) || BASE_CURRENCY
              return (
                <li
                  key={b.accountId}
                  className="flex items-start justify-between gap-4 py-3 last:pb-0"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-base text-text">{b.name}</span>
                    <span className="text-[13px] text-muted">{closeBalanceNote(b)}</span>
                  </div>
                  <span className="flex shrink-0 items-baseline gap-1.5">
                    <Amount value={b.balance} currency={currency} className="text-base text-text" />
                    {currency !== BASE_CURRENCY ? (
                      <span className="text-[13px] text-muted">{currency}</span>
                    ) : null}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

// ----------------------------------------------------------------------------
// 1. Totals vs last month
// ----------------------------------------------------------------------------

const TOTAL_ROWS: { key: keyof MonthTotals; label: string }[] = [
  { key: 'income', label: 'Income' },
  { key: 'expense', label: 'Spending' },
  { key: 'net', label: 'Left over' },
]

export function TotalsStep({ figures }: { figures: ReviewFigures }) {
  const { thisMonth, lastMonth, change } = figures.totals
  if (thisMonth.income === 0 && thisMonth.expense === 0) {
    return (
      <EmptyState
        icon={Wallet}
        title="No transactions this month"
        description="Import or sync this month to see its totals."
        action={
          <Link href="/settings/import" className="font-medium text-accent">
            Import transactions
          </Link>
        }
      />
    )
  }
  const saving = figures.saving
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col divide-y divide-line">
        {TOTAL_ROWS.map(({ key, label }) => (
          <div
            key={key}
            className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-base text-text">{label}</span>
              <span className="text-[13px] text-muted">
                Last month <Amount value={lastMonth[key]} />
              </span>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <Amount
                value={thisMonth[key]}
                signed={key === 'income'}
                className="text-lg font-semibold text-text"
              />
              <span className="text-[13px] text-muted">{changeText(change[key])}</span>
            </div>
          </div>
        ))}
      </div>
      {saving ? (
        <div className="flex flex-col gap-1">
          <SubHeading>Saving and investing</SubHeading>
          <div className="flex flex-col divide-y divide-line">
            {SAVING_ROWS.map(({ key, label }) => (
              <div key={key} className="flex items-start justify-between gap-4 py-3 last:pb-0">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-base text-text">{label}</span>
                  <span className="text-[13px] text-muted">
                    Last month <Amount value={saving.lastMonth[key]} signed />
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <Amount
                    value={saving.thisMonth[key]}
                    signed
                    className="text-lg font-semibold text-text"
                  />
                  <span className="text-[13px] text-muted">{changeText(saving.change[key])}</span>
                </div>
              </div>
            ))}
            <div className="flex items-start justify-between gap-4 py-3 last:pb-0">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-base text-text">Savings rate</span>
                <span className="text-[13px] text-muted">
                  Last month {rateText(saving.lastMonth.savingsRate)}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="text-lg font-semibold text-text tabular-nums">
                  {rateText(saving.thisMonth.savingsRate)}
                </span>
                <span className="text-[13px] text-muted">
                  {pointsText(saving.change.savingsRate)}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

const SAVING_ROWS: { key: 'saved' | 'invested'; label: string }[] = [
  { key: 'saved', label: 'Saved' },
  { key: 'invested', label: 'Invested' },
]

function rateText(rate: number | null): string {
  return rate === null || !Number.isFinite(rate) ? '—' : formatRate(rate)
}

/** "Up 3 points", "Down 2 points" or "No change". */
function pointsText(points: number | null): string {
  if (points === null || !Number.isFinite(points)) return 'No comparison'
  const p = Math.round(Math.abs(points))
  if (p === 0) return 'No change'
  return `${points > 0 ? 'Up' : 'Down'} ${p} ${p === 1 ? 'point' : 'points'}`
}

// ----------------------------------------------------------------------------
// 2. Biggest categories and changes
// ----------------------------------------------------------------------------

export function CategoriesStep({ figures, month }: { figures: ReviewFigures; month: string }) {
  const { topCategories, topChanges } = figures
  if (topCategories.length === 0 && topChanges.length === 0) {
    return (
      <EmptyState
        icon={TrendingUp}
        title="No spending to compare"
        description="Categorise this month's transactions to see where the money went."
        action={
          <Link
            href={`/transactions?uncategorized=true&month=${month}`}
            className="font-medium text-accent"
          >
            Review transactions
          </Link>
        }
      />
    )
  }
  const max = topCategories[0]?.amount ?? 0
  const [y, m] = month.split('-').map(Number) as [number, number]
  const from = `${month}-01`
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)

  return (
    <div className="flex flex-col gap-6">
      {topCategories.length > 0 ? (
        <div className="flex flex-col gap-3">
          <SubHeading>Biggest categories</SubHeading>
          <ul className="flex flex-col gap-3">
            {topCategories.map((c) => (
              <li key={c.categoryId}>
                <Link
                  href={`/transactions?category=${c.categoryId}&from=${from}&to=${to}`}
                  className="-mx-2 flex min-h-11 flex-col justify-center gap-1.5 rounded-control px-2 py-1 hover:bg-surface-2"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-base text-text">{c.name}</span>
                    <Amount value={c.amount} className="shrink-0 text-base text-text" />
                  </span>
                  <ProgressBar
                    label={`${c.name} spending`}
                    value={c.amount}
                    max={max}
                    tone="accent"
                    size="sm"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {topChanges.length > 0 ? (
        <div className="flex flex-col gap-1">
          <SubHeading>Biggest changes from last month</SubHeading>
          <ul className="flex flex-col divide-y divide-line">
            {topChanges.map((c) => (
              <li key={c.categoryId} className="flex items-start justify-between gap-4 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-base text-text">{c.name}</span>
                  <span className="text-[13px] text-muted">
                    <Amount value={c.lastMonth} /> last month
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <Amount value={c.thisMonth} className="text-base text-text" />
                  <span
                    className={cn('text-[13px]', c.change > 0 ? 'text-negative' : 'text-positive')}
                  >
                    {changeText(c.change)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

// ----------------------------------------------------------------------------
// 3. Budget hits and misses
// ----------------------------------------------------------------------------

type BudgetLines = NonNullable<ReviewFigures['budget']>['hits']

function BudgetList({ lines, over }: { lines: BudgetLines; over: boolean }) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {lines.map((l) => (
        <li key={l.key} className="flex flex-col gap-1.5 py-3">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-base text-text">{l.name}</span>
            <span className="shrink-0 text-[13px] text-muted">
              <Amount value={l.actual} /> of <Amount value={budgetAvailable(l)} />
            </span>
          </span>
          <ProgressBar
            label={`${l.name} budget spent`}
            value={l.actual}
            max={budgetAvailable(l)}
            tone={over ? 'negative' : 'positive'}
            overLimit
            size="sm"
          />
          <span className={cn('text-[13px]', over ? 'text-negative' : 'text-muted')}>
            <Amount value={Math.abs(l.remaining)} /> {over ? 'over' : 'left'}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function BudgetStep({ figures }: { figures: ReviewFigures }) {
  const { budget } = figures
  if (!budget || (budget.hits.length === 0 && budget.misses.length === 0)) {
    return (
      <EmptyState
        icon={PiggyBank}
        title="No budget for this month"
        description="Set budget amounts to see hits and misses here."
        action={
          <Link href="/budget" className="font-medium text-accent">
            Open budget
          </Link>
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <SubHeading>Over budget ({budget.misses.length})</SubHeading>
        {budget.misses.length > 0 ? (
          <BudgetList lines={budget.misses} over />
        ) : (
          <p className="py-2 text-sm text-muted">Nothing went over budget.</p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <SubHeading>Within budget ({budget.hits.length})</SubHeading>
        {budget.hits.length > 0 ? (
          <BudgetList lines={budget.hits} over={false} />
        ) : (
          <p className="py-2 text-sm text-muted">No line stayed within budget.</p>
        )}
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// 4. Net worth change
// ----------------------------------------------------------------------------

export function NetWorthStep({ figures }: { figures: ReviewFigures }) {
  const { start, end, change } = figures.netWorth
  if (end === null) {
    return (
      <EmptyState
        icon={TrendingUp}
        title="No month-end balances yet"
        description="Add this month's balances to see how net worth moved."
        action={
          <Link href="/accounts" className="font-medium text-accent">
            Open accounts
          </Link>
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-muted">Net worth at month end</span>
        <Amount value={end} className="text-[28px] font-semibold text-text lg:text-[36px]" />
        {change !== null ? (
          <span className={cn('text-sm', change >= 0 ? 'text-positive' : 'text-negative')}>
            {changeText(change)} this month
          </span>
        ) : null}
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t border-line pt-3">
        <span className="text-sm text-muted">Start of month</span>
        {start !== null ? (
          <Amount value={start} className="text-base text-text" />
        ) : (
          <span className="text-sm text-muted">No balances for the month before</span>
        )}
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------
// 5. Goal progress
// ----------------------------------------------------------------------------

export function GoalsStep({ figures }: { figures: ReviewFigures }) {
  if (figures.goals.length === 0) {
    return (
      <EmptyState
        icon={Target}
        title="No goals yet"
        description="Add a goal to track it in each review."
        action={
          <Link href="/goals" className="font-medium text-accent">
            Add a goal
          </Link>
        }
      />
    )
  }
  return (
    <ul className="flex flex-col divide-y divide-line">
      {figures.goals.map((g) => (
        <li key={g.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-base text-text">{g.title}</span>
            <span className="shrink-0 text-[13px] text-muted">
              {g.pct !== null ? `${Math.round(g.pct)}%` : g.target === null ? 'No target' : ''}
            </span>
          </span>
          {g.pct !== null ? (
            <ProgressBar
              label={`${g.title} progress`}
              value={g.pct}
              max={100}
              tone="positive"
              size="sm"
            />
          ) : null}
          <span className="text-[13px] text-muted">
            {g.current === null ? (
              'No figure yet'
            ) : (
              <>
                <Amount value={g.current} />
                {g.target !== null ? (
                  <>
                    {' '}
                    of <Amount value={g.target} />
                  </>
                ) : null}
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

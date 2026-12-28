'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Lock, Minus } from 'lucide-react'
import { saveNWSnapshots } from '@/actions/finance'
import type { NWSnapshotInput } from '@/types/finance'
import type { useAccounts, useNWHistory } from '@/hooks/use-accounts'
import { getNextMonth, getPreviousMonth } from '@/hooks/use-finance-reports'
import { Amount } from '@/components/ui/amount'
import { RetryButton } from '@/components/ui/load-error'
import { invalidateBalances } from '@/hooks/report-queries'
import { balanceTotals } from '@/lib/finance/account-totals'
import { isLiability } from '@/lib/finance/account-types'
import { rateToBase } from '@/lib/finance/currency'
import Link from 'next/link'
import { useExchangeRates } from '@/hooks/use-exchange-rates'
import { useReviewMonths } from '@/hooks/use-monthly-review'
import {
  balanceLock,
  balancePrefill,
  flipBalanceSign,
  isBalanceDraft,
  monthInZone,
  parseBalanceInput,
  plaidPrefillBalance,
  zeroedBalances,
} from '@/lib/finance/snapshot-months'
import { cn } from '@/lib/utils'

type Accounts = NonNullable<ReturnType<typeof useAccounts>['data']>
type History = NonNullable<ReturnType<typeof useNWHistory>['data']>

interface BalanceEditorProps {
  accounts: Accounts
  history: History
}

const STEP_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-chip text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40 disabled:hover:bg-transparent'

/**
 * Month-end balance entry. A month whose review is marked reviewed shows its
 * saved balances read-only; reopening the review unlocks it. Months are read
 * in the user's time zone, as the server does, so both offer the same months. Only
 * this month pre-fills from linked Plaid balances when empty; the month that
 * just ended is filled by its close (the monthly review's Balances step).
 * Turning a saved balance into zero asks first. A leading minus records an
 * overdrawn account; a box with only "-" or "." blocks the save.
 */
export function BalanceEditor({ accounts, history }: BalanceEditorProps) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const currentMonth = monthInZone(new Date(), useTimeZone())
  // Null follows this month, so the editor moves with the user's time zone once it loads.
  const [picked, setMonth] = useState<string | null>(null)
  const month = picked ?? currentMonth
  const [balances, setBalances] = useState<Record<string, string>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle')
  const [confirmZero, setConfirmZero] = useState<string[] | null>(null)
  const [invalid, setInvalid] = useState<string[] | null>(null)

  const reviewMonths = useReviewMonths()
  const reviewed = reviewMonths.data?.some((r) => r.month === month && r.reviewed) ?? false
  // Until review status loads, nothing is editable, so a locked month never flashes open.
  const lock = reviewMonths.isSuccess ? balanceLock(month, currentMonth, reviewed) : 'invalid'
  const editable = lock === null
  const monthData = history.find((h) => h.month === month)
  const saved: Record<string, number> = {}
  for (const snapshot of monthData?.snapshots ?? []) {
    saved[snapshot.accountId] = Number(snapshot.balance)
  }
  const hasSaved = (monthData?.snapshots.length ?? 0) > 0
  const prefill = balancePrefill(month, currentMonth, editable, hasSaved)

  useEffect(() => {
    const next: Record<string, string> = {}
    if (prefill === 'saved') {
      for (const snapshot of monthData?.snapshots ?? []) {
        next[snapshot.accountId] = String(Number(snapshot.balance))
      }
    } else if (prefill === 'plaid') {
      // No snapshots for this month: pre-fill from Plaid balances in the
      // app's sign convention, summing when several PlaidAccounts map to one Account.
      for (const account of accounts) {
        const value = plaidPrefillBalance(account.type, account.plaidAccounts ?? [])
        next[account.id] = value == null ? '' : String(value)
      }
    }
    setBalances(next)
    setStatus('idle')
    setConfirmZero(null)
    setInvalid(null)
  }, [month, monthData, accounts, prefill])

  // Editable months total what is in the boxes; a locked month totals only
  // its saved snapshots, and shows no totals when it has none. Totals are in
  // CAD at the month's rate, as net worth history values the same balances.
  const showTotals = editable || hasSaved
  const { data: fx } = useExchangeRates()
  const { assets, debts } = balanceTotals(
    accounts.map((account) => {
      const parsed = parseBalanceInput(balances[account.id] ?? '')
      return {
        type: account.type,
        balance: editable ? (typeof parsed === 'number' ? parsed : 0) : (saved[account.id] ?? 0),
        baseRate: (fx && rateToBase(fx.rates, account.currency, month)) ?? account.baseRate,
      }
    })
  )

  const handleChange = (accountId: string, value: string) => {
    if (isBalanceDraft(value)) {
      setBalances((prev) => ({ ...prev, [accountId]: value }))
      setStatus('idle')
      setConfirmZero(null)
      setInvalid(null)
    }
  }

  const handleSave = async (zeroConfirmed = false) => {
    if (!editable) return
    const snapshots: NWSnapshotInput[] = []
    const unfinished: string[] = []
    for (const a of accounts) {
      const parsed = parseBalanceInput(balances[a.id] ?? '')
      if (parsed === 'invalid') unfinished.push(a.id)
      else if (parsed != null) snapshots.push({ accountId: a.id, balance: parsed })
    }
    // A lone "-" or "." is never saved as $0; finish or clear it first.
    if (unfinished.length > 0) {
      setInvalid(unfinished)
      setConfirmZero(null)
      return
    }
    setInvalid(null)
    const zeroed = zeroedBalances(
      saved,
      Object.fromEntries(snapshots.map((s) => [s.accountId, s.balance]))
    )
    if (zeroed.length > 0 && !zeroConfirmed) {
      setConfirmZero(zeroed)
      return
    }
    setConfirmZero(null)
    setIsSaving(true)
    setStatus('idle')
    try {
      await saveNWSnapshots(month, snapshots)
      await invalidateBalances(queryClient)
      setStatus('saved')
    } catch (error) {
      console.error('Failed to save snapshots:', error)
      setStatus('error')
    } finally {
      setIsSaving(false)
    }
  }

  const net = assets - debts

  return (
    <section className="rounded-card border border-line bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="balance-editor-body"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[68px] w-full items-center justify-between gap-3 rounded-card px-5 py-3 text-left"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-lg font-semibold text-text">Month-end balances</span>
          <span className="text-sm text-muted">
            Record balances by hand for accounts that don&rsquo;t sync
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('h-5 w-5 shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open ? (
        <div id="balance-editor-body" className="border-t border-line">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <button
              type="button"
              aria-label="Previous month"
              className={STEP_BUTTON}
              onClick={() => setMonth(getPreviousMonth(month))}
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-[15px] font-medium text-text" aria-live="polite">
              {formatMonth(month)}
            </span>
            <button
              type="button"
              aria-label="Next month"
              className={STEP_BUTTON}
              onClick={() => setMonth(getNextMonth(month))}
              disabled={month >= currentMonth}
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {lock === 'reviewed' ? (
            <p className="flex items-start gap-2 border-t border-line px-5 py-3 text-sm text-muted">
              <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Locked because {formatMonth(month)} is reviewed.{' '}
                <Link
                  href={`/review/${month}`}
                  className="text-accent underline-offset-2 hover:underline"
                >
                  Reopen its review
                </Link>{' '}
                to change these balances.
              </span>
            </p>
          ) : null}

          {!reviewMonths.isLoading && !reviewMonths.isSuccess ? (
            <div
              role="status"
              className="flex flex-col items-start border-t border-line px-5 py-3 text-sm text-muted"
            >
              Could not check whether {formatMonth(month)} is reviewed, so its balances can’t be
              edited.
              <RetryButton onRetry={() => void reviewMonths.refetch()} />
            </div>
          ) : null}

          <ul className="divide-y divide-line border-t border-line">
            {accounts.map((account) => {
              const inputId = `balance-${account.id}`
              return (
                <li key={account.id} className="flex min-h-[64px] items-center gap-3 px-5 py-2">
                  <label
                    htmlFor={editable ? inputId : undefined}
                    className="flex min-w-0 flex-1 flex-col gap-0.5"
                  >
                    <span className="truncate text-[15px] font-medium text-text">
                      {account.name}
                    </span>
                    <span className="truncate text-[13px] text-muted">
                      {[account.institution, account.currency !== 'CAD' ? account.currency : null]
                        .filter(Boolean)
                        .join(' · ') || (isLiability(account.type) ? 'Owed' : 'Balance')}
                    </span>
                  </label>
                  {!editable ? (
                    <span className="shrink-0 text-[15px] text-text tabular-nums">
                      {saved[account.id] != null ? (
                        <Amount value={saved[account.id]!} currency={account.currency} />
                      ) : (
                        '—'
                      )}
                    </span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {/* The iPhone decimal keypad has no minus key, so the sign is a button. */}
                      <button
                        type="button"
                        aria-label={`Negative balance for ${account.name}`}
                        aria-pressed={(balances[account.id] ?? '').startsWith('-')}
                        onClick={() =>
                          handleChange(account.id, flipBalanceSign(balances[account.id] ?? ''))
                        }
                        className={cn(
                          'flex h-11 w-11 items-center justify-center rounded-control border border-line text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          (balances[account.id] ?? '').startsWith('-') &&
                            'border-line-strong bg-surface-3 text-text'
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
                          value={balances[account.id] || ''}
                          onChange={(e) => handleChange(account.id, e.target.value)}
                          placeholder="0"
                          aria-invalid={invalid?.includes(account.id) || undefined}
                          className="h-11 w-full rounded-control border border-line-strong bg-bg pr-3 pl-7 text-right text-base text-text tabular-nums placeholder:text-faint focus:border-accent aria-invalid:border-negative"
                        />
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="flex flex-col gap-3 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <div className="flex gap-1.5">
                <dt className="text-muted">Assets</dt>
                <dd className="text-text tabular-nums">
                  {showTotals ? <Amount value={assets} /> : '—'}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt className="text-muted">Debts</dt>
                <dd className="text-text tabular-nums">
                  {showTotals ? <Amount value={debts} /> : '—'}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt className="text-muted">Net worth</dt>
                <dd className="font-medium text-text tabular-nums">
                  {showTotals ? <Amount value={net} /> : '—'}
                </dd>
              </div>
            </dl>
            {editable ? (
              <div className="flex flex-col items-start gap-3 sm:items-end">
                {invalid ? (
                  <p
                    role="alert"
                    className="rounded-control border border-negative bg-negative-soft px-3 py-2 text-sm text-text sm:max-w-[360px]"
                  >
                    Finish or clear{' '}
                    {invalid
                      .map((id) => accounts.find((a) => a.id === id)?.name ?? 'an account')
                      .join(', ')}{' '}
                    before saving. A balance is a number, with a minus sign if it is overdrawn.
                  </p>
                ) : null}
                {confirmZero ? (
                  <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-control border border-negative bg-negative-soft px-3 py-2 text-sm text-text sm:max-w-[360px]"
                  >
                    <span>
                      This sets{' '}
                      {confirmZero.length === 1
                        ? 'a saved balance'
                        : `${confirmZero.length} saved balances`}{' '}
                      to $0:{' '}
                      {confirmZero
                        .map((id) => accounts.find((a) => a.id === id)?.name ?? 'an account')
                        .join(', ')}
                      . Leave a box empty to keep its saved balance.
                    </span>
                    <span className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleSave(true)}
                        className="inline-flex min-h-11 items-center rounded-chip bg-negative px-4 text-sm font-semibold text-bg"
                      >
                        Save with $0
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmZero(null)}
                        className="inline-flex min-h-11 items-center rounded-chip border border-line px-4 text-sm text-text hover:bg-surface-2"
                      >
                        Go back
                      </button>
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center gap-3">
                  <span role="status" className="text-sm">
                    {status === 'saved' ? <span className="text-positive">Saved</span> : null}
                    {status === 'error' ? (
                      <span className="text-negative">Couldn&rsquo;t save. Try again.</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSave()}
                    disabled={isSaving || confirmZero != null}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-chip bg-accent px-5 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
                  >
                    {isSaving ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : null}
                    Save balances
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function formatMonth(monthStr: string) {
  const [y, m] = monthStr.split('-').map(Number)
  if (!y || !m) return monthStr
  return new Date(y, m - 1).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })
}

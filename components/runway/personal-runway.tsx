'use client'

import { PrivateBalance } from '@/components/ui/private-balance'
import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { useState } from 'react'
import Link from 'next/link'
import { CircleCheck, CircleHelp, CircleX, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import type { Guardrail } from '@/lib/finance/guardrails'
import type { PersonalRunwayView } from '@/lib/finance/personal-runway'
import { RUNWAY_BLOCKERS, type RunwayBlocker } from '@/lib/finance/runway-blocker'
import type { SettingsPatch } from '@/actions/finance/settings'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { PageSection } from '@/components/ui/page-section'
import { Skeleton } from '@/components/ui/skeleton'
import { WidgetCard } from '@/components/ui/widget-card'
import { StatusToggle, fieldClass } from '@/components/settings/settings-ui'
import { monthName } from '@/components/dashboard/format'
import { usePersonalRunway, useSetCountsAsRunway, useUpdateSettings } from '@/hooks/use-runway'
import { errorText } from '@/lib/error-text'
import { cn } from '@/lib/utils'

const plural = (n: number) => (n === 1 ? 'month' : 'months')

export function PersonalRunway() {
  const { data, isLoading, refetch } = usePersonalRunway()

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading runway">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="rounded-card border border-line bg-surface">
        <LoadError title="Could not load your runway" onRetry={() => void refetch()} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <ExchangeRateNotice />
      <Headline data={data} />
      <GuardrailList items={data.guardrails} blocker={data.blocker} />
      <RunwayAccounts data={data} />
      <FixedCosts data={data} />
      <Thresholds data={data} />
    </div>
  )
}

const ACTION_LINK =
  'inline-flex min-h-11 items-center rounded-control font-medium text-accent hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

/** "Savings" / "Savings and TFSA" / "Savings, TFSA and RRSP". */
function nameList(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function Headline({ data }: { data: PersonalRunwayView }) {
  const months = data.runway.months
  // Runway with no answer always has a cause; the fallback covers an older cached reply.
  const why = RUNWAY_BLOCKERS[data.blocker ?? 'no-accounts']
  return (
    <WidgetCard title="Personal runway">
      {months === null ? (
        <EmptyState
          icon={Wallet}
          title="No runway yet"
          description={why.description}
          action={
            why.href.startsWith('#') ? (
              <a href={why.href} className={ACTION_LINK}>
                {why.action}
              </a>
            ) : (
              <Link href={why.href} className={ACTION_LINK}>
                {why.action}
              </Link>
            )
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          <span className="text-[28px] leading-tight font-semibold tabular-nums lg:text-[36px]">
            {months.toFixed(1)}{' '}
            <span className="text-base font-normal text-muted">{plural(months)}</span>
          </span>
          <p className="text-sm text-muted">
            <PrivateBalance>
              <Amount value={data.runwayCash} />
            </PrivateBalance>{' '}
            of runway cash over <Amount value={data.runway.avgFixed} /> a month of fixed costs
          </p>
          {data.noBalance.length > 0 ? (
            <p className="text-[13px] text-muted">
              {nameList(data.noBalance)} {data.noBalance.length === 1 ? 'has' : 'have'} no balance
              yet and {data.noBalance.length === 1 ? 'is' : 'are'} not counted.{' '}
              <Link href="/accounts" className={ACTION_LINK}>
                Enter balances
              </Link>
            </p>
          ) : null}
        </div>
      )}
    </WidgetCard>
  )
}

function GuardrailIcon({ pass }: { pass: boolean | null }) {
  if (pass === null) return <CircleHelp size={20} className="text-muted" aria-hidden="true" />
  return pass ? (
    <CircleCheck size={20} className="text-positive" aria-hidden="true" />
  ) : (
    <CircleX size={20} className="text-negative" aria-hidden="true" />
  )
}

function guardrailDetail(g: Guardrail, blocker: RunwayBlocker | null): React.ReactNode {
  if (g.key === 'runway') {
    return g.value === null
      ? RUNWAY_BLOCKERS[blocker ?? 'no-accounts'].short
      : `${g.value.toFixed(1)} ${plural(g.value)}`
  }
  if (g.key === 'chequing') {
    if (g.value === null) return 'No chequing account found'
    return (
      <>
        <PrivateBalance>
          <Amount value={g.value} />
        </PrivateBalance>{' '}
        of <Amount value={g.threshold} />
      </>
    )
  }
  if (g.value === null) return 'No balance for a debt account yet'
  return (
    <>
      <PrivateBalance>
        <Amount value={g.value} />
      </PrivateBalance>{' '}
      owed
    </>
  )
}

function GuardrailList({ items, blocker }: { items: Guardrail[]; blocker: RunwayBlocker | null }) {
  return (
    <PageSection title="Guardrails">
      <ul className="flex flex-col rounded-card border border-line bg-surface">
        {items.map((g) => (
          <li
            key={g.key}
            className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-3 last:border-b-0"
          >
            <GuardrailIcon pass={g.pass} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[15px] text-text">{g.label}</span>
              <span className="text-[13px] text-muted">{guardrailDetail(g, blocker)}</span>
            </div>
            <span
              className={cn(
                'shrink-0 text-sm font-medium',
                g.pass === null ? 'text-muted' : g.pass ? 'text-positive' : 'text-negative'
              )}
            >
              {g.pass === null ? 'No answer yet' : g.pass ? 'Pass' : 'Fail'}
            </span>
          </li>
        ))}
      </ul>
    </PageSection>
  )
}

function RunwayAccounts({ data }: { data: PersonalRunwayView }) {
  const toggle = useSetCountsAsRunway()
  return (
    <div id="runway-accounts" className="scroll-mt-20">
      <PageSection title="Runway accounts" aside="Balance">
        {data.accounts.length === 0 ? (
          <div className="rounded-card border border-line bg-surface">
            <EmptyState
              icon={Wallet}
              title="No cash or investment accounts"
              action={
                <Link
                  href="/settings/accounts"
                  className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
                >
                  Add an account
                </Link>
              }
            />
          </div>
        ) : (
          <ul className="flex flex-col rounded-card border border-line bg-surface">
            {data.accounts.map((a) => (
              <li
                key={a.id}
                className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-2 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] text-text">{a.name}</span>
                  <span className="truncate text-[13px] text-muted">
                    {[a.institution, a.source === 'snapshot' ? 'month-end balance' : null]
                      .filter(Boolean)
                      .join(' · ') || (a.type === 'CASH' ? 'Cash' : 'Investment')}
                  </span>
                </div>
                <span className="shrink-0 text-[15px]">
                  {a.balance === null ? (
                    <span className="text-muted">No balance</span>
                  ) : (
                    <PrivateBalance>
                      <Amount value={a.balance} />
                    </PrivateBalance>
                  )}
                </span>
                <StatusToggle
                  on={a.countsAsRunway}
                  onLabel="Counts"
                  offLabel="Excluded"
                  label={`Count ${a.name} as runway`}
                  onClick={() =>
                    toggle.mutate(
                      { accountId: a.id, value: !a.countsAsRunway },
                      {
                        onError: (e) =>
                          toast.error(errorText(e, `Could not change ${a.name}. Try again.`)),
                      }
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </PageSection>
    </div>
  )
}

function FixedCosts({ data }: { data: PersonalRunwayView }) {
  const months = data.fixedMonths
  return (
    <PageSection title="Fixed costs" aside="3-month average">
      {data.fixedCategories.length === 0 ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState
            title={
              data.blocker === 'no-transactions'
                ? 'No finished month of transactions yet'
                : 'No fixed costs in the last 3 months'
            }
            description={
              data.blocker === 'no-transactions'
                ? 'Fixed costs are read from the last 3 finished months.'
                : 'Runway divides by spending in categories whose budget bucket is Fixed.'
            }
            action={
              data.blocker === 'no-transactions' ? (
                <Link href={RUNWAY_BLOCKERS['no-transactions'].href} className={ACTION_LINK}>
                  {RUNWAY_BLOCKERS['no-transactions'].action}
                </Link>
              ) : (
                <Link href="/settings/categories" className={ACTION_LINK}>
                  Edit categories
                </Link>
              )
            }
          />
        </div>
      ) : (
        <div className="flex flex-col rounded-card border border-line bg-surface">
          <p className="border-b border-line px-5 py-3 text-[13px] text-muted">
            From{' '}
            {months
              .map((m) => monthName(m.month, 'short'))
              .reverse()
              .join(', ')}
          </p>
          <ul>
            {data.fixedCategories.map((c) => (
              <li
                key={c.id}
                className="flex min-h-12 items-center gap-3 border-b border-line px-5 py-2 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-[15px]">{c.name}</span>
                <span className="hidden shrink-0 gap-4 text-[13px] text-muted md:flex">
                  {[...c.byMonth].reverse().map((v, i) => (
                    <Amount key={i} value={v} className="w-24 text-right" />
                  ))}
                </span>
                <Amount value={c.average} className="w-24 shrink-0 text-right text-[15px]" />
              </li>
            ))}
          </ul>
          <div className="flex min-h-12 items-center gap-3 border-t border-line px-5 py-2 font-medium">
            <span className="flex-1">Average a month</span>
            <Amount value={data.runway.avgFixed} className="text-[15px]" />
          </div>
        </div>
      )}
    </PageSection>
  )
}

function MonthsField({
  id,
  label,
  value,
  onSave,
}: {
  id: string
  label: string
  value: number
  onSave: (v: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const commit = () => {
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(n) || n < 0 || n > 36) {
      toast.error('Use a number of months from 0 to 36')
      setDraft(String(value))
      return
    }
    const rounded = Math.round(n * 10) / 10
    setDraft(String(rounded))
    if (rounded !== value) onSave(rounded)
  }
  return (
    <div className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-2">
      <label htmlFor={id} className="min-w-0 flex-1 text-[15px]">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        max={36}
        step={0.1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        className={cn(fieldClass, 'w-24 text-right tabular-nums')}
      />
      <span className="w-14 shrink-0 text-sm text-muted">months</span>
    </div>
  )
}

function Thresholds({ data }: { data: PersonalRunwayView }) {
  const update = useUpdateSettings()
  const save = (patch: SettingsPatch) =>
    update.mutate(patch, {
      onSuccess: () => toast.success('Saved'),
      onError: (e) => toast.error(errorText(e, 'Could not save. Try again.')),
    })
  const s = data.settings

  return (
    <PageSection title="Thresholds">
      <div className="flex flex-col rounded-card border border-line bg-surface">
        <MonthsField
          key={`runway-${s.minRunwayMonths}`}
          id="min-runway"
          label="Runway at least"
          value={s.minRunwayMonths}
          onSave={(v) => save({ minRunwayMonths: v })}
        />
        <MonthsField
          key={`chequing-${s.minChequingMonths}`}
          id="min-chequing"
          label="Chequing at least"
          value={s.minChequingMonths}
          onSave={(v) => save({ minChequingMonths: v })}
        />
        <div className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-2">
          <label htmlFor="chequing-account" className="min-w-0 flex-1 text-[15px]">
            Chequing account
          </label>
          <select
            id="chequing-account"
            value={s.chequingAccountId ?? ''}
            onChange={(e) => save({ chequingAccountId: e.target.value || null })}
            className={cn(fieldClass, 'w-auto max-w-[55%] truncate')}
          >
            <option value="">
              Automatic
              {data.chequing.names.length && !s.chequingAccountId
                ? ` (${data.chequing.names.join(', ')})`
                : ''}
            </option>
            {data.cashAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-h-14 items-center gap-3 px-5 py-2">
          <span className="flex min-w-0 flex-1 flex-col text-[15px]">
            Line of credit paid off
            {data.hasDebtAccount ? null : (
              <span className="text-[13px] text-muted">
                Does not apply: you have no debt account
              </span>
            )}
          </span>
          <StatusToggle
            on={s.requireZeroCredit}
            onLabel="Checked"
            offLabel="Not checked"
            label="Check that the line of credit is paid off"
            onClick={() => save({ requireZeroCredit: !s.requireZeroCredit })}
          />
        </div>
      </div>
    </PageSection>
  )
}

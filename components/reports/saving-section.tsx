'use client'

import Link from 'next/link'
import { Loader2, PiggyBank } from 'lucide-react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useSavingInvesting } from '@/hooks/use-saving'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { formatRate, monthName, monthYear } from '@/components/dashboard/format'
import { cn } from '@/lib/utils'

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  maximumFractionDigits: 0,
})

function signedMoney(n: number): string {
  const v = Number.isFinite(n) ? n : 0
  return `${v < 0 ? '−' : v > 0 ? '+' : ''}${money.format(Math.abs(v))}`
}

const SETTINGS_LINK =
  'inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover'

/**
 * Saving and investing on Reports, under Cash flow: net saved and invested by
 * month (negative when withdrawn), the savings rate line, and totals over the
 * 12 complete months with investment growth against deposits.
 */
export function SavingSection() {
  const { data, isLoading, refetch } = useSavingInvesting()

  return (
    <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 md:p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-xl font-semibold text-text">Saving and investing</h2>
        <span className="text-sm text-muted">Net money into savings and investment accounts</span>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-faint" aria-label="Loading" />
        </div>
      ) : !data ? (
        <LoadError title="Could not load saving and investing" onRetry={() => void refetch()} />
      ) : !data.hasSavingAccounts ? (
        <EmptyState
          icon={PiggyBank}
          title="No savings accounts yet"
          description="Mark which accounts hold savings or investments to see what you put away."
          action={
            <Link href="/settings/accounts" className={SETTINGS_LINK}>
              Set account roles
            </Link>
          }
        />
      ) : (
        <SavingBody data={data} />
      )}
    </section>
  )
}

function SavingBody({
  data,
}: {
  data: NonNullable<ReturnType<typeof useSavingInvesting>['data']>
}) {
  const { months, currentMonth, lastYear, growth } = data
  const chart = months.map((m) => ({
    label: monthName(m.month, 'short'),
    saved: m.saved,
    invested: m.invested,
    // The current month is partial: its rate divides by whatever income has landed so far.
    savingsRate: m.month >= currentMonth ? null : m.savingsRate,
  }))
  const hasValues = months.some((m) => m.saved !== 0 || m.invested !== 0)
  const range = `${monthYear(lastYear.from)} – ${monthYear(lastYear.to)}`

  return (
    <>
      {hasValues ? (
        <div className="flex flex-col gap-2">
          <div
            role="img"
            aria-label={`Saved and invested for the last ${months.length} months${
              lastYear.savingsRate != null
                ? `, savings rate over the last 12 complete months ${formatRate(lastYear.savingsRate)}`
                : ''
            }`}
            className="h-[220px] w-full"
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chart}
                stackOffset="sign"
                margin={{ top: 8, right: 4, bottom: 0, left: 4 }}
              >
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  tick={{ fill: 'var(--faint)', fontSize: 11 }}
                />
                <YAxis yAxisId="money" hide />
                <YAxis
                  yAxisId="rate"
                  orientation="right"
                  hide
                  domain={[-100, 100]}
                  allowDataOverflow
                />
                <ReferenceLine yAxisId="money" y={0} stroke="var(--line-strong)" />
                <Tooltip
                  cursor={{ fill: 'var(--surface-2)' }}
                  contentStyle={{
                    background: 'var(--surface-2)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    color: 'var(--text)',
                    fontSize: 13,
                  }}
                  labelStyle={{ color: 'var(--muted)' }}
                  formatter={(value, name) => {
                    if (name === 'savingsRate') {
                      return [value == null ? '—' : formatRate(Number(value)), 'Savings rate']
                    }
                    return [signedMoney(Number(value)), name === 'saved' ? 'Saved' : 'Invested']
                  }}
                />
                <Bar
                  yAxisId="money"
                  dataKey="saved"
                  name="saved"
                  stackId="moved"
                  fill="var(--blue)"
                  radius={2}
                  maxBarSize={22}
                />
                <Bar
                  yAxisId="money"
                  dataKey="invested"
                  name="invested"
                  stackId="moved"
                  fill="var(--violet)"
                  radius={2}
                  maxBarSize={22}
                />
                <Line
                  yAxisId="rate"
                  dataKey="savingsRate"
                  name="savingsRate"
                  type="monotone"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  dot={{ r: 2.5, fill: 'var(--accent)', strokeWidth: 0 }}
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[13px] text-muted">
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-chip bg-blue" />
              Saved
            </span>
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-chip bg-violet" />
              Invested
            </span>
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="h-0.5 w-4 rounded-chip bg-accent" />
              Savings rate
            </span>
          </div>
          <p className="text-center text-[13px] text-faint">Bars below the line are withdrawals.</p>
        </div>
      ) : (
        <p className="py-6 text-center text-[15px] text-muted">
          Nothing moved into or out of savings in the last 12 months.
        </p>
      )}

      <div className="flex flex-col border-t border-line pt-4">
        <h3 className="text-base font-semibold text-text">Last 12 months</h3>
        <span className="pb-2 text-sm text-muted">{range}</span>
        <TotalRow label="Saved" hint={`${money.format(lastYear.withdrawnFromSavings)} withdrawn`}>
          <Amount value={lastYear.saved} signed className="font-medium" />
        </TotalRow>
        <TotalRow
          label="Invested"
          hint={`${money.format(lastYear.withdrawnFromInvestments)} withdrawn`}
        >
          <Amount value={lastYear.invested} signed className="font-medium" />
        </TotalRow>
        <TotalRow label="Savings rate" hint="Income kept after spending, summed over the months">
          <span className="font-medium">
            {lastYear.savingsRate != null ? formatRate(lastYear.savingsRate) : '—'}
          </span>
        </TotalRow>
        <TotalRow
          label="Investment growth"
          hint={
            growth.growth != null && growth.balanceChange != null
              ? `Balances ${signedMoney(growth.balanceChange)}, of which ${signedMoney(growth.deposits)} deposited`
              : 'Needs a month-end balance for every investment account'
          }
          last
        >
          {growth.growth != null ? (
            <Amount value={growth.growth} signed className="font-medium" />
          ) : (
            <span className="text-muted">—</span>
          )}
        </TotalRow>
      </div>
    </>
  )
}

function TotalRow({
  label,
  hint,
  last,
  children,
}: {
  label: string
  hint: string
  last?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex min-h-[52px] items-center justify-between gap-3 py-2',
        !last && 'border-b border-line'
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span className="text-base text-text">{label}</span>
        <span className="text-[13px] text-faint">{hint}</span>
      </span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{children}</span>
    </div>
  )
}

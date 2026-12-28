'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useCallback, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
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
import { windowSavingsRate, type CashflowMonth } from '@/lib/finance/cashflow'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { useNarrow } from '@/hooks/use-narrow'

/** Months shown at once, as Monarch does: the same month a year ago through this month. */
const WINDOW = 13
const MARGIN = { top: 22, right: 4, bottom: 0, left: 0 }

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  maximumFractionDigits: 0,
})
const compact = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  notation: 'compact',
  maximumFractionDigits: 1,
})

function shortMonth(month: string): string {
  return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString('en-CA', {
    month: 'short',
    timeZone: 'UTC',
  })
}

/** One letter per month on a phone, so 13 months fit without overlapping. */
export function monthInitial(month: string): string {
  return shortMonth(month).charAt(0)
}

/** The x-axis label for a month: one letter below the sm breakpoint, three letters above. */
export function monthTickFormatter(narrow: boolean): (month: string) => string {
  return narrow ? monthInitial : shortMonth
}

function signed(n: number, format: Intl.NumberFormat): string {
  return `${n < 0 ? '−' : ''}${format.format(Math.abs(n))}`
}

function pct(n: number): string {
  return `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(0)}%`
}

interface Point {
  month: string
  label: string
  income: number
  /** Negative, so the bar hangs below zero. */
  expense: number
  net: number
  /** Net on complete months only (solid line). */
  netSolid: number | null
  /** The last complete month and the current one (dashed line). */
  netPartial: number | null
  partial: boolean
}

/**
 * Income above zero, expenses below, and the month's net as a line, Monarch
 * style. The current month is partial, so its stretch of the line is dashed.
 * Pages back through history 13 months at a time.
 */
export function CashflowBars({ months }: { months: CashflowMonth[] }) {
  const current = monthInZone(new Date(), useTimeZone())
  const narrow = useNarrow()

  // Drop the empty months before the ledger starts.
  const series = useMemo(() => {
    const first = months.findIndex((m) => m.income > 0 || m.expense > 0)
    return first < 0 ? [] : months.slice(first)
  }, [months])

  const pages = Math.max(1, Math.ceil(series.length / WINDOW))
  const [page, setPage] = useState(0) // 0 = the latest window
  const end = series.length - page * WINDOW
  const visible = series.slice(Math.max(0, end - WINDOW), end)

  const data: Point[] = visible.map((m, i) => {
    const partial = m.month >= current
    const nextPartial = visible[i + 1] ? visible[i + 1]!.month >= current : false
    return {
      month: m.month,
      label: shortMonth(m.month),
      income: m.income,
      expense: -m.expense,
      net: m.net,
      netSolid: partial ? null : m.net,
      netPartial: partial || nextPartial ? m.net : null,
      partial,
    }
  })

  // Where the year changes, for the "← 2025 | 2026 →" divider.
  const yearStart = data.findIndex((d, i) => i > 0 && d.month.endsWith('-01'))
  const divider = yearStart > 0 ? data[yearStart]! : null
  const dividerYear = divider ? Number(divider.month.slice(0, 4)) : null
  // Stable across renders: Recharts re-registers a reference line whose label
  // prop changes identity, which re-renders the chart in a loop.
  const yearLabel = useCallback(
    ({ viewBox }: { viewBox?: { x?: number; y?: number } }) => {
      if (dividerYear == null) return null
      const x = viewBox?.x ?? 0
      const y = (viewBox?.y ?? 0) - 10
      return (
        <g fill="var(--faint)" fontSize={11}>
          <text x={x - 8} y={y} textAnchor="end">
            ← {dividerYear - 1}
          </text>
          <text x={x + 8} y={y} textAnchor="start">
            {dividerYear} →
          </text>
        </g>
      )
    },
    [dividerYear]
  )
  const avgRate = windowSavingsRate(months, current)
  const first = visible[0]?.month
  const last = visible.at(-1)?.month

  const pageButton =
    'flex h-11 w-11 shrink-0 items-center justify-center rounded-chip border border-line text-muted hover:bg-surface-2 hover:text-text disabled:pointer-events-none disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className={pageButton}
          onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
          disabled={page >= pages - 1}
          aria-label="Earlier months"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <div
          role="img"
          aria-label={`Income, expenses and net by month${
            first && last
              ? `, ${shortMonth(first)} ${first.slice(0, 4)} to ${shortMonth(last)} ${last.slice(0, 4)}`
              : ''
          }${avgRate != null ? `. Savings rate over complete months ${pct(avgRate)}` : ''}`}
          className="h-[240px] min-w-0 flex-1"
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} stackOffset="sign" barCategoryGap="18%" margin={MARGIN}>
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis
                dataKey="month"
                tickFormatter={monthTickFormatter(narrow)}
                tickLine={false}
                axisLine={false}
                interval={0}
                tick={{ fill: 'var(--faint)', fontSize: 11 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={52}
                tickCount={5}
                tick={{ fill: 'var(--faint)', fontSize: 11 }}
                tickFormatter={(v: number) => signed(v, compact)}
              />
              <ReferenceLine y={0} stroke="var(--line-strong)" />
              {divider && (
                <ReferenceLine
                  x={divider.month}
                  stroke="var(--line-strong)"
                  position="start"
                  label={yearLabel}
                />
              )}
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
                labelFormatter={(_, payload) => {
                  const p = payload?.[0]?.payload as Point | undefined
                  if (!p) return ''
                  const name = new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString('en-CA', {
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  })
                  return p.partial ? `${name} so far` : name
                }}
                formatter={(value, name) => {
                  if (name === 'netPartial' || name === 'netSolid')
                    return [signed(Number(value), money), 'Net']
                  if (name === 'expense') return [money.format(Math.abs(Number(value))), 'Expenses']
                  return [money.format(Number(value)), 'Income']
                }}
                // Show net once even where both line series carry it.
                filterNull
                itemSorter={(item) =>
                  item.dataKey === 'income' ? 0 : item.dataKey === 'expense' ? 1 : 2
                }
              />
              <Bar
                dataKey="income"
                name="income"
                stackId="flow"
                fill="var(--positive)"
                radius={[4, 4, 0, 0]}
                maxBarSize={22}
              />
              <Bar
                dataKey="expense"
                name="expense"
                stackId="flow"
                fill="var(--negative)"
                radius={[0, 0, 4, 4]}
                maxBarSize={22}
              />
              <Line
                dataKey="netSolid"
                name="netSolid"
                type="monotone"
                stroke="var(--accent)"
                strokeWidth={2}
                dot={{ r: 2.5, fill: 'var(--accent)', strokeWidth: 0 }}
                activeDot={{ r: 4, fill: 'var(--accent)', strokeWidth: 0 }}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="netPartial"
                name="netPartial"
                type="monotone"
                stroke="var(--accent)"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
                activeDot={{ r: 4, fill: 'var(--accent)', strokeWidth: 0 }}
                connectNulls={false}
                isAnimationActive={false}
                legendType="none"
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <button
          type="button"
          className={pageButton}
          onClick={() => setPage((p) => Math.max(0, p - 1))}
          disabled={page === 0}
          aria-label="Later months"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[13px] text-muted">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-chip bg-positive" />
          Income
        </span>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-chip bg-negative" />
          Expenses
        </span>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="h-0.5 w-4 rounded-chip bg-accent" />
          Net
          {avgRate != null && (
            <span className="tabular-nums">· savings rate {pct(avgRate)} over complete months</span>
          )}
        </span>
      </div>
    </div>
  )
}

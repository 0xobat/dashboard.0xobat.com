'use client'

import { PrivateBalance, useBalanceText } from '@/components/ui/private-balance'
import { useEffect, useId, useState } from 'react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip } from 'recharts'
import { formatSignedAmount } from '@/components/ui/amount'

interface NWHistoryItem {
  month: string
  total: number
  /** Today's live total rather than a month-end. */
  today?: boolean
}

interface NetWorthChartProps {
  /** Month-end totals, newest first, optionally led by a today point (withTodayPoint). */
  data: NWHistoryItem[]
  /** Chart height in px. */
  height?: number
  /** Override the line colour; defaults to positive when the series rose, negative when it fell. */
  tone?: 'positive' | 'negative'
}

const TONE = {
  positive: { stroke: 'var(--positive)', fill: 'var(--positive-soft)' },
  negative: { stroke: 'var(--negative)', fill: 'var(--negative-soft)' },
}

export function NetWorthChart({ data, height = 200, tone }: NetWorthChartProps) {
  // Delay rendering until mounted to avoid the Recharts width/height -1 warning.
  const [isMounted, setIsMounted] = useState(false)
  const gradientId = useId().replace(/:/g, '')
  const balanceText = useBalanceText()

  useEffect(() => {
    setIsMounted(true)
  }, [])

  const chartData = [...data]
    .filter((d) => Number.isFinite(d.total))
    .reverse()
    .map((item) => ({
      label: item.today ? 'Today' : formatMonthShort(item.month),
      fullLabel: item.today ? 'Today' : formatMonthFull(item.month),
      value: item.total,
    }))

  if (chartData.length < 2) {
    return (
      <div
        className="flex items-center justify-center px-5 text-center text-sm text-muted"
        style={{ height }}
      >
        Not enough history for a chart yet. A point is added each month.
      </div>
    )
  }

  const first = chartData[0]!.value
  const last = chartData[chartData.length - 1]!.value
  const resolvedTone = tone ?? (last >= first ? 'positive' : 'negative')
  const colors = TONE[resolvedTone]
  const direction = last >= first ? 'rising' : 'falling'

  if (!isMounted) return <div style={{ height }} aria-hidden="true" />

  return (
    <div
      role="img"
      aria-label={`Balance ${direction} from ${balanceText(formatSignedAmount(first))} to ${balanceText(formatSignedAmount(last))}`}
      className="w-full"
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors.fill} stopOpacity={1} />
              <stop offset="100%" stopColor={colors.fill} stopOpacity={0.35} />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={24}
            tick={{ fill: 'var(--faint)', fontSize: 12 }}
            dy={6}
            height={28}
          />
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Tooltip
            cursor={{ stroke: 'var(--line-strong)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const point = payload[0]!.payload as (typeof chartData)[number]
              return (
                <div className="rounded-control border border-line bg-surface-2 px-3 py-2">
                  <p className="text-xs text-muted">{point.fullLabel}</p>
                  <p className="text-sm font-semibold text-text tabular-nums">
                    <PrivateBalance>{formatSignedAmount(point.value)}</PrivateBalance>
                  </p>
                </div>
              )
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={colors.stroke}
            strokeWidth={2.5}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 4, fill: colors.stroke, stroke: 'var(--bg)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

function parseMonth(monthStr: string): Date | null {
  const [y, m] = monthStr.split('-').map(Number)
  if (!y || !m) return null
  return new Date(y, m - 1)
}

function formatMonthShort(monthStr: string): string {
  const d = parseMonth(monthStr)
  return d ? d.toLocaleDateString('en-CA', { month: 'short' }) : ''
}

function formatMonthFull(monthStr: string): string {
  const d = parseMonth(monthStr)
  return d ? d.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' }) : ''
}

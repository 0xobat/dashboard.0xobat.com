import { cn } from '@/lib/utils'

export interface AmountProps {
  value: number
  currency?: string
  /** Show `+$` for money in (positive colour) and `−$` for money out. */
  signed?: boolean
  className?: string
}

const formatters = new Map<string, Intl.NumberFormat>()

function formatter(currency: string): Intl.NumberFormat {
  let f = formatters.get(currency)
  if (!f) {
    f = new Intl.NumberFormat('en-CA', { style: 'currency', currency })
    formatters.set(currency, f)
  }
  return f
}

/** Formats an absolute amount; NaN/Infinity render as $0.00, never `$NaN`. */
export function formatAmount(value: number, currency = 'CAD'): string {
  const v = Number.isFinite(value) ? Math.abs(value) : 0
  return formatter(currency).format(v)
}

/** Like formatAmount, but a negative value keeps its sign (`−$200.00`), as Amount shows it. */
export function formatSignedAmount(value: number, currency = 'CAD'): string {
  const abs = formatAmount(value, currency)
  // Under half a cent is zero: float sums can leave −0.0000001.
  return value < 0 && Math.abs(value) >= 0.005 ? `−${abs}` : abs
}

export function Amount({ value, currency = 'CAD', signed, className }: AmountProps) {
  const v = Number.isFinite(value) ? value : 0
  const abs = formatAmount(v, currency)
  const positive = v > 0
  let text = abs
  if (signed && positive) text = `+${abs}`
  else if (v < 0) text = `−${abs}`

  return (
    <span
      className={cn(
        'whitespace-nowrap tabular-nums',
        positive && signed && 'text-positive',
        className
      )}
    >
      {text}
    </span>
  )
}

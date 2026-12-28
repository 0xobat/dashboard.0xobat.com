'use client'

import { AlertCircle } from 'lucide-react'
import { useExchangeRates } from '@/hooks/use-exchange-rates'
import { fxNotice } from '@/lib/finance/currency'

/** Says when figures rest on an old or missing exchange rate; renders nothing otherwise. */
export function ExchangeRateNotice() {
  const { data } = useExchangeRates()
  const text = data ? fxNotice(data.status) : null
  if (!text) return null
  return (
    <p role="status" className="flex items-start gap-2 text-sm text-muted">
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-negative" />
      <span>{text}</span>
    </p>
  )
}

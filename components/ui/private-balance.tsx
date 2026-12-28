'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useHideBalances } from '@/hooks/use-hide-balances'
import { cn } from '@/lib/utils'

/** What a hidden balance shows. */
export const BALANCE_MASK = '••••'

/** A balance or net worth figure: its children, or the mask while balances are hidden. */
export function PrivateBalance({ children }: { children: React.ReactNode }) {
  const [hidden] = useHideBalances()
  if (!hidden) return <>{children}</>
  return (
    <span>
      <span aria-hidden="true">{BALANCE_MASK}</span>
      <span className="sr-only">Hidden</span>
    </span>
  )
}

/** For text that is not an element (an aria-label, a joined string). */
export function useBalanceText(): (text: string) => string {
  const [hidden] = useHideBalances()
  return (text) => (hidden ? 'hidden' : text)
}

/** The eye button that hides or shows every balance on this device. */
export function HideBalancesButton({ className }: { className?: string }) {
  const [hidden, toggle] = useHideBalances()
  const Icon = hidden ? EyeOff : Eye
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={hidden}
      aria-label={hidden ? 'Show balances' : 'Hide balances'}
      title={hidden ? 'Show balances' : 'Hide balances'}
      className={cn(
        'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text',
        className
      )}
    >
      <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}

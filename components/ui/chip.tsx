'use client'

import { cn } from '@/lib/utils'

export interface ChipProps {
  selected?: boolean
  children: React.ReactNode
  onClick?: () => void
}

export function Chip({ selected, children, onClick }: ChipProps) {
  const className = cn(
    'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-chip border px-4 text-sm whitespace-nowrap transition-colors',
    selected ? 'border-accent bg-accent-soft text-text' : 'border-line bg-surface text-muted',
    onClick && !selected && 'hover:text-text'
  )

  if (!onClick) return <span className={className}>{children}</span>

  return (
    <button type="button" aria-pressed={!!selected} onClick={onClick} className={className}>
      {children}
    </button>
  )
}

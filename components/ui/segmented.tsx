'use client'

import { cn } from '@/lib/utils'

export interface SegmentedOption<T extends string = string> {
  value: T
  label: React.ReactNode
}

export interface SegmentedProps<T extends string = string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
}

export function Segmented<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
}: SegmentedProps<T>) {
  return (
    <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-chip border border-line bg-surface p-1 scrollbar-hide">
      {options.map((opt) => {
        const selected = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative min-w-11 shrink-0 rounded-chip px-4 font-medium whitespace-nowrap transition-colors',
              // The small size looks 36px tall; its hit area takes in the track's
              // 4px padding above and below, so it is 44px.
              size === 'sm'
                ? "min-h-9 text-[13px] after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']"
                : 'min-h-11 text-sm',
              selected ? 'bg-surface-3 text-text' : 'text-muted hover:text-text'
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

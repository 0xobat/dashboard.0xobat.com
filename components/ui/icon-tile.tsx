import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type IconTileTone = 'neutral' | 'accent' | 'positive' | 'negative' | 'blue' | 'violet'

export interface IconTileProps {
  icon: LucideIcon
  tone: IconTileTone
}

const TONES: Record<IconTileTone, string> = {
  neutral: 'bg-surface-3 text-muted',
  accent: 'bg-accent-soft text-accent',
  positive: 'bg-positive-soft text-positive',
  negative: 'bg-negative-soft text-negative',
  blue: 'bg-blue-soft text-blue',
  violet: 'bg-violet-soft text-violet',
}

export function IconTile({ icon: Icon, tone }: IconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]',
        TONES[tone]
      )}
    >
      <Icon size={18} strokeWidth={1.75} />
    </span>
  )
}

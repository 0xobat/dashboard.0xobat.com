'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { institutionKey } from '@/lib/finance/institution-logo'
import { useInstitutionLogos } from '@/hooks/use-institution-logos'

export interface AccountBadgeProps {
  institution: string
  label: string
}

const PALETTE = [
  'bg-accent-soft text-accent',
  'bg-positive-soft text-positive',
  'bg-blue-soft text-blue',
  'bg-violet-soft text-violet',
  'bg-negative-soft text-negative',
  'bg-surface-3 text-muted',
]

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const [first = '', second = ''] = words
  if (!first) return '?'
  if (!second) return first.slice(0, 2).toUpperCase()
  return (first.charAt(0) + second.charAt(0)).toUpperCase()
}

/**
 * Institution logo on a light tile (so dark marks stay visible), or coloured
 * initials when no logo is stored or the image fails to load.
 */
export function AccountBadge({ institution, label }: AccountBadgeProps) {
  const { data: logos } = useInstitutionLogos()
  const [failed, setFailed] = useState(false)
  const key = institution.trim().toLowerCase()
  const logo = failed ? undefined : logos?.[institutionKey(institution)]

  if (logo) {
    return (
      <span
        role="img"
        aria-label={label}
        className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-text ring-1 ring-line"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- data: URL, nothing to optimise */}
        <img
          src={logo}
          alt=""
          width={26}
          height={26}
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      </span>
    )
  }

  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        'inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        PALETTE[hash(key) % PALETTE.length] ?? PALETTE[0]
      )}
    >
      {initials(institution)}
    </span>
  )
}

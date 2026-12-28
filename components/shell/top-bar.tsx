'use client'

import Link from 'next/link'
import { Bell, Menu } from 'lucide-react'
import { useUncategorizedCount } from '@/hooks/use-transactions'
import { useCurrentMonth } from '@/hooks/use-finance-reports'

export interface TopBarProps {
  title: string
  /** Up to two icon buttons, right-aligned. */
  actions?: React.ReactNode
  menuOpen: boolean
  onMenuClick: () => void
}

const ICON_BUTTON =
  'relative flex h-11 w-11 items-center justify-center rounded-[10px] text-text hover:bg-surface-2'

/** Phone (below `lg`) sticky top bar. */
export function TopBar({ title, actions, menuOpen, onMenuClick }: TopBarProps) {
  const { data: reviewCount } = useUncategorizedCount(useCurrentMonth())
  const pending = reviewCount ?? 0

  return (
    <header
      className="sticky top-0 z-20 grid grid-cols-[96px_minmax(0,1fr)_96px] items-center bg-bg px-2 pb-2 lg:hidden"
      style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
    >
      <div className="flex">
        <button
          type="button"
          aria-label="Menu"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={onMenuClick}
          className={ICON_BUTTON}
        >
          <Menu size={22} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <Link
          href="/transactions?uncategorized=true"
          aria-label={
            pending > 0 ? `Notifications, ${pending} to review` : 'Notifications, none new'
          }
          className={ICON_BUTTON}
        >
          <Bell size={22} strokeWidth={1.75} aria-hidden="true" />
          {pending > 0 ? (
            <span
              aria-hidden="true"
              className="absolute top-[9px] right-[9px] h-2 w-2 rounded-full bg-negative"
            />
          ) : null}
        </Link>
      </div>
      <h1 className="truncate text-center text-lg font-semibold text-text">{title}</h1>
      <div className="flex justify-end">{actions}</div>
    </header>
  )
}

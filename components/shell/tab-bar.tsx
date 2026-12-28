'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { NAV_TABS, isNavActive } from './nav-items'

/** Height of the tab bar above the safe-area inset, in px. Content pads by this. */
export const TAB_BAR_HEIGHT = 66

/** Phone (below `lg`) fixed bottom tab bar. */
export function TabBar() {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface px-0.5 pt-1.5 lg:hidden"
      style={{ paddingBottom: 'max(6px, env(safe-area-inset-bottom))' }}
    >
      {NAV_TABS.map((item) => {
        const active = isNavActive(pathname, item.href)
        const Icon = item.icon
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-[10px] text-[11px]',
              active ? 'font-semibold text-text' : 'font-medium text-faint'
            )}
          >
            <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
            <span className="max-w-full truncate px-0.5">{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}

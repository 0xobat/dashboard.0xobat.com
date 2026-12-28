'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { useUncategorizedCount } from '@/hooks/use-transactions'
import { useCurrentMonth } from '@/hooks/use-finance-reports'
import { AccountMenu } from './account-menu'
import { useBusinessEnabled } from '@/hooks/use-profile'
import { NAV_MORE, NAV_TABS, isNavActive, visibleNavItems } from './nav-items'

/** Desktop (`lg` and up) 240px left sidebar. */
export function SidebarNav() {
  const pathname = usePathname()
  const { data: reviewCount } = useUncategorizedCount(useCurrentMonth())
  const businessEnabled = useBusinessEnabled()
  const items = visibleNavItems([...NAV_TABS, ...NAV_MORE], { businessEnabled })

  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface px-3 pt-6 pb-4 lg:flex">
      <Link
        href="/"
        className="mb-4 rounded-[10px] px-3 text-base font-semibold text-text hover:text-text"
      >
        Finance Hub
      </Link>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {items.map((item) => {
          const active = isNavActive(pathname, item.href)
          const Icon = item.icon
          const count = item.href === '/transactions' ? (reviewCount ?? 0) : 0
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-sm transition-colors',
                active
                  ? 'bg-surface-2 font-medium text-text'
                  : 'text-muted hover:bg-surface-2 hover:text-text'
              )}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="flex-1 truncate">{item.label}</span>
              {count > 0 ? (
                <span className="rounded-chip bg-accent-soft px-2 py-0.5 text-xs text-text">
                  {count}
                  <span className="sr-only"> to review</span>
                </span>
              ) : null}
            </Link>
          )
        })}
      </nav>
      <AccountMenu />
    </aside>
  )
}

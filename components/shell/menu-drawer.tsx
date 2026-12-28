'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { cn } from '@/lib/utils'
import { AccountMenu } from './account-menu'
import { useBusinessEnabled } from '@/hooks/use-profile'
import { NAV_MORE, isNavActive, visibleNavItems } from './nav-items'

export interface MenuDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Phone drawer, slides in from the left. Radix Dialog handles Escape,
 * tap-outside and focus trapping; navigation closes it.
 */
export function MenuDrawer({ open, onOpenChange }: MenuDrawerProps) {
  const pathname = usePathname()
  const lastPath = useRef(pathname)
  const businessEnabled = useBusinessEnabled()

  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname
      onOpenChange(false)
    }
  }, [pathname, onOpenChange])

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-bg/60 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 lg:hidden" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 flex w-[300px] max-w-[85vw] flex-col border-r border-line bg-surface px-3 text-text duration-200 data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left lg:hidden"
          style={{
            paddingTop: 'calc(env(safe-area-inset-top) + 20px)',
            paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)',
          }}
        >
          <div className="flex items-center justify-between pr-1 pb-5 pl-3">
            <Dialog.Title className="text-[22px] font-semibold">Finance Hub</Dialog.Title>
            <Dialog.Close
              aria-label="Close menu"
              className="flex h-11 w-11 items-center justify-center rounded-[10px] text-text hover:bg-surface-2"
            >
              <X size={22} strokeWidth={1.75} aria-hidden="true" />
            </Dialog.Close>
          </div>

          <nav aria-label="More" className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
            <span className="px-3 py-2 text-[13px] font-medium text-faint">More</span>
            {visibleNavItems(NAV_MORE, { businessEnabled }).map((item) => {
              const active = isNavActive(pathname, item.href)
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onOpenChange(false)}
                  className={cn(
                    'flex min-h-12 items-center gap-3.5 rounded-[10px] px-3 text-base',
                    active ? 'bg-surface-2 text-text' : 'text-text hover:bg-surface-2'
                  )}
                >
                  <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <AccountMenu onNavigate={() => onOpenChange(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

'use client'

import { useCallback, useState } from 'react'
import { MenuDrawer } from './menu-drawer'
import { SidebarNav } from './sidebar-nav'
import { TabBar } from './tab-bar'
import { TopBar } from './top-bar'

export interface AppShellProps {
  /** Page title: centred in the phone top bar, page heading on desktop. */
  title: string
  /** Up to two icon buttons. Rendered in the phone top bar and the desktop title row. */
  actions?: React.ReactNode
  children: React.ReactNode
}

export function AppShell({ title, actions, children }: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const openMenu = useCallback(() => setMenuOpen(true), [])

  return (
    <div className="min-h-dvh bg-bg text-text">
      <SidebarNav />
      <div className="flex min-h-dvh min-w-0 flex-col lg:pl-60">
        <TopBar title={title} actions={actions} menuOpen={menuOpen} onMenuClick={openMenu} />
        {/* Bottom padding clears the fixed tab bar (TAB_BAR_HEIGHT + 24px) plus the home indicator. */}
        <main className="min-w-0 flex-1 px-3 pt-2 pb-[calc(90px+env(safe-area-inset-bottom))] lg:px-10 lg:pt-9 lg:pb-14">
          <div className="mx-auto w-full max-w-[1200px] min-w-0">
            <div className="mb-5 hidden items-center justify-between gap-4 lg:flex">
              <h1 className="text-[28px] font-semibold tracking-[-0.01em] text-text">{title}</h1>
              {actions ? <div className="flex items-center gap-1">{actions}</div> : null}
            </div>
            {children}
          </div>
        </main>
      </div>
      <TabBar />
      <MenuDrawer open={menuOpen} onOpenChange={setMenuOpen} />
    </div>
  )
}

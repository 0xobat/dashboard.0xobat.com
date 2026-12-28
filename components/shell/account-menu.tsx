'use client'

import { useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronsUpDown, LogOut } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { removeSubscription } from '@/actions/notifications'
import { browserReleaseSteps, releasePushSubscription } from '@/lib/notifications/release'
import { useProfile } from '@/hooks/use-profile'
import { shownName } from '@/lib/finance/profile'
import { NAV_ACCOUNT } from './nav-items'

const ITEM_CLASS =
  'min-h-11 gap-3 rounded-[10px] px-3 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent'

/**
 * Avatar row at the bottom of the sidebar and the phone drawer. Opens an
 * upward menu with Settings, Import and Sign out.
 */
export function AccountMenu({ onNavigate }: { onNavigate?: () => void } = {}) {
  const router = useRouter()
  const supabase = useMemo(() => {
    try {
      return createClient()
    } catch {
      return null
    }
  }, [])
  const [email, setEmail] = useState<string | null>(null)
  const profile = useProfile()
  // Until the saved name has an answer, show no name rather than flash the email's.
  const name = profile.isLoading ? '' : shownName(profile.data?.displayName, email)

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    supabase.auth.getUser().then(({ data }) => {
      if (!cancelled) setEmail(data.user?.email ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [supabase])

  const handleSignOut = async () => {
    if (!supabase) return
    // Before the session ends: the saved row can only be deleted while signed in.
    await releasePushSubscription(
      browserReleaseSteps((endpoint) => removeSubscription({ endpoint }))
    )
    await supabase.auth.signOut()
    router.push('/sign-in?reason=signed-out')
    router.refresh()
  }

  return (
    <div className="border-t border-line pt-3">
      {/*
        Not modal. In the phone drawer this menu sits inside a Radix Dialog, and
        following a link unmounts both at once. Two modal layers removed together
        never restore `pointer-events` on <body>, so the next page (Settings,
        Import) could be scrolled but not tapped until a reload.
      */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          aria-label={name ? `Account menu for ${name}` : 'Account menu'}
          className="flex min-h-14 w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-surface-2 data-[state=open]:bg-surface-2"
        >
          <Image
            src="/apple-touch-icon.png"
            alt=""
            width={36}
            height={36}
            className="h-9 w-9 shrink-0 rounded-full"
          />
          <span className="flex min-w-0 flex-1 flex-col">
            {/* The line keeps its height while the name loads, so the row does not jump. */}
            <span className="min-h-5 truncate text-sm font-medium text-text">{name}</span>
            {email ? (
              <span className="truncate text-xs text-muted" title={email}>
                {email}
              </span>
            ) : null}
          </span>
          <ChevronsUpDown size={16} strokeWidth={1.75} className="shrink-0 text-muted" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-control border-line bg-surface-2 p-1.5"
        >
          {NAV_ACCOUNT.map((item) => {
            const Icon = item.icon
            return (
              <DropdownMenuItem key={item.href} asChild className={ITEM_CLASS}>
                <Link href={item.href} onClick={onNavigate}>
                  <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-muted" />
                  {item.label}
                </Link>
              </DropdownMenuItem>
            )
          })}
          {supabase ? (
            <>
              <DropdownMenuSeparator className="bg-line" />
              <DropdownMenuItem
                onSelect={handleSignOut}
                className={`${ITEM_CLASS} text-negative focus:text-negative`}
              >
                <LogOut size={18} strokeWidth={1.75} aria-hidden="true" className="text-negative" />
                Sign out
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

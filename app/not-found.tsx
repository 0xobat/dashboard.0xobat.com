import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { NAV_TABS } from '@/components/shell/nav-items'
import { IconTile } from '@/components/ui/icon-tile'

export default function NotFound() {
  return (
    <AppShell title="Page not found">
      <div className="mx-auto flex max-w-md flex-col gap-6 pt-4 lg:pt-0">
        <div className="flex flex-col gap-2">
          <p className="text-lg font-semibold text-text">We couldn&apos;t find that page.</p>
          <p className="text-sm text-muted">
            The link may be out of date, or the page has moved. Pick where you want to go.
          </p>
        </div>

        <nav
          aria-label="Main pages"
          className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
        >
          {NAV_TABS.map(({ label, href, icon }) => (
            <Link
              key={href}
              href={href}
              className="flex min-h-14 items-center gap-3 px-4 py-2 transition-colors hover:bg-surface-2"
            >
              <IconTile icon={icon} tone="neutral" />
              <span className="min-w-0 flex-1 truncate text-base text-text">{label}</span>
              <ChevronRight size={18} className="shrink-0 text-faint" aria-hidden="true" />
            </Link>
          ))}
        </nav>
      </div>
    </AppShell>
  )
}

import Link from 'next/link'
import { cn } from '@/lib/utils'

export interface WidgetCardProps {
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** When set, the subtitle renders as a muted link with a trailing `›`. */
  href?: string
  /** Optional element on the right of the header row (button, menu, etc.). */
  action?: React.ReactNode
  children: React.ReactNode
  /** Removes body padding for edge-to-edge rows and charts. */
  flush?: boolean
}

export function WidgetCard({ title, subtitle, href, action, children, flush }: WidgetCardProps) {
  const sub =
    subtitle != null && href ? (
      <Link
        href={href}
        className="-my-2.5 inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-text"
      >
        <span className="truncate">{subtitle}</span>
        <span aria-hidden="true">›</span>
      </Link>
    ) : subtitle != null ? (
      <span className="text-sm text-muted">{subtitle}</span>
    ) : href ? (
      <Link
        href={href}
        className="-my-2.5 inline-flex min-h-11 min-w-11 items-center text-sm text-muted hover:text-text"
      >
        <span aria-hidden="true">›</span>
        <span className="sr-only">Open</span>
      </Link>
    ) : null

  return (
    <section className="flex min-w-0 flex-col rounded-card border border-line bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-[18px] pb-3.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-lg font-semibold text-text">{title}</h2>
          {sub}
        </div>
        {action ? <div className="flex shrink-0 items-center">{action}</div> : null}
      </div>
      <div className={cn('min-w-0', !flush && 'px-5 py-4')}>{children}</div>
    </section>
  )
}

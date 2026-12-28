export interface PageSectionProps {
  title: React.ReactNode
  /** Optional right-aligned muted column header (e.g. "Balance"). */
  aside?: React.ReactNode
  children: React.ReactNode
}

export function PageSection({ title, aside, children }: PageSectionProps) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold text-text">{title}</h2>
        {aside ? <div className="shrink-0 text-[13px] text-muted">{aside}</div> : null}
      </div>
      {children}
    </section>
  )
}

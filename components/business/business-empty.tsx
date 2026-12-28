import { Briefcase, ExternalLink } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { VENN_URL } from './snapshot-time'

/** No snapshot yet: says where one comes from, with one next action. */
export function BusinessEmpty({ title = 'No business snapshot yet' }: { title?: string }) {
  return (
    <div className="rounded-card border border-line bg-surface">
      <EmptyState
        icon={Briefcase}
        title={title}
        description="Business figures come from a daily snapshot of Venn, taken by a scheduled Claude task. To record one now, ask Claude to take a business snapshot from Venn."
        action={
          <a
            href={VENN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 font-medium text-accent hover:text-accent-hover"
          >
            Open Venn
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        }
      />
    </div>
  )
}

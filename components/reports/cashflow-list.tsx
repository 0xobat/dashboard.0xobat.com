'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { SankeyGraph } from '@/lib/finance/cashflow'
import { Amount } from '@/components/ui/amount'
import { rankedGroups, transactionsHref } from './cashflow-links'

interface Props {
  graph: SankeyGraph
  from: string
  to: string
}

/** The Sankey's figures as ranked lists; each category opens its transactions. */
export function CashflowList({ graph, from, to }: Props) {
  const groups = rankedGroups(graph)
  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => {
        const max = Math.max(...g.rows.map((r) => r.value), 1)
        return (
          <div key={g.key} className="flex flex-col">
            <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-chip"
                  style={{ background: g.colour }}
                />
                <span className="truncate text-base font-semibold text-text">{g.name}</span>
              </span>
              <Amount value={g.total} className="shrink-0 font-medium text-text" />
            </div>
            <ul className="flex flex-col">
              {g.rows.map((r) => (
                <li key={r.key}>
                  <Link
                    href={transactionsHref(r.id, from, to, r.side)}
                    className="flex min-h-11 flex-col justify-center gap-1.5 rounded-control px-1 py-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="flex items-center justify-between gap-3 text-[15px]">
                      <span className="min-w-0 truncate text-text">{r.name}</span>
                      <span className="flex shrink-0 items-center gap-1 text-muted">
                        <Amount value={r.value} className="text-text" />
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-full overflow-hidden rounded-chip bg-surface-3"
                    >
                      <span
                        className="block h-full rounded-chip"
                        style={{ width: `${(r.value / max) * 100}%`, background: g.colour }}
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

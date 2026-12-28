import type { SankeyGraph, SankeyNode } from '@/lib/finance/cashflow'

/** Which side of the cash flow a figure sits on. */
export type FlowSide = 'income' | 'expense'

/** The side a drillable node's figure counts on. */
export function sideOfNode(node: Pick<SankeyNode, 'kind'>): FlowSide {
  return node.kind === 'income' ? 'income' : 'expense'
}

/**
 * Transactions for one category over a period. Uncategorised rows (`id` null)
 * count by sign, so the link carries the side: money in for income, money out
 * for spending.
 */
export function transactionsHref(
  id: string | null,
  from: string,
  to: string,
  side: FlowSide
): string {
  const range = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  return id
    ? `/transactions?category=${encodeURIComponent(id)}&${range}`
    : `/transactions?uncategorized=true&direction=${side === 'income' ? 'in' : 'out'}&${range}`
}

/** Nodes a tap can open: income sources and expense categories. */
export function isDrillable(node: Pick<SankeyNode, 'kind'>): boolean {
  return node.kind === 'category' || node.kind === 'income'
}

const GROUP_COLOURS = ['var(--blue)', 'var(--violet)', 'var(--accent)']

/**
 * One colour per node: income green, the hub honey, groups alternating blue
 * and violet, each category in its group's colour.
 */
export function nodeColours(graph: SankeyGraph): string[] {
  const colours: string[] = graph.nodes.map((n) => {
    switch (n.kind) {
      case 'income':
        return 'var(--positive)'
      case 'surplus':
        return 'var(--positive-strong)'
      case 'deficit':
        return 'var(--negative)'
      case 'hub':
        return 'var(--accent)'
      default:
        return 'var(--faint)'
    }
  })
  let g = 0
  graph.nodes.forEach((n, i) => {
    if (n.kind !== 'group') return
    colours[i] = GROUP_COLOURS[g++ % 2]!
  })
  for (const l of graph.links) {
    if (graph.nodes[l.source]?.kind === 'group' && graph.nodes[l.target]?.kind === 'category') {
      colours[l.target] = colours[l.source]!
    }
  }
  return colours
}

export interface RankedGroup {
  key: string
  name: string
  total: number
  colour: string
  rows: { key: string; id: string | null; name: string; value: number; side: FlowSide }[]
}

/** The Sankey as ranked lists: income sources, then expense groups with their categories. */
export function rankedGroups(graph: SankeyGraph): RankedGroup[] {
  const colours = nodeColours(graph)
  const income: RankedGroup = {
    key: 'income',
    name: 'Income',
    total: 0,
    colour: 'var(--positive)',
    rows: [],
  }
  const groups = new Map<number, RankedGroup>()
  for (const l of graph.links) {
    const src = graph.nodes[l.source]
    const tgt = graph.nodes[l.target]
    if (!src || !tgt) continue
    if (src.kind === 'income') {
      income.total += l.value
      income.rows.push({
        key: `in:${l.source}`,
        id: src.id,
        name: src.name,
        value: l.value,
        side: 'income',
      })
    } else if (tgt.kind === 'group') {
      groups.set(l.target, {
        key: `group:${l.target}`,
        name: tgt.name,
        total: l.value,
        colour: colours[l.target]!,
        rows: [],
      })
    } else if (src.kind === 'group' && tgt.kind === 'category') {
      groups.get(l.source)?.rows.push({
        key: `cat:${l.target}`,
        id: tgt.id,
        name: tgt.name,
        value: l.value,
        side: 'expense',
      })
    }
  }
  const out = [...groups.values()]
  return income.rows.length > 0 ? [income, ...out] : out
}

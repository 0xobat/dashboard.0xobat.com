import { sideOf, type CashflowRow, type SankeyGraph } from './cashflow'

/**
 * Spending rows for the finance API's get_spending. Pure, pinned by
 * tests/unit/finance-api-read.spec.ts. Category and group rows read the
 * Sankey graph Reports draws, so they are the ranked list's figures exactly.
 */

export type SpendingBy = 'category' | 'group' | 'merchant'

/** A category or group row: the name is the user's own. */
export interface SpendingNameRow {
  /** Category id, group id, or null (uncategorised or ungrouped). */
  id: string | null
  name: string
  /** Spent, positive. */
  amount: number
  /** The group a category row sits in; absent on group rows. */
  group?: string
}

/**
 * A merchant row. The merchant is bank text, so it travels as `merchantName`
 * (never `name`), the field the MCP gateway labels as data from the bank.
 */
export interface SpendingMerchantRow {
  merchantName: string
  /** Spent, positive. */
  amount: number
}

export type SpendingRow = SpendingNameRow | SpendingMerchantRow

const round2 = (n: number) => Math.round(n * 100) / 100

/** Expense groups or expense categories from a Sankey graph, largest first. */
export function spendingFromGraph(graph: SankeyGraph, by: 'category' | 'group'): SpendingNameRow[] {
  const rows: SpendingNameRow[] = []
  for (const l of graph.links) {
    const src = graph.nodes[l.source]
    const tgt = graph.nodes[l.target]
    if (!src || !tgt) continue
    if (by === 'group' && src.kind === 'hub' && tgt.kind === 'group') {
      rows.push({ id: tgt.id, name: tgt.name, amount: l.value })
    } else if (by === 'category' && src.kind === 'group' && tgt.kind === 'category') {
      rows.push({ id: tgt.id, name: tgt.name, amount: l.value, group: src.name })
    }
  }
  return rows.sort((a, b) => b.amount - a.amount)
}

/**
 * Net spending per merchant (the row's description, as rules read it), with
 * the cash flow's rules: transfers and investments are not spending, a refund
 * lowers its merchant. Merchants that net to zero or a refund are left out,
 * as the Sankey leaves such categories out.
 */
export function spendingByMerchant(
  rows: readonly (CashflowRow & { description: string })[]
): SpendingMerchantRow[] {
  const sums = new Map<string, { name: string; amount: number }>()
  for (const r of rows) {
    if (sideOf(r) !== 'expense') continue
    const name = r.description.trim()
    const key = name.toLowerCase()
    const hit = sums.get(key)
    if (hit) hit.amount -= r.amount
    else sums.set(key, { name, amount: -r.amount })
  }
  return [...sums.values()]
    .map((s) => ({ merchantName: s.name, amount: round2(s.amount) }))
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount)
}

/** The signed parts of a cash flow summary that make up spending. */
export interface SpendingParts {
  fixed: number
  personal: number
  uncategorisedOut?: number
  setAside: number
}

/**
 * Spending (fixed + personal + uncategorised money out, less money set aside for
 * goals) from a summary, as the dashboard's spending card shows it: Reports'
 * total less what is set aside. Amounts are signed: money out is negative.
 */
export function spendingOfSummary(c: SpendingParts | undefined): number | null {
  if (!c) return null
  const v = -(
    (Number(c.fixed) || 0) +
    (Number(c.personal) || 0) +
    (Number(c.uncategorisedOut) || 0) -
    (Number(c.setAside) || 0)
  )
  return Number.isFinite(v) ? v : null
}

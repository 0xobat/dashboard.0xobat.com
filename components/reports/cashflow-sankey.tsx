'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ResponsiveSankey,
  type CustomSankeyLayerProps,
  type SankeyLinkDatum,
  type SankeyNodeDatum,
} from '@nivo/sankey'
import type { SankeyGraph, SankeyNode } from '@/lib/finance/cashflow'
import { isDrillable, nodeColours, sideOfNode, transactionsHref } from './cashflow-links'

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  maximumFractionDigits: 0,
})

interface Props {
  graph: SankeyGraph
  from: string
  to: string
}

/** Node ids must be unique strings for nivo; names repeat ("Uncategorised" is a group and a category). */
interface FlowNode {
  id: string
  name: string
  kind: SankeyNode['kind']
  refId: string | null
  colour: string
}
interface FlowLink {
  source: string
  target: string
  value: number
  startColor: string
  endColor: string
}
type NodeDatum = SankeyNodeDatum<FlowNode, FlowLink>
type LinkDatum = SankeyLinkDatum<FlowNode, FlowLink>

const MARGIN = { top: 8, right: 190, bottom: 8, left: 160 }
const THEME = {
  text: { fill: 'var(--text)', fontSize: 12 },
  tooltip: {
    container: {
      background: 'var(--surface-2)',
      color: 'var(--text)',
      border: '1px solid var(--line)',
      borderRadius: 12,
      fontSize: 13,
    },
  },
}

const truncate = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s)

/**
 * Labels drawn by us rather than nivo's default, which puts every label on the
 * side facing the chart's centre and runs middle labels into the next column.
 * A halo keeps text that crosses a flow legible.
 */
function Labels({ nodes }: CustomSankeyLayerProps<FlowNode, FlowLink>) {
  const lastDepth = Math.max(...nodes.map((n) => n.depth))
  return (
    <g>
      {nodes.map((n) => {
        // Sources and the middle columns read to the left of their bar, the
        // last column to the right, so no label runs into the next column.
        const left = n.depth < lastDepth
        return (
          <text
            key={n.id}
            x={left ? n.x0 - 8 : n.x1 + 8}
            y={(n.y0 + n.y1) / 2}
            textAnchor={left ? 'end' : 'start'}
            dominantBaseline="middle"
            fontSize={12}
            fill="var(--text)"
            stroke="var(--surface)"
            strokeWidth={4}
            strokeLinejoin="round"
            paintOrder="stroke"
            style={{ pointerEvents: 'none' }}
          >
            {truncate(n.name)}
            <tspan fill="var(--muted)" dx={6}>
              {money.format(n.value)}
            </tspan>
          </text>
        )
      })}
    </g>
  )
}

function NodeTooltip({ node }: { node: NodeDatum }) {
  return (
    <div className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-text">
      {node.name} <span className="tabular-nums text-muted">{money.format(node.value)}</span>
    </div>
  )
}

function LinkTooltip({ link }: { link: LinkDatum }) {
  return (
    <div className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-text">
      {link.source.name} → {link.target.name}{' '}
      <span className="tabular-nums text-muted">{money.format(link.value)}</span>
    </div>
  )
}

/**
 * Income sources → income → expense groups → categories, drawn with
 * @nivo/sankey. Desktop and tablet only: a Sankey cannot be read at 390px, so
 * phones get the ranked list.
 */
/**
 * nivo's link gradients need real colours: an SVG stop-color does not resolve
 * `var(--token)`. Read the tokens once on the client.
 */
function useTokenStyle(): CSSStyleDeclaration | null {
  const [style, setStyle] = useState<CSSStyleDeclaration | null>(null)
  useEffect(() => setStyle(getComputedStyle(document.documentElement)), [])
  return style
}

function resolveColour(c: string, style: CSSStyleDeclaration | null): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c)
  return m && style ? style.getPropertyValue(m[1]!).trim() || c : c
}

export function CashflowSankey({ graph, from, to }: Props) {
  const router = useRouter()
  const tokens = useTokenStyle()

  const data = useMemo(() => {
    const colours = nodeColours(graph).map((c) => resolveColour(c, tokens))
    const nodes: FlowNode[] = graph.nodes.map((n, i) => ({
      id: `n${i}`,
      name: n.name,
      kind: n.kind,
      refId: n.id,
      colour: colours[i] ?? 'var(--faint)',
    }))
    const links: FlowLink[] = graph.links
      .filter((l) => l.value > 0)
      .map((l) => {
        const tgt = graph.nodes[l.target]
        // A flow takes its group's colour on the way into the group, and its
        // source's colour otherwise, as before.
        const colour =
          (tgt?.kind === 'group' || tgt?.kind === 'surplus'
            ? colours[l.target]
            : colours[l.source]) ?? 'var(--faint)'
        return {
          source: `n${l.source}`,
          target: `n${l.target}`,
          value: l.value,
          startColor: colour,
          endColor: colour,
        }
      })
    return { nodes, links }
  }, [graph, tokens])

  const categoryCount = graph.nodes.filter(
    (n) => n.kind === 'category' || n.kind === 'income'
  ).length
  const height = Math.max(320, Math.min(900, categoryCount * 32))

  const onClick = (datum: NodeDatum | LinkDatum) => {
    if (!('kind' in datum)) return
    if (isDrillable(datum)) router.push(transactionsHref(datum.refId, from, to, sideOfNode(datum)))
  }

  return (
    <div
      className="w-full"
      style={{ height }}
      role="img"
      aria-label="Money flow from income sources through expense groups to categories. The list below has the same figures."
    >
      <ResponsiveSankey<FlowNode, FlowLink>
        data={data}
        margin={MARGIN}
        align="justify"
        sort="input"
        colors={(node) => node.colour}
        nodeThickness={10}
        nodeSpacing={14}
        nodeInnerPadding={0}
        nodeBorderRadius={2}
        nodeBorderWidth={0}
        nodeOpacity={1}
        nodeHoverOthersOpacity={0.35}
        linkOpacity={0.3}
        linkBlendMode="normal"
        linkHoverOpacity={0.5}
        linkHoverOthersOpacity={0.12}
        linkContract={1}
        enableLinkGradient
        layers={['links', 'nodes', Labels]}
        nodeTooltip={NodeTooltip}
        linkTooltip={LinkTooltip}
        onClick={onClick}
        theme={THEME}
        animate={false}
      />
    </div>
  )
}

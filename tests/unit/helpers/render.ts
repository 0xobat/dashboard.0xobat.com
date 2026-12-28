import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from '@tanstack/react-query'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js'
import {
  PathnameContext,
  SearchParamsContext,
} from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js'

/**
 * Renders a component to HTML for specs, with no browser and no server.
 *
 * Playwright compiles JSX to plain `{ __pw_type: 'jsx' }` objects rather than
 * React elements, so our own components are wrapped here to turn what they
 * return into elements. Library components are compiled already and pass through.
 */
type AnyProps = Record<string, unknown>
interface PlaywrightJsx {
  __pw_type: 'jsx'
  type: unknown
  props: AnyProps
  key?: React.Key
}

const isJsx = (v: unknown): v is PlaywrightJsx =>
  typeof v === 'object' && v !== null && (v as PlaywrightJsx).__pw_type === 'jsx'
const isFragment = (v: unknown) =>
  typeof v === 'object' && v !== null && '__pw_jsx_fragment' in (v as object)

const wrapped = new Map<unknown, unknown>()

function component(imported: unknown): unknown {
  // `next/image` reaches Node as a CommonJS namespace rather than its default.
  const type =
    typeof imported === 'object' && imported !== null && '__esModule' in imported
      ? (imported as { default?: unknown }).default
      : imported
  if (isFragment(type)) return React.Fragment
  // Strings, class components, memo and forwardRef objects are used as they are.
  if (typeof type !== 'function' || type.prototype?.isReactComponent) return type
  if (!wrapped.has(type)) {
    const Original = type as (props: AnyProps) => unknown
    wrapped.set(type, (props: AnyProps) => toReact(Original(props)))
  }
  return wrapped.get(type)
}

function toReact(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toReact)
  if (!isJsx(node)) return node
  const props: AnyProps = {}
  for (const [name, value] of Object.entries(node.props)) props[name] = toReact(value)
  if (node.key !== undefined) props.key = node.key
  const { children, ...rest } = props
  const type = component(node.type) as React.ElementType
  return Array.isArray(children)
    ? React.createElement(type, rest, ...(children as React.ReactNode[]))
    : React.createElement(type, rest, children as React.ReactNode)
}

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
}

export function renderHtml<P extends object>(
  type: (props: P) => React.ReactNode,
  props: P,
  { client = testClient(), pathname = '/' }: { client?: QueryClient; pathname?: string } = {}
): string {
  const element = React.createElement(
    component(type) as React.ComponentType<P>,
    props as P & React.Attributes
  )
  return renderToStaticMarkup(
    React.createElement(
      AppRouterContext.Provider,
      { value: router as never },
      React.createElement(
        PathnameContext.Provider,
        { value: pathname },
        React.createElement(
          SearchParamsContext.Provider,
          { value: new URLSearchParams() },
          React.createElement(QueryClientProvider, { client }, element)
        )
      )
    )
  )
}

/** A client whose failed queries stay failed when a screen mounts, and never retry. */
export function testClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  })
}

/** Puts a query in its failed state, as after the last retry. */
export async function failQuery(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.prefetchQuery({
    queryKey,
    queryFn: () => Promise.reject(new Error('Offline')),
  })
}

/** Renders a screen after every query it asks for has failed. */
export async function renderFailed<P extends object>(
  type: (props: P) => React.ReactNode,
  props: P,
  client: QueryClient = testClient()
): Promise<string> {
  renderHtml(type, props, { client })
  for (const query of client.getQueryCache().getAll()) {
    if (query.state.data === undefined) await failQuery(client, query.queryKey)
  }
  return renderHtml(type, props, { client })
}

/** Renders a screen opened with no connection: its queries wait instead of failing. */
export function renderOffline<P extends object>(
  type: (props: P) => React.ReactNode,
  props: P,
  client?: QueryClient
): string {
  onlineManager.setOnline(false)
  try {
    return renderHtml(type, props, { client })
  } finally {
    onlineManager.setOnline(true)
  }
}

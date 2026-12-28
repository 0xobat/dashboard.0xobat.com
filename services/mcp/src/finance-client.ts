import type { Caller } from './auth'
import { ToolError } from './errors'
import { currentCorrelationId } from './logger'

export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type QueryValue = string | number | boolean | undefined
export type Query = Record<string, QueryValue>

export interface FinanceClient {
  /** GET with the read-only key. */
  read(path: string, query?: Query): Promise<unknown>
  /** A write with the read-and-write key and the caller as actor. */
  write(
    method: WriteMethod,
    path: string,
    body?: unknown,
    options?: { timeoutMs?: number }
  ): Promise<unknown>
}

export interface FinanceClientOptions {
  baseUrl: string
  roKey: string
  /** Omitted for callers without write tools, so they cannot write even by mistake. */
  rwKey?: string
  actor: Caller
  fetch?: typeof fetch
  timeoutMs?: number
}

const MAX_MESSAGE = 500

/** Joins encoded path segments. Ids and months are already shape-checked by the tool schemas. */
export function apiPath(...segments: string[]): string {
  return '/api/finance/' + segments.map((s) => encodeURIComponent(s)).join('/')
}

function buildUrl(baseUrl: string, path: string, query?: Query): URL {
  const url = new URL(path, baseUrl)
  // Checked after parsing, so a dot segment cannot climb out of the finance API.
  if (url.origin !== new URL(baseUrl).origin || !url.pathname.startsWith('/api/finance/')) {
    throw new Error(`refusing non-finance path ${url.pathname}`)
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue
    url.searchParams.set(key, String(value))
  }
  return url
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null
  const text = await response.text()
  if (text.length === 0) return null
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The API's own message, which it writes for agents (field errors, refusals). */
function apiMessage(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined
  const { error, code } = body as { error?: unknown; code?: unknown }
  if (typeof error !== 'string' || error.trim() === '') return undefined
  const message = error.length > MAX_MESSAGE ? error.slice(0, MAX_MESSAGE) + '…' : error
  return typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code)
    ? `${message} (code ${code})`
    : message
}

/**
 * Maps a finance API failure to an error. 4xx become ToolErrors carrying the
 * API's agent-facing message; 5xx stay plain Errors, so their details reach the
 * logs and never the model.
 */
export function errorForResponse(status: number, body: unknown): Error {
  const message = apiMessage(body)
  if (status === 401) {
    return new ToolError(
      'The finance API did not accept the gateway key. The gateway needs reconfiguring; your input was not the problem.'
    )
  }
  if (status === 403) return new ToolError(message ?? 'This caller is not allowed to do that.')
  if (status === 404) return new ToolError(message ?? 'Not found. Check the id with a list tool.')
  if (status === 429) return new ToolError('The finance API is rate limiting; try again shortly.')
  if (status >= 400 && status < 500) {
    return new ToolError(message ?? `The finance API refused the request (status ${status}).`)
  }
  return new Error(`finance API responded ${status}`)
}

export function createFinanceClient(opts: FinanceClientOptions): FinanceClient {
  const doFetch = opts.fetch ?? fetch
  const timeoutMs = opts.timeoutMs ?? 30_000

  const call = async (
    method: 'GET' | WriteMethod,
    key: string,
    url: URL,
    body?: unknown,
    callTimeoutMs = timeoutMs
  ): Promise<unknown> => {
    const headers: Record<string, string> = {
      authorization: `Bearer ${key}`,
      accept: 'application/json',
    }
    if (method !== 'GET') headers['x-finance-actor'] = opts.actor
    if (body !== undefined) headers['content-type'] = 'application/json'
    const correlationId = currentCorrelationId()
    if (correlationId) headers['x-correlation-id'] = correlationId

    let response: Response
    try {
      response = await doFetch(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(callTimeoutMs),
        redirect: 'error',
      })
    } catch {
      // A write may have reached the API before the connection dropped or timed out,
      // so a blind retry could apply it twice (a second goal, a second sync).
      throw new ToolError(
        method === 'GET'
          ? 'The finance API could not be reached; try again later.'
          : 'The finance API did not answer, so the change may or may not have been made. Check with a read tool before trying again.'
      )
    }

    const parsed = await readBody(response)
    if (!response.ok) throw errorForResponse(response.status, parsed)
    if (parsed === undefined) throw new Error(`finance API sent a non-JSON ${response.status} body`)
    return parsed
  }

  return {
    read: async (path, query) => call('GET', opts.roKey, buildUrl(opts.baseUrl, path, query)),
    write: async (method, path, body, options) => {
      if (!opts.rwKey) throw new ToolError('This caller cannot make changes.')
      return call(method, opts.rwKey, buildUrl(opts.baseUrl, path), body, options?.timeoutMs)
    },
  }
}

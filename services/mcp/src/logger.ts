import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Structured JSON logger, one line per event.
 *
 * Callers must never pass secrets, request bodies, tool arguments or bank text
 * as fields: the gateway logs only tool names, callers, statuses and timings.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

export interface LogContext {
  correlationId: string
  /** The authenticated caller (from its bearer token). */
  caller?: string
}

const contextStorage = new AsyncLocalStorage<LogContext>()

/** Run `fn` with a correlation id (and caller) that every log line inside it carries. */
export function withLogContext<T>(ctx: LogContext, fn: () => T): T {
  return contextStorage.run(ctx, fn)
}

export function currentCorrelationId(): string | undefined {
  return contextStorage.getStore()?.correlationId
}

export type LogSink = (line: string) => void

export interface Logger {
  readonly service: string
  debug(event: string, fields?: Record<string, unknown>): void
  info(event: string, fields?: Record<string, unknown>): void
  warn(event: string, fields?: Record<string, unknown>): void
  error(event: string, fields?: Record<string, unknown>): void
}

export interface LoggerOptions {
  level?: LogLevel
  sink?: LogSink
}

function serializeError(err: unknown): unknown {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack }
  return err
}

export function createLogger(service: string, opts: LoggerOptions = {}): Logger {
  const envLevel = process.env.LOG_LEVEL as LogLevel | undefined
  const threshold = LEVELS[opts.level ?? (envLevel && envLevel in LEVELS ? envLevel : 'info')]
  const sink: LogSink = opts.sink ?? ((line) => process.stdout.write(line + '\n'))

  const emit = (level: LogLevel, event: string, fields?: Record<string, unknown>) => {
    if (LEVELS[level] < threshold) return
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      service,
      event,
      correlationId: currentCorrelationId() ?? null,
    }
    const caller = contextStorage.getStore()?.caller
    if (caller !== undefined) record.caller = caller
    if (fields) {
      for (const [k, v] of Object.entries(fields)) {
        if (k in record) continue // never let fields clobber the envelope
        record[k] = k === 'err' || k === 'error' ? serializeError(v) : v
      }
    }
    let line: string
    try {
      line = JSON.stringify(record)
    } catch {
      line = JSON.stringify({ ...record, fields: '[unserializable]' })
    }
    sink(line)
  }

  return {
    service,
    debug: (e, f) => emit('debug', e, f),
    info: (e, f) => emit('info', e, f),
    warn: (e, f) => emit('warn', e, f),
    error: (e, f) => emit('error', e, f),
  }
}

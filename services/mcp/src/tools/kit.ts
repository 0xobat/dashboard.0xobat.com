import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import type { Caller } from '../auth'
import { ToolError } from '../errors'
import type { FinanceClient } from '../finance-client'
import type { Logger } from '../logger'
import type { RateLimiter, ToolAccess } from '../rate-limit'
import { BANK_TEXT_NOTICE, labelBankText } from '../untrusted'

export interface ToolContext {
  client: FinanceClient
  /** The tool's own timeout, when it needs longer than the client default. */
  timeoutMs?: number
}

export interface ToolDefinition<Shape extends z.ZodRawShape> {
  name: string
  /** read tools are safe to auto-allow; write tools should need approval in the agent. */
  access: ToolAccess
  title: string
  description: string
  inputSchema: Shape
  /** Removes or overwrites something the caller cannot get back by calling again. */
  destructive?: boolean
  /** The route can carry bank text; `extraFields` names tool-specific bank fields. */
  bankText?: BankTextOrigin
  /** Overrides the finance client's timeout for this tool's call. */
  timeoutMs?: number
  /** Calls the finance API and returns its JSON; the kit labels bank text and shapes the result. */
  handler: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<unknown>
}

/** A tool with its argument type erased, so read and write tools can share one list. */
export interface AnyTool {
  name: string
  access: ToolAccess
  title: string
  description: string
  inputSchema: z.ZodRawShape
  destructive?: boolean
  bankText?: BankTextOrigin
  timeoutMs?: number
  handler: (args: never, ctx: ToolContext) => Promise<unknown>
}

/** Marks a tool whose route can return bank text. */
export interface BankTextOrigin {
  /** Field names that are bank text for this tool only (a rule's `pattern`). */
  extraFields?: readonly string[]
}

export function defineTool<Shape extends z.ZodRawShape>(def: ToolDefinition<Shape>): AnyTool {
  return def as unknown as AnyTool
}

// Shared argument shapes, mirroring the finance API route contract.
export const idArg = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be an id returned by a list tool')
export const monthArg = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be YYYY-MM')
export const dayArg = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'must be YYYY-MM-DD')
  // Round-trip, so 2026-02-30 is refused instead of rolling over to March 2.
  .refine((d) => {
    const time = Date.parse(`${d}T00:00:00Z`)
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === d
  }, 'is not a real date')
export const moneyArg = z.number().finite().min(-1e9).max(1e9)

/**
 * The result the model sees: JSON with bank text wrapped. A tool whose route
 * can carry bank text (or any result that turned out to hold some) opens with
 * the notice, both as its own content block and as a top-level `notice` field
 * of the JSON, so it survives a client that keeps only the JSON.
 */
export function toolResult(payload: unknown, origin?: BankTextOrigin): CallToolResult {
  const { value, wrapped } = labelBankText(payload, origin?.extraFields)
  const labelled = origin !== undefined || wrapped > 0
  let body: unknown = value ?? null
  if (labelled) {
    body =
      body !== null && typeof body === 'object' && !Array.isArray(body)
        ? { notice: BANK_TEXT_NOTICE, ...(body as Record<string, unknown>) }
        : { notice: BANK_TEXT_NOTICE, data: body }
  }
  const content: CallToolResult['content'] = []
  if (labelled) content.push({ type: 'text', text: BANK_TEXT_NOTICE })
  content.push({ type: 'text', text: JSON.stringify(body, null, 2) })
  return { content }
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

export interface RegisterContext {
  caller: Caller
  client: FinanceClient
  limiter: RateLimiter
  logger: Logger
}

/**
 * Registers a tool with consistent annotations, rate limiting, logging and
 * error handling. The access level shows in the MCP
 * annotations and as a `[read]` / `[write]` prefix on the description.
 *
 * Logs carry the tool name, access and timing only: never the arguments or the
 * result, which can hold bank text and notes.
 */
export function registerTool(server: McpServer, ctx: RegisterContext, def: AnyTool): void {
  const readOnly = def.access === 'read'
  const { logger } = ctx
  server.registerTool(
    def.name,
    {
      title: def.title,
      description: `[${def.access}] ${def.description}`,
      inputSchema: def.inputSchema,
      annotations: {
        title: def.title,
        readOnlyHint: readOnly,
        destructiveHint: def.destructive ?? false,
        idempotentHint: readOnly,
        openWorldHint: !readOnly,
      },
    },
    (async (args: never) => {
      const started = Date.now()
      const decision = ctx.limiter.take(ctx.caller, def.access)
      if (!decision.ok) {
        logger.warn('tool.rate_limited', { tool: def.name, access: def.access })
        return errorResult(
          `Rate limit reached for ${def.access} tools; try again in ${decision.retryAfterSeconds}s.`
        )
      }
      logger.info('tool.call', { tool: def.name, access: def.access })
      try {
        const payload = await def.handler(args, { client: ctx.client, timeoutMs: def.timeoutMs })
        logger.info('tool.ok', { tool: def.name, durationMs: Date.now() - started })
        return toolResult(payload, def.bankText)
      } catch (err) {
        if (err instanceof ToolError) {
          // The message can echo API text; it is for the model, so it stays out of the logs.
          logger.warn('tool.refused', { tool: def.name, durationMs: Date.now() - started })
          return errorResult(err.message)
        }
        logger.error('tool.error', { tool: def.name, durationMs: Date.now() - started, err })
        return errorResult('Internal error; see gateway logs.')
      }
    }) as never
  )
}

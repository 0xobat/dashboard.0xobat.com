import type { Caller } from '../auth'
import type { AnyTool } from './kit'
import { READ_TOOLS } from './read'
import { WRITE_TOOLS } from './write'

/**
 * Which tools each caller sees (spec §6 Access). Anything not listed does not
 * exist for that caller: it is neither listed nor callable.
 *
 * - claude: every read and write tool.
 * - reader: read tools only.
 * - snapshot: the snapshot writer's token (the daily Venn job) sees only
 *   record_business_snapshot, so a leaked snapshot token can write a snapshot
 *   and nothing else, and cannot read the ledger.
 */
export const SNAPSHOT_TOOLS: readonly string[] = ['record_business_snapshot']

const ALL_TOOLS: AnyTool[] = [...READ_TOOLS, ...WRITE_TOOLS]

export const CALLER_TOOLS: Record<Caller, readonly string[]> = {
  claude: ALL_TOOLS.map((t) => t.name),
  reader: READ_TOOLS.map((t) => t.name),
  snapshot: SNAPSHOT_TOOLS,
}

/** The tool definitions a caller may see and call, in list order. */
export function callerTools(caller: Caller): AnyTool[] {
  const allowed = new Set(CALLER_TOOLS[caller])
  return ALL_TOOLS.filter((t) => allowed.has(t.name))
}

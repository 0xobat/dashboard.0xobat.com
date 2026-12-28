import { stubPrisma } from '../stub-prisma'

/**
 * In-memory tables on the shared Prisma client, for the finance writes: they
 * answer the plain query shapes lib/finance uses, and a $transaction that
 * throws puts every table back. No database involved.
 */
export type Row = Record<string, unknown>
type Order = Record<string, string>
type Args = { where?: Row; data?: Row | Row[]; orderBy?: Order | Order[]; take?: number }
type GroupArgs = { by: string[]; where?: Row; _sum?: Row }
/** A row's relations (its account, its category), looked up when it is read. */
type Relations = (row: Row) => Row

const plain = (v: unknown): unknown =>
  v instanceof Date
    ? v.getTime()
    : v !== null && typeof v === 'object' && 'toFixed' in v
      ? Number(v)
      : (v ?? null)

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond === undefined) return true
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w))
    // A compound unique key: { accountId_month: { accountId, month } }.
    if (key.includes('_')) return matches(row, cond as Row)
    if (key === 'AND') return (cond as Row[]).every((w) => matches(row, w))
    const value = plain(row[key])
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
      return value === plain(cond)
    }
    // A relation filter: { account: { userId } } reads the row's nested object.
    const nested = row[key]
    if (Array.isArray(nested) && 'some' in cond) {
      return nested.some((n: Row) => matches(n, cond.some as Row))
    }
    if (nested !== null && typeof nested === 'object' && !(nested instanceof Date)) {
      if (!('toFixed' in nested)) return matches(nested as Row, cond as Row)
    }
    return Object.entries(cond as Row).every(([op, arg]) => {
      if (op === 'in') return (arg as unknown[]).map(plain).includes(value)
      if (op === 'not') return value !== plain(arg)
      if (value === null) return false
      if (op === 'gt') return (value as number) > (plain(arg) as number)
      if (op === 'gte') return (value as number) >= (plain(arg) as number)
      if (op === 'lt') return (value as number) < (plain(arg) as number)
      if (op === 'lte') return (value as number) <= (plain(arg) as number)
      throw new Error(`fake tables: unsupported operator ${op}`)
    })
  })
}

function table(name: string, rows: Row[], relations: Relations = () => ({})) {
  let next = 1
  const copy = (r: Row) => ({ ...r, ...relations(r) })
  const find = (args: Args = {}) => {
    const hit = rows.filter((r) => matches(copy(r), args.where))
    // Several orders: the first is enough for what these specs check.
    const [key, dir] = Object.entries([args.orderBy ?? {}].flat()[0] ?? {})[0] ?? []
    if (key) {
      const by = (r: Row) => plain(r[key]) as number
      hit.sort((a, b) => (by(a) < by(b) ? -1 : 1) * (dir === 'desc' ? -1 : 1))
    }
    return hit.slice(0, args.take)
  }
  const only = (args: Args) => {
    const row = find(args)[0]
    if (!row) throw new Error(`${name}: record not found`)
    return row
  }
  const insert = (data: Row) => {
    const row = { id: `${name}-${next++}`, ...data }
    rows.push(row)
    return copy(row)
  }
  const drop = (gone: Row[]) =>
    rows.splice(0, rows.length, ...rows.filter((r) => !gone.includes(r)))
  return {
    findMany: async (args?: Args) => find(args).map(copy),
    findFirst: async (args?: Args) => find(args).map(copy)[0] ?? null,
    findUnique: async (args?: Args) => find(args).map(copy)[0] ?? null,
    findFirstOrThrow: async (args: Args) => copy(only(args)),
    findUniqueOrThrow: async (args: Args) => copy(only(args)),
    count: async (args?: Args) => find(args).length,
    aggregate: async () => ({ _max: {} }),
    groupBy: async ({ by, where, _sum }: GroupArgs) => {
      const groups = new Map<string, Row & { _sum: Record<string, number> }>()
      for (const r of find({ where })) {
        const key = JSON.stringify(by.map((k) => plain(r[k])))
        const group = groups.get(key) ?? {
          ...Object.fromEntries(by.map((k) => [k, r[k]])),
          _sum: {},
        }
        for (const k of Object.keys(_sum ?? {})) {
          group._sum[k] = (group._sum[k] ?? 0) + Number(r[k])
        }
        groups.set(key, group)
      }
      return [...groups.values()]
    },
    create: async (args: Args) => insert(args.data as Row),
    createMany: async (args: Args) => ({ count: (args.data as Row[]).map(insert).length }),
    update: async (args: Args) => copy(Object.assign(only(args), args.data)),
    updateMany: async (args: Args) => ({
      count: find(args).map((r) => Object.assign(r, args.data)).length,
    }),
    updateManyAndReturn: async (args: Args) =>
      find(args).map((r) => copy(Object.assign(r, args.data))),
    upsert: async (args: { where: Row; create: Row; update: Row }) => {
      const row = find(args)[0]
      return row ? copy(Object.assign(row, args.update)) : insert(args.create)
    },
    delete: async (args: Args) => {
      const row = only(args)
      drop([row])
      return row
    },
    deleteMany: async (args: Args) => {
      const gone = find(args)
      drop(gone)
      return { count: gone.length }
    },
  }
}

/**
 * Puts `seed` (table name to rows) in place of the real tables; the rows are
 * live. `relations` gives a table's rows the related rows a query includes.
 */
export function fakeTables<T extends Record<string, Row[]>>(
  seed: T,
  relations: { [K in keyof T]?: Relations } = {}
) {
  // No settings row unless a spec seeds one: every user reads the defaults.
  const rows = { auditLog: [] as Row[], settings: [] as Row[], ...seed }
  const tables: Row = Object.fromEntries(
    Object.entries(rows).map(([name, list]) => [name, table(name, list, relations[name])])
  )
  /** SQL text of every raw call, in order: the locks. */
  const raw: { sql: string; values: unknown[] }[] = []
  const record = async (parts: TemplateStringsArray, ...values: unknown[]) => {
    raw.push({ sql: parts.join('?'), values })
    return []
  }
  const db: Row = { ...tables, $executeRaw: record, $queryRaw: record }
  db.$transaction = async (run: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[]) => {
    if (Array.isArray(run)) return Promise.all(run)
    const before = Object.values(rows).map((list) => list.map((r) => ({ ...r })))
    try {
      return await run(db)
    } catch (error) {
      Object.values(rows).forEach((list, i) => list.splice(0, list.length, ...before[i]!))
      throw error
    }
  }
  stubPrisma(Object.fromEntries(Object.entries(db).map(([k, value]) => [k, { value }])))
  return { ...rows, raw, db }
}

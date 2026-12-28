import type { Prisma, PrismaClient } from '@prisma/client'
import type { Transaction as PlaidTransaction } from 'plaid'

/**
 * An in-memory stand-in for the tables a Plaid sync writes, answering the
 * query shapes lib/plaid uses the way Postgres would. No database involved.
 */

type Row = Record<string, unknown>

const comparable = (v: unknown): unknown => {
  if (v instanceof Date) return v.getTime()
  if (v !== null && typeof v === 'object' && 'toFixed' in v) return Number(v)
  return v
}

function matches(row: Row, where: Row | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, cond]) => {
    if (cond === undefined) return true
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w))
    const value = row[key] ?? null
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
      return comparable(value) === comparable(cond)
    }
    return Object.entries(cond as Row).every(([op, arg]) => {
      if (op === 'mode') return true
      if (op === 'in') return (arg as unknown[]).includes(value)
      if (op === 'not') return comparable(value) !== comparable(arg)
      if (op === 'gte') return Number(comparable(value)) >= Number(comparable(arg))
      if (op === 'lte') return Number(comparable(value)) <= Number(comparable(arg))
      if (op === 'contains') return String(value).toLowerCase().includes(String(arg).toLowerCase())
      throw new Error(`fake ledger: unsupported operator ${op}`)
    })
  })
}

const DEFAULTS: Row = {
  originalDescription: null,
  categoryId: null,
  categorySource: null,
  isTransfer: false,
  isExcluded: false,
  isPending: false,
  plaidTransactionId: null,
  notes: null,
  importBatchId: null,
  source: 'PLAID',
  descriptionEdited: false,
}

type Args = { where?: Row; data?: Row | Row[] }

function table(rows: Row[], count: () => void, prefix: string, defaults: Row = {}) {
  let next = 1
  const insert = (data: Row): Row => {
    const id = data.plaidTransactionId
    if (id && rows.some((r) => r.plaidTransactionId === id)) {
      throw new Error('Unique constraint failed on plaid_transaction_id')
    }
    const row = { ...defaults, id: `${prefix}${next++}`, ...data }
    rows.push(row)
    return row
  }
  const find = (args?: Args) => rows.filter((r) => matches(r, args?.where))
  return {
    async findMany(args?: Args) {
      count()
      return find(args).map((r) => ({ ...r }))
    },
    async findFirst(args?: Args) {
      count()
      const row = find(args)[0]
      return row ? { ...row } : null
    },
    async count(args?: Args) {
      count()
      return find(args).length
    },
    async create(args: Args) {
      count()
      return insert(args.data as Row)
    },
    async createMany(args: Args) {
      count()
      for (const d of args.data as Row[]) insert(d)
      return { count: (args.data as Row[]).length }
    },
    async update(args: Args) {
      count()
      const row = find(args)[0]
      if (!row) throw new Error('Record to update not found')
      return Object.assign(row, args.data)
    },
    async updateMany(args: Args) {
      count()
      const hit = find(args)
      for (const r of hit) Object.assign(r, args.data)
      return { count: hit.length }
    },
    async deleteMany(args: Args) {
      count()
      const hit = new Set(find(args))
      const kept = rows.filter((r) => !hit.has(r))
      rows.splice(0, rows.length, ...kept)
      return { count: hit.size }
    },
  }
}

export function fakeLedger(seed: {
  transactions?: Row[]
  accounts?: Row[]
  plaidItems?: Row[]
  plaidAccounts?: Row[]
}) {
  const decimal = (r: Row) => ({
    ...DEFAULTS,
    userId: 'u1',
    accountId: 'chq',
    ...r,
    date: new Date(`${String(r.date)}T00:00:00Z`),
  })
  const transactions = (seed.transactions ?? []).map(decimal) as Row[]
  const accounts = seed.accounts ?? []
  const plaidItems = seed.plaidItems ?? []
  const plaidAccounts = seed.plaidAccounts ?? []
  const auditLog: Row[] = []
  let queries = 0
  const count = () => void queries++
  const db = {
    transaction: table(transactions, count, 'new-', DEFAULTS),
    account: table(accounts, count, 'acc-'),
    plaidItem: table(plaidItems, count, 'item-'),
    plaidAccount: table(plaidAccounts, count, 'pa-'),
    auditLog: table(auditLog, count, 'audit-'),
  }
  const tables = [transactions, accounts, plaidItems, plaidAccounts, auditLog]
  return {
    tx: db as unknown as Prisma.TransactionClient,
    /** A client whose $transaction puts every table back when the callback throws. */
    client: {
      async $transaction(run: (tx: unknown) => Promise<unknown>) {
        const before = tables.map((rows) => rows.map((r) => ({ ...r })))
        try {
          return await run(db)
        } catch (error) {
          tables.forEach((rows, i) => rows.splice(0, rows.length, ...before[i]!))
          throw error
        }
      },
    } as unknown as PrismaClient,
    transactions,
    accounts,
    plaidItems,
    plaidAccounts,
    auditLog,
    queries: () => queries,
    /** Sum of the rows reports would count, in dollars. */
    total: () =>
      Math.round(
        transactions.filter((t) => !t.isExcluded).reduce((s, t) => s + Number(t.amount), 0) * 100
      ) / 100,
  }
}

/** A Plaid transaction. `amount` is Plaid's sign: money out is positive. */
export function plaidTxn(
  t: Partial<PlaidTransaction> & { transaction_id: string; date: string; amount: number }
): PlaidTransaction {
  return {
    account_id: 'p-chq',
    name: 'STORE',
    merchant_name: null,
    pending: false,
    pending_transaction_id: null,
    ...t,
  } as PlaidTransaction
}

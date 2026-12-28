import type { Account, AccountType, PlaidAccount, PrismaClient } from '@prisma/client'
import { BASE_CURRENCY } from '../finance/currency'
import { normaliseName } from './normalise'
import { daysBetween } from './pipeline'
import { monthEnd } from './net-worth'
import type { ParsedRow } from './parsers/types'
import type { SourceKeyInfo } from './sources'

/**
 * Maps every source key to an own account and records it in `account_aliases`.
 * Nothing is asked interactively: each decision and how it was made goes into
 * the returned table for the import report.
 *
 * Bank keys first, in this order: an existing alias, the Plaid mask (last four
 * of a Wealthsimple account number, at the same bank), then the account or Plaid name within the
 * same institution; ties are broken by how many of the key's rows match the
 * account's existing transactions. A bank key nothing matches gets a new
 * account. Monarch keys then match the bank keys' names, account names and
 * Plaid names, or a Plaid mask that ends the key's digits; ties again go to row
 * overlap. A Monarch key nothing matches stays unmapped.
 */

export type MappingMethod = 'alias' | 'mask' | 'name' | 'overlap' | 'created' | 'unmapped'

export interface MappingEntry {
  source: SourceKeyInfo['source']
  key: string
  displayName: string
  accountId: string | null
  accountName: string | null
  method: MappingMethod
}

interface Row {
  accountId: string
  date: string
  amount: string
}

export type AccountWithPlaid = Account & {
  plaidAccounts: (PlaidAccount & { plaidItem?: { institutionName: string | null } | null })[]
}

const tokens = (s: string) => new Set(normaliseName(s).split(' ').filter(Boolean))

/** All tokens of the shorter name appear in the longer (and it is not empty). */
function namesMatch(a: string, b: string): boolean {
  const ta = tokens(a)
  const tb = tokens(b)
  if (ta.size === 0 || tb.size === 0) return false
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta]
  return [...small].every((t) => big.has(t))
}

function accountNames(a: AccountWithPlaid): string[] {
  return [a.name, ...a.plaidAccounts.flatMap((p) => [p.name, p.officialName ?? ''])].filter(Boolean)
}

/** The account's bank: its own institution, else the institution of the Plaid item it links. */
function institutionOf(a: AccountWithPlaid): SourceKeyInfo['institution'] {
  return (
    institutionKind(a.institution) ??
    a.plaidAccounts.map((p) => institutionKind(p.plaidItem?.institutionName)).find(Boolean) ??
    null
  )
}

function institutionKind(name: string | null | undefined): SourceKeyInfo['institution'] {
  const n = normaliseName(name ?? '')
  if (n.includes('wealthsimple')) return 'wealthsimple'
  if (n.includes('cibc')) return 'cibc'
  if (n.includes('american express') || n.includes('amex')) return 'amex'
  return null
}

/**
 * The one unclaimed account whose Plaid mask is the last four of the key's
 * account number, at the key's bank: last fours repeat across banks, so a
 * Wealthsimple key never lands on a CIBC account that shares them.
 */
export function maskMatch(
  k: SourceKeyInfo,
  accounts: readonly AccountWithPlaid[],
  claimed: ReadonlySet<string>
): AccountWithPlaid | null {
  if (!k.accountNumber) return null
  const last4 = k.accountNumber.slice(-4)
  const hits = accounts.filter(
    (a) =>
      !claimed.has(a.id) &&
      (!k.institution || institutionOf(a) === k.institution) &&
      a.plaidAccounts.some((p) => p.mask === last4)
  )
  return hits.length === 1 ? hits[0]! : null
}

/**
 * Accounts whose Plaid mask ends a run of digits in a Monarch account name.
 * When the name says which bank it is, only that bank's accounts count: last
 * fours repeat across banks.
 */
export function monarchMaskCandidates(
  name: string,
  accounts: readonly AccountWithPlaid[]
): AccountWithPlaid[] {
  const digits = name.match(/\d{4,}/g) ?? []
  const bank = institutionKind(name)
  return accounts.filter(
    (a) =>
      (!bank || institutionOf(a) === bank) &&
      a.plaidAccounts.some((p) => p.mask && digits.some((d) => d.endsWith(p.mask!)))
  )
}

const TYPES_FOR_KIND: Record<SourceKeyInfo['kind'], AccountType[]> = {
  cash: ['CASH'],
  card: ['CREDIT_CARD'],
  investment: ['INVESTMENT'],
  debt: ['DEBT'],
}

/** Rows of `keyRows` that have a same-amount row within 2 days on the account. */
function overlap(keyRows: readonly ParsedRow[], accountRows: readonly Row[]): number {
  const byAmount = new Map<string, string[]>()
  for (const r of accountRows) byAmount.set(r.amount, [...(byAmount.get(r.amount) ?? []), r.date])
  let n = 0
  for (const r of keyRows) {
    const dates = byAmount.get(r.amount.toFixed(2)) ?? []
    if (dates.some((d) => daysBetween(d, r.date) <= 2)) n++
  }
  return n
}

function pickByOverlap(
  candidates: AccountWithPlaid[],
  keyRows: readonly ParsedRow[],
  rowsByAccount: ReadonlyMap<string, Row[]>
): AccountWithPlaid | null {
  const scored = candidates
    .map((a) => ({ a, n: overlap(keyRows, rowsByAccount.get(a.id) ?? []) }))
    .sort((x, y) => y.n - x.n)
  if (scored.length === 0) return null
  if (scored.length === 1) return scored[0]!.a
  const top = scored[0]!.n
  if (top > 0 && top > scored[1]!.n) return scored[0]!.a
  // A tie between accounts: the one Plaid links wins, when exactly one is linked.
  const linked = scored.filter((s) => s.n === top && top > 0 && s.a.plaidAccounts.length > 0)
  return linked.length === 1 ? linked[0]!.a : null
}

export interface EnsureAccountsOptions {
  db: PrismaClient
  userId: string
  keys: readonly SourceKeyInfo[]
  /** Every parsed row, any date, by `${source}|${key}`: used to break name ties. */
  rowsByKey: ReadonlyMap<string, ParsedRow[]>
}

export async function ensureAccounts(opts: EnsureAccountsOptions): Promise<MappingEntry[]> {
  const { db, userId, keys, rowsByKey } = opts
  const accounts: AccountWithPlaid[] = await db.account.findMany({
    where: { userId },
    include: { plaidAccounts: { include: { plaidItem: { select: { institutionName: true } } } } },
  })
  const existing = await db.accountAlias.findMany({ where: { userId, account: { userId } } })
  const aliasOf = new Map(existing.map((a) => [`${a.source}|${a.key}`, a.accountId]))

  const txns = await db.transaction.findMany({
    where: { userId },
    select: { accountId: true, date: true, amount: true },
  })
  const rowsByAccount = new Map<string, Row[]>()
  for (const t of txns) {
    const row = {
      accountId: t.accountId,
      date: t.date.toISOString().slice(0, 10),
      amount: t.amount.toFixed(2),
    }
    rowsByAccount.set(t.accountId, [...(rowsByAccount.get(t.accountId) ?? []), row])
  }

  // An account a bank key already owns is taken; one only a Monarch key maps
  // to is not (bank file first: a new bank export for a Monarch-sourced
  // account takes it over, and Monarch becomes its category donor).
  const claimed = new Set(existing.filter((a) => a.source !== 'monarch').map((a) => a.accountId))
  const result = new Map<string, MappingEntry>()
  const set = (k: SourceKeyInfo, account: Account | null, method: MappingMethod) =>
    result.set(`${k.source}|${k.key}`, {
      source: k.source,
      key: k.key,
      displayName: k.displayName,
      accountId: account?.id ?? null,
      accountName: account?.name ?? null,
      method,
    })
  const byId = new Map(accounts.map((a) => [a.id, a]))

  const bankKeys = keys.filter((k) => k.source !== 'monarch')
  const monarchKeys = keys.filter((k) => k.source === 'monarch')

  // 1. Existing aliases.
  for (const k of keys) {
    const id = aliasOf.get(`${k.source}|${k.key}`)
    if (id && byId.has(id)) set(k, byId.get(id)!, 'alias')
  }
  const pending = () => bankKeys.filter((k) => !result.has(`${k.source}|${k.key}`))

  // 2. Plaid mask = last four of the account number.
  for (const k of pending()) {
    const hit = maskMatch(k, accounts, claimed)
    if (hit) {
      set(k, hit, 'mask')
      claimed.add(hit.id)
    }
  }

  // 3. Name within the institution (and type, for keys without a number); overlap breaks ties.
  const claims = new Map<string, { k: SourceKeyInfo; n: number; method: MappingMethod }[]>()
  for (const k of pending()) {
    let candidates = accounts.filter(
      (a) => !claimed.has(a.id) && (!k.institution || institutionOf(a) === k.institution)
    )
    if (!k.accountNumber)
      candidates = candidates.filter((a) => TYPES_FOR_KIND[k.kind].includes(a.type))
    else
      candidates = candidates.filter((a) =>
        accountNames(a).some((n) => namesMatch(n, k.displayName))
      )
    const keyRows = rowsByKey.get(`${k.source}|${k.key}`) ?? []
    const pick =
      candidates.length === 1 ? candidates[0]! : pickByOverlap(candidates, keyRows, rowsByAccount)
    if (!pick) continue
    const n = overlap(keyRows, rowsByAccount.get(pick.id) ?? [])
    claims.set(pick.id, [
      ...(claims.get(pick.id) ?? []),
      { k, n, method: candidates.length === 1 ? 'name' : 'overlap' },
    ])
  }
  for (const [accountId, list] of claims) {
    const sorted = [...list].sort((a, b) => b.n - a.n)
    const best = sorted[0]!
    if (sorted.length > 1 && sorted[1]!.n === best.n) continue
    set(best.k, byId.get(accountId)!, list.length > 1 ? 'overlap' : best.method)
    claimed.add(accountId)
  }

  // 4. Anything left gets a new account.
  for (const k of pending()) {
    const type: AccountType = TYPES_FOR_KIND[k.kind][0]!
    const created = await db.account.create({
      data: {
        userId,
        name: k.displayName.replace(/\s+/g, ' ').trim().slice(0, 100) || k.key,
        type,
        institution:
          k.institution === 'wealthsimple'
            ? 'Wealthsimple'
            : k.institution === 'cibc'
              ? 'CIBC'
              : null,
        // Import files carry no currency the app keeps: the bank parsers read CAD rows only.
        currency: BASE_CURRENCY,
        tracksCashflow: !k.balanceOnly,
      },
    })
    const withPlaid = { ...created, plaidAccounts: [] }
    accounts.push(withPlaid)
    byId.set(created.id, withPlaid)
    set(k, created, 'created')
    claimed.add(created.id)
  }

  // 5. Monarch keys: names of bank keys and accounts, or the Plaid mask in the key's digits.
  const bankNames = new Map<string, string[]>()
  for (const k of bankKeys) {
    const entry = result.get(`${k.source}|${k.key}`)
    if (!entry?.accountId) continue
    bankNames.set(entry.accountId, [...(bankNames.get(entry.accountId) ?? []), k.displayName])
  }
  const bankRowsByAccount = new Map<string, Row[]>()
  for (const k of bankKeys) {
    const id = result.get(`${k.source}|${k.key}`)?.accountId
    if (!id) continue
    const rows = (rowsByKey.get(`${k.source}|${k.key}`) ?? []).map((r) => ({
      accountId: id,
      date: r.date,
      amount: r.amount.toFixed(2),
    }))
    bankRowsByAccount.set(id, [...(bankRowsByAccount.get(id) ?? []), ...rows])
  }
  for (const k of monarchKeys) {
    if (result.has(`${k.source}|${k.key}`)) continue
    const byName = accounts.filter((a) =>
      [...accountNames(a), ...(bankNames.get(a.id) ?? [])].some((n) => namesMatch(n, k.key))
    )
    const byMask = monarchMaskCandidates(k.key, accounts)
    const candidates = byName.length > 0 ? byName : byMask
    const keyRows = rowsByKey.get(`${k.source}|${k.key}`) ?? []
    let pick: AccountWithPlaid | null = null
    let method: MappingMethod = byName.length > 0 ? 'name' : 'mask'
    if (candidates.length === 1) pick = candidates[0]!
    else if (candidates.length > 1) {
      const merged = new Map<string, Row[]>()
      for (const a of candidates) {
        merged.set(a.id, [
          ...(bankRowsByAccount.get(a.id) ?? []),
          ...(rowsByAccount.get(a.id) ?? []),
        ])
      }
      pick = pickByOverlap(candidates, keyRows, merged)
      method = 'overlap'
    }
    set(k, pick, pick ? method : 'unmapped')
  }

  // Record aliases.
  for (const entry of result.values()) {
    if (!entry.accountId || entry.method === 'alias') continue
    await db.accountAlias.upsert({
      where: { userId_source_key: { userId, source: entry.source, key: entry.key } },
      create: { userId, source: entry.source, key: entry.key, accountId: entry.accountId },
      update: { accountId: entry.accountId },
    })
  }

  return keys.map((k) => result.get(`${k.source}|${k.key}`)!)
}

export interface ClosedAccount {
  accountNumber: string
  lastMonth: string // YYYY-MM, its last CSV statement month
  closedAt: string // YYYY-MM-DD, that month's last day
}

/**
 * Wealthsimple accounts the CSV export has but the PDF export does not. The
 * PDF export only contains open accounts, so these are closed: closed at the
 * end of their last statement month. With no PDFs at all nothing is inferred.
 */
export function closedWealthsimpleAccounts(
  csvFiles: readonly { accountNumber: string; month: string }[],
  pdfAccountNumbers: ReadonlySet<string>
): ClosedAccount[] {
  if (pdfAccountNumbers.size === 0) return []
  const last = new Map<string, string>()
  for (const f of csvFiles) {
    if (pdfAccountNumbers.has(f.accountNumber)) continue
    const seen = last.get(f.accountNumber)
    if (!seen || seen < f.month) last.set(f.accountNumber, f.month)
  }
  return [...last]
    .map(([accountNumber, lastMonth]) => ({
      accountNumber,
      lastMonth,
      closedAt: monthEnd(lastMonth),
    }))
    .sort((a, b) => a.accountNumber.localeCompare(b.accountNumber))
}

export interface AccountLifecycle {
  /** Accounts to mark closed (isActive false) as of the date. */
  close: { accountId: string; key: string; closedAt: string }[]
  /** Accounts the PDF export shows open: a closedAt left by an earlier run is cleared. */
  open: string[]
  /** Accounts holding a line of credit: a debt, whatever Plaid calls it. */
  debt: string[]
  /** Accounts a closed key shares with an open key; they must be split, never merged. */
  conflated: { accountId: string; closedKey: string; openKeys: string[] }[]
}

/**
 * What the export says about each mapped account's life: which are closed
 * (closedWealthsimpleAccounts), which are open, which are debts. Pure; the
 * run script applies it.
 */
export function accountLifecycle(
  mapping: readonly MappingEntry[],
  keys: readonly SourceKeyInfo[],
  closed: readonly { accountNumber: string; closedAt: string }[],
  openAccountNumbers: ReadonlySet<string>
): AccountLifecycle {
  const accountOf = new Map(mapping.map((m) => [`${m.source}|${m.key}`, m.accountId]))
  const closedKeys = new Set(closed.map((c) => c.accountNumber))
  const out: AccountLifecycle = { close: [], open: [], debt: [], conflated: [] }
  for (const c of closed) {
    const accountId = accountOf.get(`wealthsimple|${c.accountNumber}`)
    if (!accountId) continue
    const openKeys = mapping
      .filter(
        (m) =>
          m.accountId === accountId &&
          m.source !== 'monarch' &&
          !(m.source === 'wealthsimple' && closedKeys.has(m.key))
      )
      .map((m) => `${m.source}|${m.key}`)
    if (openKeys.length > 0) out.conflated.push({ accountId, closedKey: c.accountNumber, openKeys })
    else out.close.push({ accountId, key: c.accountNumber, closedAt: c.closedAt })
  }
  for (const n of openAccountNumbers) {
    const accountId = accountOf.get(`wealthsimple|${n}`)
    if (accountId && !out.open.includes(accountId)) out.open.push(accountId)
  }
  for (const k of keys) {
    if (k.kind !== 'debt') continue
    const accountId = accountOf.get(`${k.source}|${k.key}`)
    if (accountId && !out.debt.includes(accountId)) out.debt.push(accountId)
  }
  return out
}

/**
 * For each account a Monarch key maps to, every bank account whose file name
 * is the same name once normalised: Monarch keeps an account that was replaced
 * by a new one under the same name as one account, so its rows may belong to
 * either (pipeline donateCategories). Only accounts with such a sibling appear.
 */
export function monarchSiblings(mapping: readonly MappingEntry[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const bank = mapping.filter((m) => m.source === 'wealthsimple' && m.accountId)
  for (const m of mapping) {
    if (m.source !== 'monarch' || !m.accountId) continue
    const name = normaliseName(m.key)
    const ids = [
      ...new Set([
        m.accountId,
        ...bank.filter((b) => normaliseName(b.displayName) === name).map((b) => b.accountId!),
      ]),
    ]
    if (ids.length > 1) out.set(m.accountId, ids)
  }
  return out
}

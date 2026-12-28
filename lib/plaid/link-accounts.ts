import type { AccountRole, AccountType, Prisma, PrismaClient } from '@prisma/client'
import type { AccountBase } from 'plaid'

import { recordAudit } from '../finance/audit'
import { keepsPlaidTransactions } from './ledger'

/**
 * Linking a bank's accounts to the app's: at first connection (finishConnection)
 * and later through "Choose accounts" (linkMoreAccounts). Nothing here calls
 * Plaid. Pinned by tests/unit/plaid-link-accounts.spec.ts.
 */

/** The account a Plaid account becomes: only chequing and cards track cash flow. */
export function accountInfoFor(
  type: string,
  subtype: string | null
): { accountType: AccountType; accountSubtype: string | null; tracksCashflow: boolean } {
  switch (type) {
    case 'depository':
      if (subtype === 'checking') {
        return { accountType: 'CASH', accountSubtype: 'checking', tracksCashflow: true }
      }
      return { accountType: 'CASH', accountSubtype: subtype ?? 'savings', tracksCashflow: false }
    case 'credit':
      return { accountType: 'CREDIT_CARD', accountSubtype: 'credit-card', tracksCashflow: true }
    case 'investment':
      return { accountType: 'INVESTMENT', accountSubtype: subtype, tracksCashflow: false }
    case 'loan':
      return { accountType: 'DEBT', accountSubtype: subtype ?? 'loan', tracksCashflow: false }
    default:
      return { accountType: 'OTHER', accountSubtype: subtype, tracksCashflow: false }
  }
}

/** One of the user's accounts, as loaded for matching. */
export interface ExistingAccount {
  id: string
  name: string
  type: AccountType
  subtype: string | null
  institution: string | null
  tracksCashflow: boolean
  plaidAccounts: { id: string }[]
}

/** A bank account the user can add, as the selection and matching steps show it. */
export interface AccountChoice {
  plaidAccountId: string
  name: string
  type: string
  subtype: string | null
  mask: string | null
  balance: number | null
  currency: string | null
  tracksCashflow: boolean
  suggestedMatch: { id: string; name: string } | null
}

/** An existing account with no bank connection, which any bank account can be matched to. */
export interface EligibleAccount {
  id: string
  name: string
  type: string
  subtype: string | null
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

const plaidName = (a: AccountBase) => a.official_name || a.name

/**
 * What the selection and matching steps offer for a bank's accounts. Every
 * unlinked account can be matched, savings and investments included: a bank
 * connected again must be able to go back to the accounts it fed before.
 *
 * Suggestions come closest first, each account once: the same name, then the
 * same bank and kind. Chequing and cards then fall back to any unlinked
 * account of their type; other accounts do not, as a wrong suggestion there
 * would put one balance on another account.
 */
export function accountChoices(
  plaidAccounts: readonly AccountBase[],
  existing: readonly ExistingAccount[],
  institution: string | null
): { accounts: AccountChoice[]; eligibleAccounts: EligibleAccount[] } {
  const eligible = existing.filter((a) => a.plaidAccounts.length === 0)
  const suggested = new Map<string, ExistingAccount>()
  const used = new Set<string>()
  const suggest = (fits: (p: AccountBase, a: ExistingAccount) => boolean) => {
    for (const p of plaidAccounts) {
      if (suggested.has(p.account_id)) continue
      const info = accountInfoFor(p.type, p.subtype ?? null)
      const match = eligible.find(
        (a) => !used.has(a.id) && a.type === info.accountType && fits(p, a)
      )
      if (!match) continue
      suggested.set(p.account_id, match)
      used.add(match.id)
    }
  }
  const info = (p: AccountBase) => accountInfoFor(p.type, p.subtype ?? null)
  suggest((p, a) => same(a.name, plaidName(p)) || same(a.name, p.name))
  suggest((p, a) => same(a.institution, institution) && same(a.subtype, info(p).accountSubtype))
  suggest((p, a) => info(p).tracksCashflow && a.tracksCashflow && same(a.institution, institution))
  suggest((p, a) => info(p).tracksCashflow && a.tracksCashflow)

  return {
    accounts: plaidAccounts.map((p) => {
      const match = suggested.get(p.account_id)
      return {
        plaidAccountId: p.account_id,
        name: plaidName(p),
        type: p.type,
        subtype: p.subtype ?? null,
        mask: p.mask ?? null,
        balance: p.balances.current ?? null,
        currency: p.balances.iso_currency_code ?? null,
        tracksCashflow: info(p).tracksCashflow,
        suggestedMatch: match ? { id: match.id, name: match.name } : null,
      }
    }),
    eligibleAccounts: eligible.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      subtype: a.subtype,
    })),
  }
}

type Tx = Pick<
  Prisma.TransactionClient,
  'account' | 'plaidAccount' | 'plaidItem' | 'transaction' | 'auditLog'
>
type Db = Pick<PrismaClient, '$transaction'>

/** Linking a bank is a handful of writes per account; the default 5 s is tight for a big one. */
const LINK_TIMEOUT = { timeout: 30_000 }

export interface LinkRequest {
  itemId: string
  userId: string
  institution: string | null
  /** The bank accounts to link. */
  accounts: readonly AccountBase[]
  /** Plaid account id to the existing account it feeds; anything else gets a new account. */
  mappings: Readonly<Record<string, string>>
}

export interface LinkedAccount {
  id: string
  name: string
  type: string
  subtype: string | null
  mask: string | null
  accountId: string
  mapped: boolean
}

/**
 * Finishes a new connection: links the chosen accounts and turns the Item
 * ACTIVE, all or nothing. A failure leaves it PENDING_MAPPING, so the user can
 * try again and no sync runs over a bank that is half set up. Returns null
 * when there is no pending Item to finish.
 */
export async function finishConnection(
  db: Db,
  request: LinkRequest
): Promise<LinkedAccount[] | null> {
  return db.$transaction(async (tx) => {
    const claimed = await tx.plaidItem.updateMany({
      where: { id: request.itemId, userId: request.userId, status: 'PENDING_MAPPING' },
      // From the start: a sync before the accounts were linked skipped their rows.
      data: { status: 'ACTIVE', syncCursor: null },
    })
    if (claimed.count === 0) return null
    const { linked } = await linkAccounts(tx, request)
    await auditLinks(tx, request, 'connect_bank', linked)
    return linked
  }, LINK_TIMEOUT)
}

/**
 * Links more accounts to a connected bank. Past syncs skipped their
 * transactions and moved on, so the Item's cursor is reset when any of them
 * keeps transactions: the next sync fetches the history again (rows already
 * stored are kept, lib/plaid/persist.ts).
 */
export async function linkMoreAccounts(db: Db, request: LinkRequest): Promise<LinkedAccount[]> {
  return db.$transaction(async (tx) => {
    const { linked, keepsTransactions } = await linkAccounts(tx, request)
    if (keepsTransactions) await resetSyncCursor(tx, request.itemId)
    if (linked.length > 0) await auditLinks(tx, request, 'link_bank_accounts', linked)
    return linked
  }, LINK_TIMEOUT)
}

/** Which account each bank account now feeds, and whether it was there before. */
async function auditLinks(tx: Tx, request: LinkRequest, tool: string, linked: LinkedAccount[]) {
  await recordAudit(tx, {
    userId: request.userId,
    actor: 'web',
    tool,
    entityType: 'plaid_item',
    entityId: request.itemId,
    after: {
      institution: request.institution,
      accounts: linked.map(({ accountId, name, mask, mapped }) => ({
        accountId,
        name,
        mask,
        mapped,
      })),
    },
  })
}

/** updatedAt is set explicitly: a sync already running checks it (saveSyncCursor). */
export async function resetSyncCursor(tx: Pick<Tx, 'plaidItem'>, itemId: string): Promise<void> {
  await tx.plaidItem.updateMany({
    where: { id: itemId },
    data: { syncCursor: null, updatedAt: new Date() },
  })
}

async function linkAccounts(
  tx: Tx,
  { itemId, userId, institution, accounts, mappings }: LinkRequest
): Promise<{ linked: LinkedAccount[]; keepsTransactions: boolean }> {
  const linked: LinkedAccount[] = []
  const usedMappedIds = new Set<string>()
  let keepsTransactions = false

  for (const account of accounts) {
    const info = accountInfoFor(account.type, account.subtype ?? null)
    const mappedId = mappings[account.account_id]
    const owned =
      mappedId && !usedMappedIds.has(mappedId)
        ? await tx.account.findFirst({
            where: { id: mappedId, userId },
            select: { id: true, tracksCashflow: true, role: true },
          })
        : null

    let ledger: { id: string; tracksCashflow: boolean; role: AccountRole }
    if (owned) {
      usedMappedIds.add(owned.id)
      await clearOldPlaidIds(tx, userId, owned.id)
      // Matching a savings or investment account must not start counting it as cash flow.
      if (info.tracksCashflow && !owned.tracksCashflow) {
        await tx.account.updateMany({
          where: { id: owned.id, userId },
          data: { tracksCashflow: true },
        })
      }
      ledger = { ...owned, tracksCashflow: owned.tracksCashflow || info.tracksCashflow }
    } else {
      const created = await tx.account.create({
        data: {
          userId,
          name: plaidName(account),
          type: info.accountType,
          subtype: info.accountSubtype,
          institution: institution ?? 'Unknown',
          tracksCashflow: info.tracksCashflow,
          currency: account.balances.iso_currency_code ?? 'CAD',
        },
      })
      ledger = { id: created.id, tracksCashflow: info.tracksCashflow, role: 'SPENDING' }
    }
    keepsTransactions ||= keepsPlaidTransactions(ledger)

    const plaidAccount = await tx.plaidAccount.create({
      data: {
        plaidItemId: itemId,
        plaidAccountId: account.account_id,
        name: account.name,
        officialName: account.official_name ?? null,
        type: account.type,
        subtype: account.subtype ?? null,
        mask: account.mask ?? null,
        accountId: ledger.id,
        balanceCurrent: account.balances.current,
        balanceAvailable: account.balances.available,
        balanceLimit: account.balances.limit,
        balanceLastUpdated: new Date(),
        isoCurrencyCode: account.balances.iso_currency_code ?? null,
      },
    })

    linked.push({
      id: plaidAccount.id,
      name: account.name,
      type: account.type,
      subtype: account.subtype ?? null,
      mask: account.mask ?? null,
      accountId: ledger.id,
      mapped: owned !== null,
    })
  }
  return { linked, keepsTransactions }
}

/**
 * An account with no bank connection left can still hold rows with the ids of
 * the one it had. A new connection sends the same transactions under new ids,
 * so the old ones are cleared: a row without an id is what the sync matches by
 * day, amount and text (lib/plaid/match-added.ts).
 */
async function clearOldPlaidIds(tx: Tx, userId: string, accountId: string): Promise<void> {
  if ((await tx.plaidAccount.count({ where: { accountId } })) > 0) return
  await tx.transaction.updateMany({
    where: { userId, accountId, plaidTransactionId: { not: null } },
    data: { plaidTransactionId: null },
  })
}

'use server'

import { prisma, serialize } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { getCurrentUserId } from './auth'
import { loadAccounts } from '@/lib/finance/accounts'
import {
  accountRemoval,
  createAccount as createAccountFor,
  removeAccount,
  updateAccount as updateAccountFor,
  type AccountInput,
  type AccountPatch,
} from '@/lib/finance/account-mutations'

// ============================================================================
// ACCOUNTS (unified)
// ============================================================================

/**
 * Get all active accounts, optionally filtered by tracksCashflow. Delegates to
 * lib/finance/accounts.ts loadAccounts — shared with the finance API.
 */
export async function getAccounts(filter?: { tracksCashflow?: boolean }) {
  const userId = await getCurrentUserId()
  return loadAccounts(userId, filter)
}

/**
 * Get all accounts with transaction and snapshot counts
 */
export async function getAccountsWithCounts() {
  const userId = await getCurrentUserId()

  const accounts = await prisma.account.findMany({
    where: { userId },
    include: {
      _count: {
        select: { transactions: true, snapshots: true },
      },
      plaidAccounts: {
        where: { isActive: true },
        select: {
          id: true,
          mask: true,
          type: true,
          balanceCurrent: true,
          balanceLastUpdated: true,
        },
        take: 1,
      },
    },
    orderBy: { sortOrder: 'asc' },
  })
  return serialize(accounts)
}

function revalidateAccounts() {
  revalidatePath('/settings/accounts')
  revalidatePath('/finance')
  revalidatePath('/finance/net-worth')
}

/**
 * Create a new account. The writes below live in
 * lib/finance/account-mutations.ts, which checks the input and audits them.
 */
export async function createAccount(data: AccountInput) {
  const userId = await getCurrentUserId()
  const result = await createAccountFor(userId, data, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidateAccounts()
  return serialize(result.result)
}

/** Update an account: only the fields AccountPatch names. */
export async function updateAccount(id: string, data: AccountPatch) {
  const userId = await getCurrentUserId()
  const result = await updateAccountFor(userId, id, data, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidateAccounts()
  return { success: true }
}

/** What deleting an account would do, for the confirmation. */
export async function getAccountRemoval(id: string) {
  const userId = await getCurrentUserId()
  const removal = await accountRemoval(userId, id)
  if (!removal) throw new Error('Account not found')
  return removal
}

/**
 * Delete an account. One with history is closed instead: reviewed months keep
 * it, later months stop counting it, and nothing is erased.
 */
export async function deleteAccount(id: string) {
  const userId = await getCurrentUserId()
  const result = await removeAccount(userId, id, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidateAccounts()
  return result.result
}

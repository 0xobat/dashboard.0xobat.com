import { decrypt } from '@/lib/crypto'
import { getPlaidClient } from '@/lib/plaid/client'
import { extractPlaidErrorCode, isConnectionGone } from '@/lib/plaid/error-messages'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

const plaid = {
  decrypt,
  remove: (accessToken: string): Promise<unknown> =>
    getPlaidClient().itemRemove({ access_token: accessToken }),
}

/**
 * Removes an Item at Plaid. Returns whether its row may be deleted: the row
 * holds the only copy of the access token, so while Plaid may still have the
 * Item (a timeout, an outage) it must stay, or the access can never be
 * revoked. Never throws. Pinned by tests/unit/plaid-revoke.spec.ts.
 */
export async function revokeItem(encryptedToken: string, deps = plaid): Promise<boolean> {
  try {
    await deps.remove(deps.decrypt(encryptedToken))
    return true
  } catch (error) {
    if (isConnectionGone(extractPlaidErrorCode(error))) return true
    console.error('Failed to remove item from Plaid:', plaidErrorForLog(error))
    return false
  }
}

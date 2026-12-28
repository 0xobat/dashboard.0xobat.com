import { NextRequest, NextResponse, after } from 'next/server'
import { CountryCode } from 'plaid'

import { getCurrentUserId } from '@/actions/finance/auth'
import { decrypt, encrypt } from '@/lib/crypto'
import { recordAudit } from '@/lib/finance/audit'
import { getPlaidClient } from '@/lib/plaid/client'
import { extractPlaidErrorCode } from '@/lib/plaid/error-messages'
import { accountChoices, finishConnection } from '@/lib/plaid/link-accounts'
import { revokeItem } from '@/lib/plaid/revoke'
import { syncItem } from '@/lib/plaid/sync'
import { prisma } from '@/lib/prisma'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

interface ExchangeRequestBody {
  public_token?: string
  // Used on the finalize call to look up the existing PlaidItem (avoids re-exchanging the single-use public_token)
  plaidItemId?: string
  // Optional: map plaidAccountId → existing accountId
  // When absent, the route returns suggested mappings for the frontend to confirm
  accountMappings?: Record<string, string>
  // Optional: plaidAccountIds to include — if absent on the finalizing call, include all
  selectedAccountIds?: string[]
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getCurrentUserId()

    const body = (await request.json()) as ExchangeRequestBody

    // ── Path B: Finalize call (has selectedAccountIds) ──────────────────
    // Look up existing PENDING_MAPPING PlaidItem by plaidItemId — do NOT re-exchange the token.
    if (body.selectedAccountIds) {
      if (!body.plaidItemId) {
        return NextResponse.json(
          { error: 'plaidItemId is required for finalization' },
          { status: 400 }
        )
      }

      const plaidItem = await prisma.plaidItem.findFirst({
        where: { id: body.plaidItemId, userId, status: 'PENDING_MAPPING' },
      })
      if (!plaidItem) {
        return NextResponse.json({ error: 'Plaid item not found' }, { status: 404 })
      }

      // Get the access token from the stored item
      const accessToken = decrypt(plaidItem.accessToken)

      // Fetch accounts from Plaid using stored access token
      const accountsResponse = await getPlaidClient().accountsGet({ access_token: accessToken })
      const selected = new Set(body.selectedAccountIds)

      // Link the chosen accounts and turn the Item ACTIVE, all or nothing: a
      // failure leaves it PENDING_MAPPING, so this call can be repeated.
      const linked = await finishConnection(prisma, {
        itemId: plaidItem.id,
        userId,
        institution: plaidItem.institutionName,
        accounts: accountsResponse.data.accounts.filter((a) => selected.has(a.account_id)),
        mappings: body.accountMappings ?? {},
      })
      if (!linked) {
        return NextResponse.json({ error: 'Plaid item not found' }, { status: 404 })
      }

      // Trigger initial transaction sync
      try {
        await syncItem(plaidItem.id)
      } catch (syncError) {
        console.error(
          '[Plaid] Initial sync failed (will retry via webhook):',
          plaidErrorForLog(syncError)
        )
      }

      return NextResponse.json({
        plaidItemId: plaidItem.id,
        institution: plaidItem.institutionName,
        accounts: linked,
      })
    }

    // ── Path A: Initial call (no selectedAccountIds) ────────────────────
    // Exchange token, store PENDING_MAPPING item, return suggestions.
    if (!body.public_token) {
      return NextResponse.json({ error: 'public_token is required' }, { status: 400 })
    }

    // Cleanup: drop stale PENDING_MAPPING items for this user older than 24h.
    // These accumulate when the user abandons the link flow mid-way, leaving
    // live encrypted access tokens in the database with no consumer path.
    const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
    const stalePendingCutoff = new Date(Date.now() - TWENTY_FOUR_HOURS_MS)
    const stalePending = await prisma.plaidItem.findMany({
      where: {
        userId,
        status: 'PENDING_MAPPING',
        createdAt: { lt: stalePendingCutoff },
      },
    })
    if (stalePending.length > 0) {
      // Run revocation + DB cleanup AFTER the response is sent so the
      // link-start request stays fast even when many stale items pile up.
      // Errors inside after() are logged but never reach the client.
      after(async () => {
        for (const staleItem of stalePending) {
          // Not revoked: keep the token, the next connection tries again.
          if (!(await revokeItem(staleItem.accessToken))) continue
          try {
            await prisma.$transaction(async (tx) => {
              await tx.plaidItem.delete({ where: { id: staleItem.id } })
              await recordAudit(tx, {
                userId,
                actor: 'system',
                tool: 'drop_unfinished_connection',
                entityType: 'plaid_item',
                entityId: staleItem.id,
                before: { institution: staleItem.institutionName, status: staleItem.status },
              })
            })
          } catch (deleteError) {
            console.warn(
              `[Plaid] Failed to delete stale PENDING_MAPPING item ${staleItem.id}:`,
              deleteError
            )
          }
        }
      })
    }

    // 1. Exchange public token for access token
    const exchangeResponse = await getPlaidClient().itemPublicTokenExchange({
      public_token: body.public_token,
    })

    const accessToken = exchangeResponse.data.access_token
    const plaidItemId = exchangeResponse.data.item_id
    const encryptedAccessToken = encrypt(accessToken)

    // 2. Try to get institution info (non-critical)
    let institutionId: string | null = null
    let institutionName: string | null = null

    try {
      const itemResponse = await getPlaidClient().itemGet({ access_token: accessToken })
      const itemInstitutionId = itemResponse.data.item.institution_id

      if (itemInstitutionId) {
        institutionId = itemInstitutionId
        const instResponse = await getPlaidClient().institutionsGetById({
          institution_id: itemInstitutionId,
          country_codes: [CountryCode.Ca],
        })
        institutionName = instResponse.data.institution.name
      }
    } catch (instError) {
      console.warn(
        '[Plaid] Failed to fetch institution info (non-critical):',
        plaidErrorForLog(instError)
      )
    }

    // 3. Fetch accounts from Plaid
    const accountsResponse = await getPlaidClient().accountsGet({ access_token: accessToken })
    const plaidAccounts = accountsResponse.data.accounts

    // 4. Check if existing accounts can be mapped
    const existingAccounts = await prisma.account.findMany({
      where: { userId, isActive: true },
      include: { plaidAccounts: { select: { id: true } } },
    })

    const { accounts, eligibleAccounts } = accountChoices(
      plaidAccounts,
      existingAccounts,
      institutionName
    )

    // Store PlaidItem as PENDING_MAPPING so the finalize call can reuse it.
    let tempItem = await prisma.plaidItem.findUnique({ where: { plaidItemId } })
    if (tempItem && tempItem.userId !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (!tempItem) {
      tempItem = await prisma.$transaction(async (tx) => {
        const created = await tx.plaidItem.create({
          data: {
            userId,
            plaidItemId,
            accessToken: encryptedAccessToken,
            institutionId,
            institutionName,
            status: 'PENDING_MAPPING',
          },
        })
        await recordAudit(tx, {
          userId,
          actor: 'web',
          tool: 'start_bank_connection',
          entityType: 'plaid_item',
          entityId: created.id,
          after: { institution: institutionName, status: created.status },
        })
        return created
      })
    }

    return NextResponse.json({
      requiresSelection: true,
      requiresMapping: eligibleAccounts.length > 0,
      plaidItemId: tempItem.id,
      institution: institutionName,
      eligibleAccounts,
      accounts,
    })
  } catch (error) {
    console.error('[Plaid] Token exchange failed:', plaidErrorForLog(error))

    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Surface the Plaid error code (when present) so the client can render
    // a specific message via lib/plaid/error-messages.ts. Falls back to
    // null for non-Plaid errors.
    const plaidErrorCode = extractPlaidErrorCode(error)
    return NextResponse.json({ error: 'Failed to exchange token', plaidErrorCode }, { status: 500 })
  }
}

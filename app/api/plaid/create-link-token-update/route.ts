import { NextRequest, NextResponse } from 'next/server'
import { CountryCode } from 'plaid'

import { getCurrentUserId } from '@/actions/finance/auth'
import { getPlaidClient, plaidClientName, plaidConfigured } from '@/lib/plaid/client'
import { decrypt } from '@/lib/crypto'
import { prisma } from '@/lib/prisma'
import { extractPlaidErrorCode } from '@/lib/plaid/error-messages'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

interface UpdateRequestBody {
  plaidItemId: string
  accountSelection?: boolean // true to enable add/remove accounts
}

/**
 * Create a Link token in UPDATE MODE for an existing Plaid Item.
 * Two use cases:
 *   1. Re-authentication (ERROR/REAUTH_REQUIRED) — default
 *   2. Manage accounts (add/remove) — when accountSelection=true
 */
export async function POST(request: NextRequest) {
  try {
    const userId = await getCurrentUserId()

    // A hub with no Plaid keys is a supported setup (file imports only), not a failure.
    if (!plaidConfigured()) {
      return NextResponse.json(
        { error: 'Plaid is not set up on this server', code: 'PLAID_NOT_CONFIGURED' },
        { status: 503 }
      )
    }

    const body = (await request.json()) as UpdateRequestBody
    if (!body.plaidItemId) {
      return NextResponse.json({ error: 'plaidItemId is required' }, { status: 400 })
    }

    // Verify ownership
    const item = await prisma.plaidItem.findFirst({
      where: { id: body.plaidItemId, userId },
    })

    if (!item) {
      return NextResponse.json({ error: 'Plaid item not found' }, { status: 404 })
    }

    const accessToken = decrypt(item.accessToken)

    const response = await getPlaidClient().linkTokenCreate({
      user: { client_user_id: userId },
      client_name: plaidClientName(),
      country_codes: [CountryCode.Ca],
      language: 'en' as const,
      access_token: accessToken,
      ...(body.accountSelection && {
        update: { account_selection_enabled: true },
      }),
      // In update mode, passing `webhook` re-points the existing Item at it. Items
      // linked before PLAID_WEBHOOK_URL existed have no webhook at all, so every
      // reconnect doubles as a repair. See scripts/register-plaid-webhooks.ts.
      ...(process.env.PLAID_WEBHOOK_URL && { webhook: process.env.PLAID_WEBHOOK_URL }),
      ...(process.env.PLAID_REDIRECT_URI && { redirect_uri: process.env.PLAID_REDIRECT_URI }),
    })

    return NextResponse.json({ link_token: response.data.link_token })
  } catch (error) {
    console.error('[Plaid] Failed to create update link token:', plaidErrorForLog(error))

    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const plaidErrorCode = extractPlaidErrorCode(error)
    return NextResponse.json(
      { error: 'Failed to create link token', plaidErrorCode },
      { status: 500 }
    )
  }
}

import { NextResponse } from 'next/server'
import { Products, CountryCode } from 'plaid'

import { getCurrentUserId } from '@/actions/finance/auth'
import { getPlaidClient, plaidClientName, plaidConfigured } from '@/lib/plaid/client'
import { extractPlaidErrorCode } from '@/lib/plaid/error-messages'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

export async function POST() {
  try {
    const userId = await getCurrentUserId()

    // A hub with no Plaid keys is a supported setup (file imports only), not a failure.
    if (!plaidConfigured()) {
      return NextResponse.json(
        { error: 'Plaid is not set up on this server', code: 'PLAID_NOT_CONFIGURED' },
        { status: 503 }
      )
    }

    const request = {
      user: { client_user_id: userId },
      client_name: plaidClientName(),
      products: [Products.Transactions],
      country_codes: [CountryCode.Ca],
      language: 'en' as const,
      transactions: { days_requested: 730 },
      ...(process.env.PLAID_WEBHOOK_URL && { webhook: process.env.PLAID_WEBHOOK_URL }),
      ...(process.env.PLAID_REDIRECT_URI && { redirect_uri: process.env.PLAID_REDIRECT_URI }),
    }

    const response = await getPlaidClient().linkTokenCreate(request)

    return NextResponse.json({ link_token: response.data.link_token })
  } catch (error) {
    console.error('[Plaid] Failed to create link token:', plaidErrorForLog(error))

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

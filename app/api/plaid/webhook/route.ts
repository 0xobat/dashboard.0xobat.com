import { NextResponse, after } from 'next/server'

import { prisma } from '@/lib/prisma'
import { verifyWebhook } from '@/lib/plaid/webhook-verify'
import { syncItem } from '@/lib/plaid/sync'
import { itemStatusForWebhookError } from '@/lib/plaid/item-status'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

interface WebhookBody {
  webhook_type: string
  webhook_code: string
  item_id: string
  error?: {
    error_code: string
    error_message: string
  }
}

export async function POST(request: Request) {
  // 1. Extract verification token
  const token = request.headers.get('Plaid-Verification')
  if (!token) {
    return NextResponse.json({ error: 'Missing Plaid-Verification header' }, { status: 401 })
  }

  // 2. Read raw body for verification
  const rawBody = await request.text()

  // 3. Verify webhook signature and body hash
  try {
    await verifyWebhook(token, rawBody)
  } catch (error) {
    console.error('Webhook verification failed:', plaidErrorForLog(error))
    return NextResponse.json({ error: 'Webhook verification failed' }, { status: 401 })
  }

  // 4. Parse body after verification
  let body: WebhookBody
  try {
    body = JSON.parse(rawBody) as WebhookBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  // 5. Return 200 immediately, process in background
  after(async () => {
    try {
      await handleWebhook(body)
    } catch (error) {
      console.error('Webhook processing error:', plaidErrorForLog(error))
    }
  })

  return NextResponse.json({ received: true })
}

async function handleWebhook(body: WebhookBody) {
  const { webhook_type, webhook_code, item_id } = body

  if (webhook_type === 'TRANSACTIONS' && webhook_code === 'SYNC_UPDATES_AVAILABLE') {
    const plaidItem = await prisma.plaidItem.findUnique({
      where: { plaidItemId: item_id },
    })

    if (!plaidItem) {
      console.error(`Webhook: PlaidItem not found for item_id=${item_id}`)
      return
    }

    await syncItem(plaidItem.id)
    return
  }

  if (webhook_type === 'ITEM') {
    switch (webhook_code) {
      // ITEM_LOGIN_REQUIRED (and the other login codes) arrive here: they need
      // reconnecting, the same rule the sync paths apply (lib/plaid/item-status.ts).
      // Any other code is transient and leaves the Item syncing.
      case 'ERROR': {
        const next = itemStatusForWebhookError(body.error?.error_code)
        if (!next) {
          console.log(
            `Webhook: ITEM ERROR ${body.error?.error_code} for item_id=${item_id}, status kept`
          )
          return
        }
        await prisma.plaidItem.update({ where: { plaidItemId: item_id }, data: next })
        return
      }

      case 'LOGIN_REPAIRED': {
        await prisma.plaidItem.update({
          where: { plaidItemId: item_id },
          data: {
            status: 'ACTIVE',
            errorCode: null,
          },
        })
        return
      }

      // Plaid fires this ~1 week before OAuth consent expires, for US/CA Items
      // (UK/EU get PENDING_EXPIRATION). Consent is time-based, not usage-based —
      // Amex refreshes on a 12-month cycle regardless of activity. Saving
      // the code surfaces the reconnect prompt while the Item still works
      // (reconnectSoon), and leaving it ACTIVE keeps it syncing until then.
      case 'PENDING_DISCONNECT':
      case 'PENDING_EXPIRATION': {
        await prisma.plaidItem.updateMany({
          where: { plaidItemId: item_id, status: 'ACTIVE' },
          data: { errorCode: webhook_code },
        })
        return
      }

      // The user revoked access at the bank. Only update mode can restore it.
      case 'USER_PERMISSION_REVOKED': {
        await prisma.plaidItem.update({
          where: { plaidItemId: item_id },
          data: { status: 'REAUTH_REQUIRED', errorCode: 'USER_PERMISSION_REVOKED' },
        })
        return
      }

      case 'NEW_ACCOUNTS_AVAILABLE': {
        console.log(
          `Webhook: NEW_ACCOUNTS_AVAILABLE for item_id=${item_id}. ` +
            'New accounts should be added via Plaid Link update mode.'
        )
        return
      }

      default:
        console.log(`Webhook: Unhandled ITEM code=${webhook_code} for item_id=${item_id}`)
    }
    return
  }

  // Unknown webhook type -- acknowledge but ignore
  console.log(`Webhook: Unhandled type=${webhook_type} code=${webhook_code}`)
}

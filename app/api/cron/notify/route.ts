import { NextResponse } from 'next/server'

import { guardCronRequest } from '@/lib/finance/api-auth'
import { runDigestForAll } from '@/lib/notifications/run'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Daily notification digest. Guarded exactly like /api/cron/sync:
 * no user session (the proxy matcher excludes /api/*), a CRON_SECRET bearer
 * instead. Vercel Cron calls it with GET at 14:00 UTC, an hour after the sync,
 * so bills and review counts reflect the morning's transactions.
 *
 * Sends only what is due: lib/notifications/digest.ts decides, and
 * NotificationLog keys stop a second run on the same day from repeating it.
 */
async function handle(request: Request) {
  const unauthorized = guardCronRequest(request)
  if (unauthorized) return unauthorized

  try {
    const summary = await runDigestForAll()
    return NextResponse.json(summary)
  } catch (error) {
    // The cause stays in the server log; this answer leaves the server.
    console.error('Cron notify failed:', error)
    return NextResponse.json({ error: 'Notify failed' }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle

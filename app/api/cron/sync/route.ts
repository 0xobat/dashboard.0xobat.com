import { NextResponse } from 'next/server'

import { guardCronRequest } from '@/lib/finance/api-auth'
import { topUpFxRates } from '@/lib/finance/fx-rates'
import { runAutonomousSync } from '@/lib/plaid/sync-all'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Autonomous sync endpoint. No user session: the proxy matcher excludes /api/*,
 * so this route is guarded by a CRON_SECRET bearer token instead of Supabase auth.
 *
 * Callers:
 *   - Vercel Cron (`vercel.json`), daily — Vercel invokes crons with **GET** and
 *     sends `Authorization: Bearer $CRON_SECRET` automatically when that env var
 *     is set. Hobby plan caps crons at once per day.
 *   - Manual / external triggers via POST with the same bearer.
 *
 * Plaid webhooks (SYNC_UPDATES_AVAILABLE) are the fast path; this is the
 * safety net that catches anything a missed or unregistered webhook drops.
 * It also tops up the month's exchange rates (lib/finance/fx-rates.ts).
 */
async function handle(request: Request) {
  const unauthorized = guardCronRequest(request)
  if (unauthorized) return unauthorized

  try {
    // First, so a long bank sync cannot starve it. Never throws.
    const exchangeRates = await topUpFxRates()
    const summary = await runAutonomousSync('cron')
    return NextResponse.json({ ...summary, exchangeRates })
  } catch (error) {
    // The cause stays in the server log: a driver or Prisma message names
    // tables and columns, and this answer leaves the server.
    console.error('Cron sync failed:', plaidErrorForLog(error))
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle

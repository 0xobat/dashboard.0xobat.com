import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Liveness probe.
 *
 * Deliberately does NOT touch Postgres. A healthcheck that queries the database
 * conflates "the app is up" with "the database is reachable", so a transient
 * Supabase blip would fail the deploy and roll back a perfectly good release.
 * Database problems surface through the app's own error paths instead.
 *
 * Lives under /api/* so the Supabase auth proxy leaves it unauthenticated —
 * the matcher in lib/supabase/middleware.ts excludes /api/*.
 */
export function GET() {
  return NextResponse.json({ ok: true, service: 'finance-hub' })
}

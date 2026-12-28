import { LEDGER_KEYS } from '@/hooks/report-queries'

/**
 * React Query roots to refresh after a bank connects. A new connection creates
 * account rows, imports transactions and records balances, so every saved
 * query over those reads goes stale: the same list a sync or a Settings change
 * uses. Pinned by tests/unit/plaid-connect.spec.ts.
 */
export const PLAID_CONNECT_QUERY_KEYS = LEDGER_KEYS.map((key) => [key] as const)

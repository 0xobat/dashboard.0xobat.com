import { readTimeZone } from '@/lib/finance/user-settings'
import { loadLiveNetWorth } from '@/lib/finance/accounts'
import { getNetWorthHistory, type NetWorth } from '@/lib/finance/queries'
import { monthInZone } from '@/lib/finance/snapshot-months'
import {
  comparableMonthEnds,
  lastMonthEndBefore,
  netWorthChange,
} from '@/lib/finance/net-worth-live'

/**
 * The net worth headline (the dashboard card, get_overview and
 * get_net_worth_history): today's total and its change since the last
 * finished month-end.
 */
export async function loadNetWorth(userId: string, now = new Date()): Promise<NetWorth> {
  const month = monthInZone(now, await readTimeZone(userId))
  const [live, history] = await Promise.all([
    loadLiveNetWorth(userId, now),
    getNetWorthHistory(userId, 13),
  ])
  const monthEnds = comparableMonthEnds(history, month)
  const change = netWorthChange(live.total, lastMonthEndBefore(monthEnds, month))
  return {
    month: live.total === null ? null : month,
    total: live.total,
    previousMonth: change?.month ?? null,
    previousTotal: change?.previousTotal ?? null,
    changeAmount: change?.amount ?? null,
    changePercent: change?.pct ?? null,
  }
}

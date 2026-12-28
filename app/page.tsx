'use client'

import { AppShell } from '@/components/shell/app-shell'
import { DashboardNotices } from '@/components/dashboard/dashboard-notices'
import { WeeklyAllowanceWidget } from '@/components/dashboard/weekly-allowance-widget'
import { SpendingWidget } from '@/components/dashboard/spending-widget'
import { BudgetWidget } from '@/components/dashboard/budget-widget'
import { RecurringWidget } from '@/components/dashboard/recurring-widget'
import { NetWorthWidget } from '@/components/dashboard/net-worth-widget'
import { GoalsWidget } from '@/components/dashboard/goals-widget'
import { RunwayWidget } from '@/components/dashboard/runway-widget'
import { BusinessWidget } from '@/components/dashboard/business-widget'
import { SavingWidget } from '@/components/dashboard/saving-widget'
import { RecentTransactionsWidget } from '@/components/dashboard/recent-transactions-widget'
import { useCurrentMonth } from '@/hooks/use-finance-reports'
import { useBusinessEnabled } from '@/hooks/use-profile'

/**
 * Dashboard: one column on phone, a two-column widget grid on desktop.
 * Left to spend this week leads the page. Business spending and runway come
 * from the latest Venn snapshot, shown only while the Business module is on.
 */
export default function Dashboard() {
  const month = useCurrentMonth()
  const businessEnabled = useBusinessEnabled()

  return (
    <AppShell title="Dashboard">
      <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-5">
        <div className="min-w-0 lg:col-span-2">
          <WeeklyAllowanceWidget />
        </div>
        <DashboardNotices />
        <SpendingWidget month={month} />
        <BudgetWidget month={month} />
        {businessEnabled ? <BusinessWidget /> : null}
        <NetWorthWidget />
        <RecurringWidget month={month} />
        <RunwayWidget />
        <SavingWidget />
        <div className="min-w-0 lg:col-span-2">
          <GoalsWidget />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <RecentTransactionsWidget />
        </div>
      </div>
    </AppShell>
  )
}

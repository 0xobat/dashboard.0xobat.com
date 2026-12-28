'use client'

import { AppShell } from '@/components/shell/app-shell'
import { BackLink } from '@/components/settings/settings-ui'
import { NotificationSettings } from '@/components/settings/notification-settings'

export default function NotificationsPage() {
  return (
    <AppShell title="Notifications">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div>
          <BackLink />
          <p className="text-sm text-muted">
            Get a note on your phone when a bill is due tomorrow, a bank needs you to log in again,
            transactions need a category, or last month is ready to review.
          </p>
        </div>
        <NotificationSettings />
      </div>
    </AppShell>
  )
}

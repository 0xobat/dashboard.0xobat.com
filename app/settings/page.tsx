'use client'

import { Bell, LayoutGrid, Upload, Wallet, Workflow } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { PlaidSettings } from '@/components/settings/plaid-settings'
import { ProfileSettings } from '@/components/settings/profile-settings'
import { LinkRow, ListGroup } from '@/components/settings/settings-ui'

export default function SettingsPage() {
  return (
    <AppShell title="Settings">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <ProfileSettings />

        <ListGroup title="Connections" id="connections">
          <PlaidSettings />
        </ListGroup>

        <ListGroup title="Setup">
          <LinkRow
            href="/settings/categories"
            icon={LayoutGrid}
            tone="blue"
            title="Categories"
            description="Name, add and hide transaction categories"
          />
          <LinkRow
            href="/settings/rules"
            icon={Workflow}
            tone="violet"
            title="Rules"
            description="Categorise matching transactions automatically"
          />
          <LinkRow
            href="/settings/accounts"
            icon={Wallet}
            tone="positive"
            title="Accounts"
            description="Choose which accounts count toward cash flow and net worth"
          />
          <LinkRow
            href="/settings/import"
            icon={Upload}
            tone="accent"
            title="Import"
            description="Upload exports, then publish or discard staged batches"
          />
        </ListGroup>

        <ListGroup title="Alerts">
          <LinkRow
            href="/settings/notifications"
            icon={Bell}
            tone="accent"
            title="Notifications"
            description="Bills, bank logins and reviews, sent to your phone"
          />
        </ListGroup>
      </div>
    </AppShell>
  )
}

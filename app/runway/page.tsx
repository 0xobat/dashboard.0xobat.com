'use client'

import { useState } from 'react'
import { AppShell } from '@/components/shell/app-shell'
import { Segmented } from '@/components/ui/segmented'
import { PersonalRunway } from '@/components/runway/personal-runway'
import { BusinessRunway } from '@/components/runway/business-runway'
import { useBusinessEnabled } from '@/hooks/use-profile'

type Tab = 'personal' | 'business'

export default function RunwayPage() {
  const [tab, setTab] = useState<Tab>('personal')
  // With the Business module off there is one runway, so no tabs.
  const businessEnabled = useBusinessEnabled()

  return (
    <AppShell title="Runway">
      <div className="flex flex-col gap-6">
        {businessEnabled ? (
          <Segmented<Tab>
            options={[
              { value: 'personal', label: 'Personal' },
              { value: 'business', label: 'Business' },
            ]}
            value={tab}
            onChange={setTab}
          />
        ) : null}
        {businessEnabled && tab === 'business' ? <BusinessRunway /> : <PersonalRunway />}
      </div>
    </AppShell>
  )
}

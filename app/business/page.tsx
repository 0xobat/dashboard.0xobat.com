'use client'

import { AppShell } from '@/components/shell/app-shell'
import { BusinessGate } from '@/components/business/business-gate'

export default function BusinessPage() {
  return (
    <AppShell title="Business">
      <BusinessGate />
    </AppShell>
  )
}

'use client'

import { Suspense } from 'react'
import { TransactionList } from '@/components/finance/transaction-list'
import { Loader2 } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'

function TransactionsLoading() {
  return (
    <div className="flex items-center justify-center py-24">
      <Loader2 className="h-8 w-8 animate-spin text-muted" />
    </div>
  )
}

export default function TransactionsPage() {
  return (
    <AppShell title="Transactions">
      <div className="mx-auto max-w-6xl">
        <Suspense fallback={<TransactionsLoading />}>
          <TransactionList />
        </Suspense>
      </div>
    </AppShell>
  )
}

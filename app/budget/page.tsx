import type { Metadata } from 'next'
import { BudgetScreen } from '@/components/budget/budget-screen'

export const metadata: Metadata = {
  title: 'Budget',
}

export default function BudgetPage() {
  return <BudgetScreen />
}

import { AppShell } from '@/components/shell/app-shell'
import { ReviewMonthList } from '@/components/review/review-month-list'

export default function ReviewPage() {
  return (
    <AppShell title="Monthly review">
      <ReviewMonthList />
    </AppShell>
  )
}

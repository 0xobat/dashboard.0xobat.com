import { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Monthly review',
}

export default function ReviewLayout({ children }: { children: React.ReactNode }) {
  return children
}

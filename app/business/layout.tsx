import { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Business',
}

export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  return children
}

import { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Runway',
}

export default function RunwayLayout({ children }: { children: React.ReactNode }) {
  return children
}

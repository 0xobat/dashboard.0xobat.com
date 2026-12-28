import { Metadata } from 'next'

export const metadata: Metadata = {
  // A plain title here would drop the root template for the pages below.
  title: { default: 'Settings', template: '%s · Finance Hub' },
}

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return children
}

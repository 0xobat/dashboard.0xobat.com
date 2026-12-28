import { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Sign in',
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-text">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <p className="text-center text-[22px] font-semibold tracking-[-0.01em] text-text">
          Finance Hub
        </p>
        <div className="rounded-card border border-line bg-surface p-6 sm:p-8">{children}</div>
      </div>
    </div>
  )
}

import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowUpRight } from 'lucide-react'
import { SPLASH } from '@/lib/splash'

export const metadata: Metadata = {
  title: 'Finance Hub',
}

export default function Welcome() {
  if (SPLASH.links.length === 0) redirect('/sign-in')

  return (
    <div className="flex flex-col items-center text-center">
      <Image
        src="/apple-touch-icon.png"
        alt=""
        width={72}
        height={72}
        priority
        className="rounded-full border border-line"
      />
      <h1 className="mt-4 text-xl font-semibold text-text">This one is private</h1>
      <p className="mt-2 text-sm text-muted">
        Finance Hub is where {SPLASH.owner} keeps track of money. The rest of {SPLASH.owner}&apos;s
        work is open to everyone:
      </p>

      <ul className="mt-6 flex w-full flex-col gap-2">
        {SPLASH.links.map((link) => (
          <li key={link.href}>
            <a
              href={link.href}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-control border border-line bg-surface-2 px-4 text-base font-medium text-text transition-colors hover:border-accent hover:text-accent"
            >
              <span className="truncate">{link.label}</span>
              <ArrowUpRight size={18} aria-hidden="true" className="shrink-0" />
            </a>
          </li>
        ))}
      </ul>

      <Link
        href="/sign-in"
        className="mt-4 inline-flex min-h-11 items-center rounded-control px-3 text-sm text-muted underline underline-offset-4 transition-colors hover:text-text"
      >
        Sign in
      </Link>
    </div>
  )
}

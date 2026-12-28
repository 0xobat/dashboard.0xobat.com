import type { Metadata } from 'next'
import { Archivo, Zilla_Slab } from 'next/font/google'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SPLASH } from '@/lib/splash'
import styles from './welcome.module.css'

// The splash is a poster, not an app screen: it borrows the look of the
// owner's studio site (a brick wall, spray paint, paper stickers) and so steps
// outside the app's tokens and type on purpose. Nothing else should.
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo' })
const zilla = Zilla_Slab({ subsets: ['latin'], weight: '700', variable: '--font-zilla' })

export const metadata: Metadata = {
  title: { absolute: 'Finance Hub' },
}

export default function Welcome() {
  if (SPLASH.links.length === 0) redirect('/sign-in')

  return (
    <main className={`${styles.wall} ${archivo.variable} ${zilla.variable}`}>
      {/* Rough edges for the painted headline and the stamped tag. */}
      <svg width="0" height="0" aria-hidden="true" className={styles.defs}>
        <defs>
          <filter
            id="splash-spray"
            x="-6%"
            y="-14%"
            width="112%"
            height="132%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.04"
              numOctaves="2"
              seed="8"
              result="n"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="n"
              scale="2.6"
              xChannelSelector="R"
              yChannelSelector="G"
              result="d"
            />
            <feGaussianBlur in="d" stdDeviation="0.5" result="b" />
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.9"
              numOctaves="2"
              seed="5"
              result="g"
            />
            <feColorMatrix
              in="g"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.7 1.55"
              result="m"
            />
            <feComposite in="b" in2="m" operator="in" result="core" />
            <feGaussianBlur in="d" stdDeviation="5" result="halo" />
            <feTurbulence
              type="fractalNoise"
              baseFrequency="1.3"
              numOctaves="1"
              seed="2"
              result="g2"
            />
            <feColorMatrix
              in="g2"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 3.0"
              result="m2"
            />
            <feComposite in="halo" in2="m2" operator="in" result="over" />
            <feMerge>
              <feMergeNode in="over" />
              <feMergeNode in="core" />
            </feMerge>
          </filter>
          <filter id="splash-ink" x="-5%" y="-15%" width="110%" height="130%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.09"
              numOctaves="2"
              seed="3"
              result="n"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="n"
              scale="3"
              xChannelSelector="R"
              yChannelSelector="G"
              result="d"
            />
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.7"
              numOctaves="2"
              seed="12"
              result="g"
            />
            <feColorMatrix
              in="g"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.5 1.7"
              result="m"
            />
            <feComposite in="d" in2="m" operator="in" />
          </filter>
        </defs>
      </svg>

      <div className={styles.inner}>
        <header className={styles.top}>
          <p className={`${styles.sticker} ${styles.tag}`}>
            <span>FINANCE.hub</span>
          </p>
          <Link href="/sign-in" className={`${styles.sticker} ${styles.signIn}`}>
            Sign in
          </Link>
        </header>

        <div className={styles.block}>
          <div className={styles.patch} aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <h1 className={styles.headline}>
            Not yours — <br />
            clone your own.
          </h1>
          <p className={styles.sub}>My money lives here. My work lives elsewhere.</p>
        </div>

        <div className={styles.lower}>
          <div>
            <ul className={styles.links}>
              {SPLASH.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className={styles.link}>
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
            <div className={styles.arrow} aria-hidden="true" />
          </div>

          <p className={styles.own}>
            <strong>Run your own.</strong>
            The code is open. Clone it and keep your numbers to yourself.{' '}
            <a href={SPLASH.repo}>Get it on GitHub ↗</a>
          </p>
        </div>
      </div>
    </main>
  )
}

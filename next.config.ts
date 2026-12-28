import type { NextConfig } from 'next'
import { contentSecurityPolicy } from './lib/security-headers'

const nextConfig: NextConfig = {
  // Retired and moved routes. /vision is deliberately not redirected: main
  // permanently redirected /goals to /vision, and browsers that cached that
  // would loop. app/vision/page.tsx renders the Goals page instead.
  async redirects() {
    return [
      { source: '/vision/board', destination: '/goals', permanent: true },
      { source: '/insights', destination: '/', permanent: true },
      { source: '/finance/month-close', destination: '/reports', permanent: true },
      { source: '/finance/net-worth', destination: '/accounts', permanent: false },
      { source: '/finance/transactions', destination: '/transactions', permanent: false },
      { source: '/finance', destination: '/reports', permanent: false },
    ]
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy({
              supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
              dev: process.env.NODE_ENV === 'development',
            }),
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        // proxy.ts sets a stricter policy for the OAuth consent page.
        source: '/((?!oauth/).*)',
        headers: [{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }],
      },
    ]
  },
  // Other machines allowed to load the dev server (a phone on the LAN, a Tailscale
  // address): DEV_ALLOWED_ORIGINS=192.168.1.20,100.64.0.5
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
}

export default nextConfig

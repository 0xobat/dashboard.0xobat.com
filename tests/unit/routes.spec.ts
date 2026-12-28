import { test, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import nextConfig from '../../next.config'

test('/vision is never redirected, so a cached /goals -> /vision redirect cannot loop', async () => {
  const redirects = (await nextConfig.redirects?.()) ?? []
  expect(redirects.find((r) => r.source === '/vision')).toBeUndefined()
  expect(
    redirects.find((r) => r.source === '/goals' || r.source.startsWith('/goals/'))
  ).toBeUndefined()
  expect(existsSync('app/vision/page.tsx')).toBe(true)
})

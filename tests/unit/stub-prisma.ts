import { test } from '@playwright/test'
import { prisma } from '../../lib/prisma'

/**
 * Replaces tables on the one shared client for a test, and puts the real ones
 * back afterwards. Spec files share a worker, so a stand-in left in place
 * would leak into the next file's tests.
 */
const client = prisma as unknown as Record<string, unknown>
const originals = new Map<string, unknown>()

export function stubPrisma(
  tables: Record<string, { value: unknown; configurable?: boolean }>
): void {
  for (const [name, { value }] of Object.entries(tables)) {
    if (!originals.has(name)) originals.set(name, client[name])
    Object.defineProperty(prisma, name, { configurable: true, writable: true, value })
  }
}

test.afterEach(() => {
  for (const [name, value] of originals) {
    Object.defineProperty(prisma, name, { configurable: true, writable: true, value })
  }
  originals.clear()
})

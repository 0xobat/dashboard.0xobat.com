/**
 * Fills `institution_logos` with each known institution's own site icon.
 *
 *   IMPORT_TARGET=local DATABASE_URL=… DIRECT_URL=… bun scripts/import/institution-logos.ts [--refresh]
 *
 * For every distinct `accounts.institution` that maps to a domain in
 * INSTITUTION_DOMAINS, tries https://<domain>/apple-touch-icon.png, then
 * /favicon.ico, then the `<link rel=icon>` tags on the home page. Fetches only
 * the institution's own site, never a third-party favicon service. Stores the
 * first real image under LOGO_MAX_BYTES as a data: URL. Existing rows are kept
 * unless `--refresh` is given. Prints names and domains only.
 */

import { PrismaClient } from '@prisma/client'
import { assertImportTarget } from '../../lib/import/target-guard'
import {
  LOGO_MAX_BYTES,
  domainFor,
  iconLinksFromHtml,
  institutionKey,
  sniffImageType,
} from '../../lib/finance/institution-logo'

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)',
  Accept: '*/*',
}

async function get(url: string): Promise<Response | null> {
  try {
    const res = await fetch(url, {
      headers: HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok ? res : null
  } catch {
    return null
  }
}

async function fetchImage(url: string): Promise<{ dataUrl: string; source: string } | null> {
  const res = await get(url)
  if (!res) return null
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) return null
  const type = sniffImageType(bytes)
  if (!type) return null
  return {
    dataUrl: `data:${type};base64,${Buffer.from(bytes).toString('base64')}`,
    source: res.url || url,
  }
}

async function findLogo(domain: string): Promise<{ dataUrl: string; source: string } | null> {
  const origin = `https://${domain}`
  for (const p of ['/apple-touch-icon.png', '/favicon.ico']) {
    const hit = await fetchImage(origin + p)
    if (hit) return hit
  }
  const home = await get(origin + '/')
  if (!home) return null
  const html = await home.text()
  for (const url of iconLinksFromHtml(html, home.url || origin)) {
    if (!url.startsWith('https://')) continue
    const hit = await fetchImage(url)
    if (hit) return hit
  }
  return null
}

async function main() {
  const target = assertImportTarget(process.env, process.argv)
  const refresh = process.argv.includes('--refresh')
  const db = new PrismaClient()
  try {
    const rows = await db.account.findMany({
      where: { institution: { not: null } },
      distinct: ['institution'],
      select: { institution: true },
    })
    const byKey = new Map<string, { name: string; domain: string }>()
    for (const { institution } of rows) {
      const name = institution!.trim()
      const domain = domainFor(name)
      if (!domain) {
        console.log(`skip  ${name}: no known domain`)
        continue
      }
      const key = institutionKey(name)
      if (!byKey.has(key)) byKey.set(key, { name: name.replace(/\s*\([^)]*\)/g, ''), domain })
    }

    const existing = new Set(
      (await db.institutionLogo.findMany({ select: { key: true } })).map((r) => r.key)
    )

    for (const [key, { name, domain }] of byKey) {
      if (existing.has(key) && !refresh) {
        console.log(`keep  ${name}: already stored`)
        continue
      }
      const logo = await findLogo(domain)
      if (!logo) {
        console.log(`miss  ${name} (${domain}): no usable icon`)
        continue
      }
      await db.institutionLogo.upsert({
        where: { key },
        create: { key, name, domain, logo: logo.dataUrl, source: logo.source },
        update: { name, domain, logo: logo.dataUrl, source: logo.source, fetchedAt: new Date() },
      })
      console.log(`saved ${name} (${domain}) from ${logo.source}`)
    }
    console.log(`Done (${target}).`)
  } finally {
    await db.$disconnect()
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})

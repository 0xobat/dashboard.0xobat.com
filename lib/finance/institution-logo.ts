import { normaliseName } from '../import/normalise'

/** Largest logo stored, in bytes of image data (before base64). */
export const LOGO_MAX_BYTES = 64 * 1024

/**
 * Lookup key for an institution name: drops parenthesised qualifiers, then
 * `normaliseName`. `"Wealthsimple (Canada)"` and `"Wealthsimple"` share a key.
 */
export function institutionKey(name: string): string {
  return normaliseName(name.replace(/\([^)]*\)/g, ' '))
}

/** Known institutions, by key. Only these get a logo fetched. */
export const INSTITUTION_DOMAINS: Record<string, string> = {
  wealthsimple: 'wealthsimple.com',
  'american express': 'americanexpress.com',
  amex: 'americanexpress.com',
  cibc: 'cibc.com',
}

export function domainFor(name: string): string | null {
  return INSTITUTION_DOMAINS[institutionKey(name)] ?? null
}

/**
 * Icon URLs declared by `<link rel="…icon…" href="…">` tags in a page,
 * resolved against `base`, apple-touch-icon first, then the largest `sizes`.
 */
export function iconLinksFromHtml(html: string, base: string): string[] {
  const found: { url: string; rank: number }[] = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? ''
    if (!/\bicon\b|apple-touch-icon/.test(rel)) continue
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]
    if (!href) continue
    let url: string
    try {
      url = new URL(href.replace(/&amp;/g, '&'), base).toString()
    } catch {
      continue
    }
    const size = Number(/\bsizes\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? 0)
    const rank = (rel.includes('apple-touch-icon') ? 10_000 : 0) + size
    found.push({ url, rank })
  }
  return [...new Set(found.sort((a, b) => b.rank - a.rank).map((f) => f.url))]
}

/** Sniffs the image type from the first bytes; null when it is not an image. */
export function sniffImageType(bytes: Uint8Array): string | null {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'image/x-icon'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) {
    return 'image/webp'
  }
  const head = new TextDecoder().decode(b.slice(0, 256)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'image/svg+xml'
  }
  return null
}

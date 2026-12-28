import { test, expect } from '@playwright/test'
import {
  DRY_RUN_THRESHOLD,
  DRY_RUN_TTL_MS,
  canonicalJson,
  checkDryRun,
  gateLargeWrite,
  issueDryRun,
} from '../../lib/finance/dry-run'

process.env.FINANCE_DRY_RUN_SECRET = 'test-secret-for-dry-runs-0123456789' // gitleaks:allow (made-up test value)

const NOW = new Date('2026-11-19T12:00:00Z')
/** `n` made-up row ids. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)
const params = { categoryId: 'c1', filter: { q: 'coffee', from: '2026-10-01' } }

test('a dry run round-trips with the same tool, params and count', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  expect(checkDryRun(id, 'bulk_recategorize', params, rows(40), NOW)).toEqual({ ok: true })
  // Key order does not matter.
  const reordered = { filter: { from: '2026-10-01', q: 'coffee' }, categoryId: 'c1' }
  expect(checkDryRun(id, 'bulk_recategorize', reordered, rows(40), NOW)).toEqual({ ok: true })
  // Nor does the order the rows come back in.
  expect(checkDryRun(id, 'bulk_recategorize', params, rows(40).reverse(), NOW).ok).toBe(true)
  // Nothing left to change (a repeat after the write went through) is fine.
  expect(checkDryRun(id, 'bulk_recategorize', params, [], NOW).ok).toBe(true)
})

test('a tampered id is refused', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const [body, sig] = id.split('.') as [string, string]
  const forged = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), count: 9999 })
  ).toString('base64url')
  expect(checkDryRun(`${forged}.${sig}`, 'bulk_recategorize', params, rows(500), NOW).ok).toBe(
    false
  )
  expect(
    checkDryRun(`${body}.${sig.slice(0, -2)}xx`, 'bulk_recategorize', params, rows(40), NOW).ok
  ).toBe(false)
  expect(checkDryRun('nonsense', 'bulk_recategorize', params, rows(40), NOW).ok).toBe(false)
  expect(checkDryRun(`${id}.extra`, 'bulk_recategorize', params, rows(40), NOW).ok).toBe(false)
})

test('an id for another tool or other params is refused', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const other = checkDryRun(id, 'create_rule', params, rows(40), NOW)
  expect(other.ok).toBe(false)
  const changed = checkDryRun(
    id,
    'bulk_recategorize',
    { ...params, categoryId: 'c2' },
    rows(40),
    NOW
  )
  expect(changed.ok).toBe(false)
  if (!changed.ok) expect(changed.reason).toMatch(/params differ/)
})

test('an expired id is refused', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const later = new Date(NOW.getTime() + DRY_RUN_TTL_MS + 1)
  const out = checkDryRun(id, 'bulk_recategorize', params, rows(40), later)
  expect(out.ok).toBe(false)
  if (!out.ok) expect(out.reason).toMatch(/expired/)
})

test('the same number of rows is not enough: they must be the rows the dry run sampled', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const swapped = [...rows(39), 'a-new-bank-row']
  const fewer = rows(39)
  for (const now of [swapped, fewer]) {
    const out = checkDryRun(id, 'bulk_recategorize', params, now, NOW)
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.reason).toMatch(/not the same rows/)
  }
})

test('a count larger than the dry run counted is refused', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const out = checkDryRun(id, 'bulk_recategorize', params, rows(41), NOW)
  expect(out.ok).toBe(false)
  if (!out.ok) expect(out.reason).toMatch(/not the same rows/)
})

test('the reasons never echo the signature', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const sig = id.split('.')[1]!
  const out = checkDryRun(id, 'bulk_recategorize', params, rows(41), NOW)
  if (!out.ok) expect(out.reason).not.toContain(sig)
})

test('the gate: dry run, refuse over the threshold, proceed under it', () => {
  const tool = 'bulk_recategorize'
  const big = DRY_RUN_THRESHOLD + 1
  expect(gateLargeWrite({ tool, params, ids: rows(big), now: NOW }).kind).toBe('refuse')
  expect(gateLargeWrite({ tool, params, ids: rows(DRY_RUN_THRESHOLD), now: NOW }).kind).toBe(
    'proceed'
  )

  const dry = gateLargeWrite({ tool, params, ids: rows(big), dryRun: true, now: NOW })
  expect(dry.kind).toBe('dry-run')
  const id = dry.kind === 'dry-run' ? dry.dryRunId : ''
  expect(gateLargeWrite({ tool, params, ids: rows(big), dryRunId: id, now: NOW }).kind).toBe(
    'proceed'
  )
  // A stale id is checked even on a small write.
  expect(
    gateLargeWrite({ tool, params: { other: 1 }, ids: rows(1), dryRunId: id, now: NOW }).kind
  ).toBe('refuse')
})

test('canonical JSON sorts keys and drops undefined', () => {
  expect(canonicalJson({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}')
})

test('without a secret nothing is issued or accepted', () => {
  const id = issueDryRun('bulk_recategorize', params, rows(40), NOW)
  const saved = process.env.FINANCE_DRY_RUN_SECRET
  delete process.env.FINANCE_DRY_RUN_SECRET
  try {
    expect(() => issueDryRun('bulk_recategorize', params, rows(40), NOW)).toThrow()
    expect(checkDryRun(id, 'bulk_recategorize', params, rows(40), NOW).ok).toBe(false)
  } finally {
    process.env.FINANCE_DRY_RUN_SECRET = saved
  }
})

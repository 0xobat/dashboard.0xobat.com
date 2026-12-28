import { test, expect } from '@playwright/test'
import { readTransactionParams } from '../../lib/finance/transaction-params'

const read = (query: string) => {
  const sp = new URLSearchParams(query)
  return readTransactionParams((name) => sp.get(name), '2026-11')
}

test('the weekly allowance link keeps flexible spending and its week', () => {
  const p = read('section=flexible&from=2026-11-16&to=2026-11-18')
  expect(p).toMatchObject({
    month: '2026-11',
    from: '2026-11-16',
    to: '2026-11-18',
    section: 'FLEXIBLE',
  })
  expect(read('section=fixed').section).toBeUndefined()
  expect(read('').section).toBeUndefined()
  expect(p.key).not.toBe(read('from=2026-11-16&to=2026-11-18').key)
})

test('the review bell URL asks for the needs-review filter on the current month', () => {
  const p = read('uncategorized=true')
  expect(p).toMatchObject({ month: '2026-11', uncategorizedOnly: true, categoryId: undefined })
})

test('following the bell from the plain list changes the key, so the list re-applies filters', () => {
  expect(read('').key).not.toBe(read('uncategorized=true').key)
  expect(read('uncategorized=true').key).toBe(read('uncategorized=true').key)
})

test('drill-through keeps its month and category; a bad month falls back to the current one', () => {
  expect(read('categoryId=c1&month=2026-08')).toMatchObject({ month: '2026-08', categoryId: 'c1' })
  expect(read('month=august').month).toBe('2026-11')
})

test('a Reports drill-through keeps its date range, category and direction, and opens on the range month', () => {
  const p = read('category=c2&from=2026-10-01&to=2026-10-31')
  expect(p).toMatchObject({
    month: '2026-10',
    from: '2026-10-01',
    to: '2026-10-31',
    categoryId: 'c2',
  })
  expect(read('uncategorized=true&direction=out').direction).toBe('out')
  expect(read('direction=sideways').direction).toBeUndefined()
  expect(read('from=2026-10-01').from).toBeUndefined()
  expect(read('from=2026-10-01&to=2026-10-31').key).not.toBe(
    read('from=2026-09-01&to=2026-09-30').key
  )
})

test('an impossible day in the range is ignored, not rolled into the next month', () => {
  const p = read('from=2026-02-01&to=2026-02-30')
  expect(p.from).toBeUndefined()
  expect(p.to).toBeUndefined()
})

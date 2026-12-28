import { test, expect } from '@playwright/test'
import { paginate } from '../../lib/paginate'

const months = Array.from({ length: 27 }, (_, i) => `m${i + 1}`)

test('12 per page, with previous and next', () => {
  const first = paginate(months, 0, 12)
  expect(first.items).toEqual(months.slice(0, 12))
  expect(first).toMatchObject({ page: 0, pageCount: 3, hasPrevious: false, hasNext: true })

  const last = paginate(months, 2, 12)
  expect(last.items).toEqual(months.slice(24))
  expect(last).toMatchObject({ page: 2, hasPrevious: true, hasNext: false })
})

test('a page out of range clamps; an empty list is one empty page', () => {
  expect(paginate(months, 9, 12).page).toBe(2)
  expect(paginate(months, -1, 12).page).toBe(0)
  expect(paginate([], 0, 12)).toEqual({
    items: [],
    page: 0,
    pageCount: 1,
    hasPrevious: false,
    hasNext: false,
  })
})

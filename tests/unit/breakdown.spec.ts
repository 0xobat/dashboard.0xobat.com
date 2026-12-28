import { test, expect } from '@playwright/test'
import { breakdownRows, type BreakdownItem } from '../../lib/finance/breakdown'

const item = (id: string, type: BreakdownItem['categoryType'], total: number): BreakdownItem => ({
  categoryId: id,
  categoryName: id,
  categoryType: type,
  total,
})

test('a net refund lowers its group instead of adding to it', () => {
  const rows = breakdownRows(
    [item('groceries', 'PERSONAL', -1000), item('returns', 'PERSONAL', 200)],
    'expense',
    'group'
  )
  expect(rows).toEqual([{ key: 'Personal', label: 'Personal', amount: 800 }])
})

test('a net refund category keeps its direction in the category view', () => {
  const rows = breakdownRows(
    [item('groceries', 'PERSONAL', -1000), item('returns', 'PERSONAL', 200)],
    'expense',
    'category'
  )
  expect(rows.map((r) => [r.key, r.amount])).toEqual([
    ['groceries', 1000],
    ['returns', -200],
  ])
})

test('income is signed the other way and transfers are left out', () => {
  const breakdown = [
    item('salary', 'INCOME', 3000),
    item('clawback', 'INCOME', -100),
    item('move', 'TRANSFER', -500),
    item('rent', 'FIXED', -1500),
  ]
  expect(breakdownRows(breakdown, 'income', 'group')).toEqual([
    { key: 'Income', label: 'Income', amount: 2900 },
  ])
  expect(breakdownRows(breakdown, 'expense', 'group')).toEqual([
    { key: 'Fixed', label: 'Fixed', amount: 1500 },
  ])
})

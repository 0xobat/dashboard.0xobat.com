import { expect, test } from '@playwright/test'
import { movePriorities, validateGoalInput } from '../../lib/finance/goal-progress'

const base = { title: 'Example', kind: 'SAVINGS' as const, accountIds: [] }

test('moving up swaps with the goal above and renumbers in order', () => {
  expect(movePriorities(['a', 'b', 'c'], 'b', 'up')).toEqual([
    { id: 'b', priority: 0 },
    { id: 'a', priority: 1 },
    { id: 'c', priority: 2 },
  ])
})

test('moving down swaps with the goal below', () => {
  expect(movePriorities(['a', 'b', 'c'], 'b', 'down').map((c) => c.id)).toEqual(['a', 'c', 'b'])
})

test('moving past either end, or an unknown id, changes nothing', () => {
  expect(movePriorities(['a', 'b'], 'a', 'up')).toEqual([])
  expect(movePriorities(['a', 'b'], 'b', 'down')).toEqual([])
  expect(movePriorities(['a', 'b'], 'z', 'up')).toEqual([])
})

test('target and date are optional, but a set target must be above zero', () => {
  expect(validateGoalInput({ ...base, targetValue: null, targetDate: null })).toBeNull()
  expect(validateGoalInput({ ...base, targetValue: 500, targetDate: '2027-06-30' })).toBeNull()
  expect(validateGoalInput({ ...base, targetValue: 0, targetDate: null })).not.toBeNull()
  expect(
    validateGoalInput({ ...base, title: '  ', targetValue: null, targetDate: null })
  ).not.toBeNull()
  expect(validateGoalInput({ ...base, targetValue: null, targetDate: '06/30/2027' })).not.toBeNull()
})

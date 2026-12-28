import { expect, test } from '@playwright/test'
import { goalDeleteProblem } from '../../lib/finance/goal-progress'

test('an active goal is refused; it must be archived first', () => {
  expect(goalDeleteProblem({ isActive: true })).toBe('Archive the goal before deleting it')
})

test('an archived goal can be deleted', () => {
  expect(goalDeleteProblem({ isActive: false })).toBeNull()
})

test('a goal that is not the user’s is not found', () => {
  expect(goalDeleteProblem(null)).toBe('Goal not found')
})

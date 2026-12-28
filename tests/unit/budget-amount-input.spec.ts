import { test, expect } from '@playwright/test'
import { displayBudget, parseBudgetInput } from '../../components/budget/budget-input-format'

test('a line with no budget shows an empty input', () => {
  expect(displayBudget(0, false)).toBe('')
})

test('a stored zero budget shows 0', () => {
  expect(displayBudget(0, true)).toBe('0')
})

test('budget amounts show whole numbers plainly and cents to two places', () => {
  expect(displayBudget(120.5, true)).toBe('120.50')
  expect(displayBudget(1730, true)).toBe('1730')
})

test('an empty input clears the line and 0 sets a zero budget', () => {
  expect(parseBudgetInput('')).toBeNull()
  expect(parseBudgetInput('0')).toBe(0)
})

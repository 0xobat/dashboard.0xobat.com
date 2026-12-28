import { test, expect } from '@playwright/test'
import { selectionLabel, toggleSelection, visibleSelection } from '../../lib/finance/selection'

test('tapping a row adds it, tapping again removes it, and the old set is never changed', () => {
  const start = new Set(['a'])
  const added = toggleSelection(start, 'b')
  expect([...added]).toEqual(['a', 'b'])
  expect([...toggleSelection(added, 'a')]).toEqual(['b'])
  expect([...start]).toEqual(['a'])
})

test('only rows still on screen count as selected', () => {
  const selected = new Set(['a', 'b', 'c'])
  expect(visibleSelection(selected, new Set(['c', 'a']))).toEqual(['a', 'c'])
  expect(visibleSelection(selected, new Set())).toEqual([])
})

test('the select bar says how many are selected, or how to start', () => {
  expect(selectionLabel(0)).toBe('Tap transactions to select')
  expect(selectionLabel(1)).toBe('1 selected')
  expect(selectionLabel(12)).toBe('12 selected')
})

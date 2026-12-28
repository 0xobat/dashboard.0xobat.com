import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { progressFill } from '../../components/ui/progress-bar'

test('a goal past its target fills the bar without a warning', () => {
  expect(progressFill(1200, 1000)).toEqual({ pct: 100, warn: false })
})

test('a limit past its max warns only when the caller asks', () => {
  expect(progressFill(1200, 1000, true)).toEqual({ pct: 100, warn: true })
  expect(progressFill(800, 1000, true)).toEqual({ pct: 80, warn: false })
})

test('bad input never produces NaN widths', () => {
  expect(progressFill(Number.NaN, 1000)).toEqual({ pct: 0, warn: false })
  expect(progressFill(50, 0)).toEqual({ pct: 100, warn: false })
})

test('every expense-budget bar opts into the over-limit warning', () => {
  const bars = (path: string) => readFileSync(path, 'utf8').match(/<ProgressBar[\s\S]*?\/>/g) ?? []
  for (const path of [
    'components/budget/budget-bucket-card.tsx',
    'components/dashboard/budget-widget.tsx',
  ]) {
    const found = bars(path)
    expect(found.length).toBeGreaterThan(0)
    for (const bar of found) expect(bar, path).toContain('overLimit')
  }
  // Bucket headers: spending past its target warns, saving past it does not.
  expect(bars('components/budget/budget-bucket-card.tsx').join('\n')).toContain('overLimit={spend}')
})

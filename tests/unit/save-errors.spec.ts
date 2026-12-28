import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { toast } from 'sonner'
import { useCategorizeUncategorized } from '../../hooks/use-categorize'
import {
  useBulkExclude,
  useBulkUpdateCategories,
  useSetExcluded,
  useSetTransfer,
  useUpdateCategory,
} from '../../hooks/use-transactions'
import { splitSaved } from '../../lib/finance/selection'
import { renderHtml } from './helpers/render'

/** Runs a hook once and hands back what it returned. */
function callHook<T>(hook: () => T): T {
  let value: T | undefined
  renderHtml(() => {
    value = hook()
    return null
  }, {})
  return value!
}

const titles = () => toast.getHistory().map((t) => ('title' in t ? String(t.title) : ''))

// No request and no session here, so every server action below is refused.
test('a transaction edit that fails tells the user', async () => {
  const cases: [run: () => Promise<unknown>, message: string][] = [
    [
      () => callHook(useUpdateCategory).mutateAsync({ transactionId: 't1', categoryId: 'c1' }),
      'Could not change the category. Try again.',
    ],
    [
      () =>
        callHook(useBulkUpdateCategories).mutateAsync({ transactionIds: ['t1'], categoryId: 'c1' }),
      'Could not change the categories. Your selection is kept, so you can try again.',
    ],
    [
      () => callHook(useSetExcluded).mutateAsync({ transactionId: 't1', excluded: true }),
      'Could not exclude the transaction. Try again.',
    ],
    [
      () => callHook(useSetExcluded).mutateAsync({ transactionId: 't1', excluded: false }),
      'Could not include the transaction. Try again.',
    ],
    [
      () => callHook(useSetTransfer).mutateAsync({ transactionId: 't1', isTransfer: true }),
      'Could not change the transfer mark. Try again.',
    ],
    [
      () => callHook(useCategorizeUncategorized).mutateAsync(undefined as never),
      'Could not categorise these transactions. Try again.',
    ],
  ]
  for (const [run, message] of cases) {
    await expect(run()).rejects.toThrow()
    expect(titles()).toContain(message)
  }
})

test('a bulk exclude reports the rows that were not saved and hands them back', async () => {
  const result = await callHook(useBulkExclude).mutateAsync(['t1', 't2'])
  expect(result).toEqual({ done: [], failed: ['t1', 't2'] })
  expect(titles()).toContain('Could not exclude 2 of 2 transactions')
})

test('one failed row in a bulk save does not hide the others', async () => {
  const save = (id: string) => (id === 'b' ? Promise.reject(new Error('no')) : Promise.resolve())
  expect(await splitSaved(['a', 'b', 'c'], save)).toEqual({ done: ['a', 'c'], failed: ['b'] })
  expect(readFileSync('components/finance/transaction-list.tsx', 'utf8')).toContain(
    'setSelected(new Set(failed))'
  )
})

test('a category name clash comes back as a value, so its reason reaches the screen', () => {
  // Next hides the message of an error a server action throws in production.
  const actions = readFileSync('actions/finance/categories.ts', 'utf8')
  expect(actions).not.toContain('throw new Error(result.error)')
  const page = readFileSync('app/settings/categories/page.tsx', 'utf8')
  expect(page).toContain("result.code === 'DUPLICATE_NAME'")
  expect(page).toMatch(/You already have/)
})

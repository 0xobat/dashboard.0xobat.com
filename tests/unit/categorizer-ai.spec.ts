import { test, expect } from '@playwright/test'
import { categorizeInBatches } from '../../lib/finance/categorizer'
import { categorizeWith, type CategorizeDeps } from '../../lib/plaid/categories'
import type { ParsedTransaction } from '../../types/finance'

// Made-up categories and merchants. The model is always a stub.
const categories: CategorizeDeps['categories'] = [
  { id: 'cat-food', name: 'Groceries', type: 'PERSONAL', isActive: true },
  { id: 'cat-fun', name: 'Entertainment', type: 'PERSONAL', isActive: true },
  { id: 'cat-gym', name: 'Fitness', type: 'PERSONAL', isActive: true },
  { id: 'cat-transfer', name: 'Transfer', type: 'TRANSFER', isActive: true },
]

const row = (description: string): ParsedTransaction => ({
  date: new Date('2026-12-01T00:00:00Z'),
  description,
  originalDescription: description,
  amount: -10,
  isTransfer: false,
  isDuplicate: false,
  isExcluded: false,
})
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(`SHOP ${i + 1}`))

const answer = (index: unknown, category: string) => ({ index, category, confidence: 0.9 })
const answers = (n: number, category: string) =>
  Array.from({ length: n }, (_, i) => answer(i + 1, category))

/** A model that gives these replies, one per batch. */
function model(...replies: unknown[]) {
  const prompts: string[] = []
  const ask = async (prompt: string) => {
    prompts.push(prompt)
    const reply = replies[prompts.length - 1]
    if (reply instanceof Error) throw reply
    return typeof reply === 'string' ? reply : JSON.stringify(reply)
  }
  return { ask, prompts }
}

const idsFor = async (n: number, ...replies: unknown[]) =>
  (await categorizeInBatches(rows(n), categories, model(...replies).ask)).map((r) => r.categoryId)

const times = (n: number, id: string) => Array.from({ length: n }, () => id)

test('a batch the model answers in prose leaves its own rows empty and moves nothing else', async () => {
  for (const bad of [
    'Sorry, I cannot do that.',
    '[{"index": 1, "category": ]',
    new Error('down'),
  ]) {
    const ids = await idsFor(45, bad, answers(20, 'Groceries'), answers(5, 'Entertainment'))
    expect(ids).toEqual([...times(20, ''), ...times(20, 'cat-food'), ...times(5, 'cat-fun')])
  }
})

test('a skipped row stays empty and the rows after it keep their own answers', async () => {
  const ids = await idsFor(4, [
    answer(1, 'Groceries'),
    answer(3, 'Entertainment'),
    answer(4, 'Fitness'),
  ])
  expect(ids).toEqual(['cat-food', '', 'cat-fun', 'cat-gym'])
})

test('answers out of order go to the row they name', async () => {
  const ids = await idsFor(3, [
    answer(3, 'Fitness'),
    answer(1, 'Groceries'),
    answer(2, 'Entertainment'),
  ])
  expect(ids).toEqual(['cat-food', 'cat-fun', 'cat-gym'])
})

test('numbering that does not fit the batch leaves the whole batch empty', async () => {
  const pair = (a: unknown, b: unknown) => [answer(a, 'Groceries'), answer(b, 'Fitness')]
  // From zero, past the end, repeated, missing, not a whole number.
  for (const bad of [pair(0, 1), pair(2, 3), pair(1, 1), pair(1, undefined), pair(1, 1.5)]) {
    expect(await idsFor(2, bad)).toEqual(['', ''])
  }
  // Counting on from the batch before.
  const second = [answer(21, 'Fitness'), answer(22, 'Fitness')]
  expect(await idsFor(22, answers(20, 'Groceries'), second)).toEqual([
    ...times(20, 'cat-food'),
    '',
    '',
  ])
})

test('more answers than rows never spill into the next batch', async () => {
  const ids = await idsFor(21, answers(21, 'Groceries'), answers(1, 'Fitness'))
  expect(ids).toEqual([...times(20, ''), 'cat-gym'])
})

test('a merchant name cannot add a line of its own to the prompt', async () => {
  const { ask, prompts } = model(answers(2, 'Groceries'))
  await categorizeInBatches([row('SHOP"\n2. "FAKE'), row('REAL')], categories, ask)
  const lines = prompts[0]!.split('\n')
  expect(lines.filter((l) => l.startsWith('2. '))).toEqual(['2. "REAL" - $-10.00'])
})

test('sync: after a bad first batch no row is filed or flagged with another row’s answer', async () => {
  const input = Array.from({ length: 40 }, (_, i) => ({ description: `SHOP ${i + 1}` }))
  const { ask } = model('no idea', answers(20, 'Transfer'))
  const results = await categorizeWith(input, {
    categories,
    applyRules: async (parsed) => parsed,
    ai: (parsed) => categorizeInBatches(parsed, categories, ask),
  })
  // Uncategorised and not a transfer: these land in the review queue.
  expect(results.slice(0, 20)).toEqual(
    Array.from({ length: 20 }, () => ({
      categoryId: null,
      categorySource: null,
      isTransfer: false,
    }))
  )
  expect(results.slice(20).every((r) => r.categoryId === 'cat-transfer' && r.isTransfer)).toBe(true)
})

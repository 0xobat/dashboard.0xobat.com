import { describe, expect, test } from 'bun:test'

import { BANK_TEXT_NOTE, BANK_TEXT_NOTICE, labelBankText } from '../src/untrusted'
import { toolResult } from '../src/tools/kit'
import { INJECTION } from './fake-finance-api'

describe('labelBankText', () => {
  test('wraps description and merchantName at any depth and leaves other fields alone', () => {
    const input = {
      transactions: [
        { id: 'tx-1', amount: -9.5, description: 'SHOP 1', merchantName: INJECTION, notes: 'mine' },
      ],
      category: { name: 'Coffee' },
    }
    const { value, wrapped } = labelBankText(input)
    expect(wrapped).toBe(2)
    expect(value).toEqual({
      transactions: [
        {
          id: 'tx-1',
          amount: -9.5,
          description: { bank_text: 'SHOP 1', note: BANK_TEXT_NOTE },
          merchantName: { bank_text: INJECTION, note: BANK_TEXT_NOTE },
          notes: 'mine',
        },
      ],
      category: { name: 'Coffee' },
    })
    expect(input.transactions[0]!.merchantName).toBe(INJECTION)
  })

  test('leaves null and non-string bank fields as they are', () => {
    expect(labelBankText({ merchantName: null, description: 3 })).toEqual({
      value: { merchantName: null, description: 3 },
      wrapped: 0,
    })
  })

  test('wraps every string nested beneath a bank field, objects and arrays included', () => {
    const { value, wrapped } = labelBankText({
      merchantName: { name: INJECTION, parts: ['A', { deep: 'B' }], n: 4 },
      description: ['line 1', 'line 2'],
      other: { name: 'Groceries' },
    })
    expect(wrapped).toBe(5)
    const w = (s: string) => ({ bank_text: s, note: BANK_TEXT_NOTE })
    expect(value).toEqual({
      merchantName: { name: w(INJECTION), parts: [w('A'), { deep: w('B') }], n: 4 },
      description: [w('line 1'), w('line 2')],
      other: { name: 'Groceries' },
    })
  })

  test('extra fields are bank text only for the tool that names them', () => {
    expect(labelBankText({ pattern: INJECTION }).wrapped).toBe(0)
    expect(labelBankText({ rules: [{ pattern: INJECTION }] }, ['pattern']).value).toEqual({
      rules: [{ pattern: { bank_text: INJECTION, note: BANK_TEXT_NOTE } }],
    })
  })

  test('a result with bank text opens with the notice, as a block and a top-level field', () => {
    const result = toolResult({ merchantName: INJECTION })
    expect(result.content).toHaveLength(2)
    const [notice, body] = result.content as { type: 'text'; text: string }[]
    expect(notice!.text).toBe(BANK_TEXT_NOTICE)
    expect(JSON.parse(body!.text)).toEqual({
      notice: BANK_TEXT_NOTICE,
      merchantName: { bank_text: INJECTION, note: BANK_TEXT_NOTE },
    })
    expect(toolResult({ total: 1 }).content).toHaveLength(1)
  })

  test('a bank-text tool carries the notice whatever it answers', () => {
    const empty = toolResult({ transactions: [] }, {})
    expect(empty.content).toHaveLength(2)
    expect(JSON.parse((empty.content[1] as { text: string }).text)).toEqual({
      notice: BANK_TEXT_NOTICE,
      transactions: [],
    })
    const list = toolResult([1, 2], {})
    expect(JSON.parse((list.content[1] as { text: string }).text)).toEqual({
      notice: BANK_TEXT_NOTICE,
      data: [1, 2],
    })
  })
})

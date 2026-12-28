import { test, expect } from '@playwright/test'
import {
  detectStreams,
  dueThisMonth,
  candidateCovered,
  merchantMatches,
  manualStreamDraft,
  monarchStreamToDraft,
  recurringSummary,
  streamAmountInBase,
  streamNameUpdate,
  type RecurringRow,
} from '../../lib/finance/recurring'
import { normaliseName } from '../../lib/import/normalise'
import { baseAmountConverter } from '../../lib/finance/currency'

const row = (
  date: string,
  amount: number,
  merchantKey = 'acme streaming',
  accountId = 'a1'
): RecurringRow => ({
  date: new Date(`${date}T00:00:00Z`),
  amount,
  merchantKey,
  accountId,
})

const today = new Date('2026-05-20T12:00:00Z')

test('three consecutive monthly hits are detected', () => {
  const found = detectStreams(
    [row('2026-02-03', -20), row('2026-03-03', -20), row('2026-04-04', -21)],
    today
  )
  expect(found).toHaveLength(1)
  expect(found[0]).toMatchObject({
    merchantKey: 'acme streaming',
    accountId: 'a1',
    amount: -20,
    frequency: 'MONTHLY',
    dayOfMonth: 3,
    months: 3,
  })
})

test('two hits are not enough', () => {
  expect(detectStreams([row('2026-03-03', -20), row('2026-04-03', -20)], today)).toEqual([])
})

test('amount drift above 10% is rejected', () => {
  expect(
    detectStreams([row('2026-02-03', -20), row('2026-03-03', -20), row('2026-04-03', -25)], today)
  ).toEqual([])
})

test('a gap breaks the run and a stale run is ignored', () => {
  expect(
    detectStreams([row('2026-01-03', -20), row('2026-02-03', -20), row('2026-04-03', -20)], today)
  ).toEqual([])
  expect(
    detectStreams([row('2025-01-03', -20), row('2025-02-03', -20), row('2025-03-03', -20)], today)
  ).toEqual([])
})

const stream = {
  merchantKey: 'acme streaming',
  accountId: 'a1',
  amount: -20,
  frequency: 'MONTHLY' as const,
  dayOfMonth: 10,
  status: 'ACTIVE' as const,
}

test('paid when a match lands within 5 days and 10%', () => {
  const [item] = dueThisMonth([stream], [row('2026-05-14', -21.5)], today)
  expect(item!.expectedDate.toISOString().slice(0, 10)).toBe('2026-05-10')
  expect(item!.paid).toBe(true)
})

test('not paid when the date or amount is off', () => {
  expect(dueThisMonth([stream], [row('2026-05-16', -20)], today)[0]!.paid).toBe(false)
  expect(dueThisMonth([stream], [row('2026-05-10', -35)], today)[0]!.paid).toBe(false)
  expect(dueThisMonth([stream], [row('2026-05-10', 20)], today)[0]!.paid).toBe(false)
  expect(
    dueThisMonth([stream], [row('2026-05-10', -20, 'acme streaming', 'other')], today)[0]!.paid
  ).toBe(false)
})

const apple = (amount: number, dayOfMonth: number) => ({
  ...stream,
  merchantKey: 'apple',
  amount,
  dayOfMonth,
})
const paidOf = (streams: (typeof stream)[], rows: RecurringRow[]) =>
  dueThisMonth(streams, rows, today).map((d) => [d.stream.amount, d.paid])

test('one payment pays one bill, the closest in amount', () => {
  const pair = [apple(-10.99, 12), apple(-11.49, 15)]
  const first = row('2026-05-12', -10.99, 'apple com bill')
  const second = row('2026-05-15', -11.49, 'apple com bill')
  expect(paidOf(pair, [first])).toEqual([
    [-10.99, true],
    [-11.49, false],
  ])
  expect(paidOf(pair, [second])).toEqual([
    [-10.99, false],
    [-11.49, true],
  ])
  expect(paidOf(pair, [second, first])).toEqual([
    [-10.99, true],
    [-11.49, true],
  ])
  // The second finding's case, with the streams listed the other way round.
  expect(
    paidOf([apple(-14.99, 13), apple(-13.99, 10)], [row('2026-05-10', -13.99, 'apple com bill')])
  ).toEqual([
    [-13.99, true],
    [-14.99, false],
  ])
})

test('a bill whose amount changed is paid when it is the only charge it could be', () => {
  const hydro = { ...stream, merchantKey: 'hydro one', amount: -80 }
  expect(paidOf([hydro], [row('2026-05-11', -95, 'hydro one')])).toEqual([[-80, true]])
  // Two charges near the date: which one is the bill is a guess, so it stays due.
  expect(
    paidOf([hydro], [row('2026-05-09', -95, 'hydro one'), row('2026-05-11', -60, 'hydro one')])
  ).toEqual([[-80, false]])
  // A charge that already paid another bill is not left over for this one.
  expect(paidOf([hydro, { ...hydro, amount: -95 }], [row('2026-05-11', -95, 'hydro one')])).toEqual(
    [
      [-80, false],
      [-95, true],
    ]
  )
})

test('another purchase at the same merchant does not pay a bill that is not due yet', () => {
  const amazon = { ...stream, merchantKey: 'amazon', amount: -11.29, dayOfMonth: 15 }
  const paidOn = (day: string, amount: number) =>
    dueThisMonth(
      [amazon],
      [row('2026-05-11', amount, 'amazon ca')],
      new Date(`${day}T12:00:00Z`)
    )[0]!.paid
  // 37% more: never the bill, before or after its date.
  expect(paidOn('2026-05-12', -15.5)).toBe(false)
  expect(paidOn('2026-05-20', -15.5)).toBe(false)
  // 20% more: taken as the changed bill only once its date has come.
  expect(paidOn('2026-05-12', -13.55)).toBe(false)
  expect(paidOn('2026-05-15', -13.55)).toBe(true)
  // The usual amount, charged early, is paid straight away.
  expect(paidOn('2026-05-12', -11.29)).toBe(true)
})

test('only active monthly streams are listed', () => {
  const out = dueThisMonth(
    [
      stream,
      { ...stream, status: 'SUGGESTED' as const },
      { ...stream, frequency: 'YEARLY' as const },
    ],
    [],
    today
  )
  expect(out).toHaveLength(1)
})

test('a Monarch item becomes a draft', () => {
  const draft = monarchStreamToDraft(
    {
      name: 'Acme',
      merchant: 'Acme Streaming',
      frequency: 'monthly',
      next_forecasted_date: '2026-06-07',
      last_paid_date: '2026-05-07',
      account: 'Card',
      category: 'Subscriptions',
      amount: -12.5,
    },
    (n) => (n === 'Card' ? 'acc-1' : null),
    (n) => (n === 'Subscriptions' ? 'cat-1' : null)
  )
  expect(draft).toMatchObject({
    name: 'Acme',
    merchantKey: 'acme streaming',
    accountId: 'acc-1',
    categoryId: 'cat-1',
    amount: -12.5,
    frequency: 'MONTHLY',
    dayOfMonth: 7,
    status: 'ACTIVE',
    source: 'monarch',
  })
  expect(
    monarchStreamToDraft(
      { name: 'X', frequency: 'semimonthly', amount: -1 },
      () => null,
      () => null
    )
  ).toBeNull()
})

test('merchantMatches: whole words either way, not substrings', () => {
  expect(merchantMatches('bell mobility', 'bell')).toBe(true)
  expect(merchantMatches('apple com bill', 'apple')).toBe(true)
  expect(merchantMatches('gym', 'the gym club')).toBe(true)
  expect(merchantMatches('bellwether', 'bell')).toBe(false)
  expect(merchantMatches('', 'bell')).toBe(false)
})

test('a USD stream shows and sums in CAD; one with no account stays as is', () => {
  // Synthetic rate: 1 USD = 1.4 CAD.
  const toBase = baseAmountConverter(
    [
      { id: 'usd', currency: 'USD' },
      { id: 'cad', currency: 'CAD' },
    ],
    { USD: [{ month: '2026-01', rate: 1.4 }] }
  )
  expect(streamAmountInBase({ accountId: 'usd', amount: -100 }, toBase)).toBe(-140)
  expect(streamAmountInBase({ accountId: 'cad', amount: -100 }, toBase)).toBe(-100)
  expect(streamAmountInBase({ accountId: null, amount: -100 }, toBase)).toBe(-100)
})

test('bills paid counts expenses only, the same streams "still due" sums', () => {
  const item = (amount: number, paid: boolean) => ({ amount, paid })
  const s = recurringSummary([
    item(-1500, true),
    item(-60.5, false),
    item(-15.99, true),
    item(4000, true), // a paycheque is not a bill
  ])
  expect(s.paidCount).toBe(2)
  expect(s.totalCount).toBe(3)
  expect(s.stillDue).toBe(60.5)
})

test('no bills: zero of zero and nothing due', () => {
  expect(recurringSummary([{ amount: 2500, paid: false }])).toEqual({
    paidCount: 0,
    totalCount: 0,
    stillDue: 0,
  })
})

test('renaming a stream changes what it matches', () => {
  const update = streamNameUpdate('Xlandlord', 'Landlord')
  expect(update).toEqual({ name: 'Landlord', merchantKey: 'landlord' })

  const description = 'Interac e-Transfer® Out to Landlord: Rent for the month'
  const rows = [row('2026-05-01', -800, normaliseName(description), 'chq')]
  const stream = {
    accountId: null,
    amount: -800,
    frequency: 'MONTHLY' as const,
    dayOfMonth: 1,
    status: 'ACTIVE' as const,
  }
  // The import-time key never matched; the renamed one does.
  expect(dueThisMonth([{ ...stream, merchantKey: 'xlandlord' }], rows, today)[0]!.paid).toBe(false)
  expect(
    dueThisMonth([{ ...stream, merchantKey: update.merchantKey! }], rows, today)[0]!.paid
  ).toBe(true)
})

test('an unchanged name keeps the stored key', () => {
  expect(streamNameUpdate('Netflix', '  Netflix ')).toEqual({ name: 'Netflix' })
})

test('a name with nothing to match by, or too long, is refused', () => {
  expect(() => streamNameUpdate('Netflix', '  ')).toThrow(
    'Give the stream a name up to 100 characters'
  )
  expect(() => streamNameUpdate('Netflix', '®!')).toThrow('Use letters or numbers in the name')
  expect(() => streamNameUpdate('Netflix', 'x'.repeat(101))).toThrow(
    'Give the stream a name up to 100 characters'
  )
})

test('a bill added by hand is an active monthly expense, keyed by its name', () => {
  expect(
    manualStreamDraft({
      name: ' Landlord ',
      amount: 800,
      kind: 'expense',
      dayOfMonth: 16,
      categoryId: 'c1',
    })
  ).toEqual({
    name: 'Landlord',
    merchantKey: 'landlord',
    accountId: null,
    categoryId: 'c1',
    amount: -800,
    frequency: 'MONTHLY',
    dayOfMonth: 16,
    lastDate: null,
    status: 'ACTIVE',
    source: 'manual',
  })
})

test('income added by hand is money in; no category is allowed', () => {
  expect(
    manualStreamDraft({ name: 'Pay', amount: 19.999, kind: 'income', dayOfMonth: 15 })
  ).toMatchObject({ amount: 20, categoryId: null })
})

test('a bill added by hand needs a name, an amount above $0 and a day', () => {
  const ok = { name: 'Rent', amount: 800, kind: 'expense' as const, dayOfMonth: 1 }
  expect(() => manualStreamDraft({ ...ok, name: '' })).toThrow('Give the stream a name')
  expect(() => manualStreamDraft({ ...ok, amount: 0 })).toThrow('Enter an amount above $0')
  expect(() => manualStreamDraft({ ...ok, amount: -5 })).toThrow('Enter an amount above $0')
  expect(() => manualStreamDraft({ ...ok, amount: Number.NaN })).toThrow('Enter an amount above $0')
  expect(() => manualStreamDraft({ ...ok, dayOfMonth: 0 })).toThrow('Pick a day from 1 to 31')
  expect(() => manualStreamDraft({ ...ok, dayOfMonth: 1.5 })).toThrow('Pick a day from 1 to 31')
  expect(() => manualStreamDraft({ ...ok, kind: 'other' as unknown as 'expense' })).toThrow(
    'Choose bill or income'
  )
})

test('two bills with one name are told apart by their day', () => {
  const rows = [
    row('2026-05-01', -800, 'interac e transfer out to landlord', 'chq'),
    row('2026-05-16', -800, 'interac e transfer out to landlord', 'chq'),
  ]
  const streams = [1, 16].map((dayOfMonth) => ({
    ...manualStreamDraft({ name: 'Landlord', amount: 800, kind: 'expense', dayOfMonth }),
    amount: -800,
  }))
  const due = dueThisMonth(streams, rows, today)
  expect(due.map((d) => [d.stream.dayOfMonth, d.paid])).toEqual([
    [1, true],
    [16, true],
  ])
  expect(dueThisMonth(streams, rows.slice(0, 1), today).map((d) => d.paid)).toEqual([true, false])
})

test('candidateCovered: a renamed stream still covers its detected bank text', () => {
  const longKey = normaliseName('Interac e-Transfer® Out to Landlord: Rent for the month')
  const renamed = { merchantKey: normaliseName('Landlord'), accountId: 'chq' }
  expect(candidateCovered({ merchantKey: longKey, accountId: 'chq' }, [renamed])).toBe(true)
  // Same name on another account does not cover it.
  expect(candidateCovered({ merchantKey: longKey, accountId: 'sav' }, [renamed])).toBe(false)
  // A stream with no account covers any account.
  expect(
    candidateCovered({ merchantKey: longKey, accountId: 'sav' }, [
      { merchantKey: 'landlord', accountId: null },
    ])
  ).toBe(true)
  // Exact key still covers; a substring that is not whole words does not.
  expect(
    candidateCovered({ merchantKey: 'bell', accountId: 'a1' }, [
      { merchantKey: 'bell', accountId: 'a1' },
    ])
  ).toBe(true)
  expect(
    candidateCovered({ merchantKey: 'bellwether', accountId: 'a1' }, [
      { merchantKey: 'bell', accountId: 'a1' },
    ])
  ).toBe(false)
})

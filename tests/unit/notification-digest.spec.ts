import { test, expect } from '@playwright/test'
import {
  buildDigest,
  listNames,
  reviewMonth,
  type DigestInput,
  type NotificationToggles,
} from '../../lib/notifications/digest'

const day = (s: string) => new Date(`${s}T00:00:00Z`)
const ALL_ON: NotificationToggles = {
  notifyBills: true,
  notifyReconnect: true,
  notifyReview: true,
  notifyMonthReview: true,
}

/** A quiet day: nothing due, nothing broken, nothing to review. */
const base = (over: Partial<DigestInput> = {}): DigestInput => ({
  today: new Date('2026-05-14T14:00:00Z'),
  bills: [],
  plaidItems: [],
  needsReviewCount: 0,
  lastMonthReviewed: true,
  toggles: ALL_ON,
  log: [],
  ...over,
})

const bill = (name: string, amount: number, date: string, paid = false) => ({
  name,
  amount,
  expectedDate: day(date),
  paid,
})

test('a quiet day sends nothing', () => {
  expect(buildDigest(base())).toEqual([])
})

test('bills due tomorrow make one notification with names and total', () => {
  const out = buildDigest(
    base({
      bills: [
        bill('Acme Phone', -45.5, '2026-05-15'),
        bill('Streamly', -12.99, '2026-05-15'),
        bill('Paid Early Gym', -30, '2026-05-15', true),
        bill('Rent Co', -1500, '2026-05-20'),
        bill('Salary', 3000, '2026-05-15'),
      ],
    })
  )
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({
    kind: 'bills',
    key: 'bills:2026-05-15:2026-05-14',
    title: '2 bills are due tomorrow',
    body: 'Acme Phone and Streamly, $58.49 in total',
    url: '/recurring',
  })
})

test('more than three bills list three names and a count', () => {
  const names = ['A', 'B', 'C', 'D', 'E']
  const out = buildDigest(base({ bills: names.map((n) => bill(n, -10, '2026-05-15')) }))
  expect(out[0]!.title).toBe('5 bills are due tomorrow')
  expect(out[0]!.body).toBe('A, B, C and 2 more, $50.00 in total')
})

test('one bill reads in the singular', () => {
  const out = buildDigest(base({ bills: [bill('Acme Phone', -45, '2026-05-15')] }))
  expect(out[0]!.title).toBe('A bill is due tomorrow')
})

test('bills are not sent twice for the same day', () => {
  const out = buildDigest(
    base({
      bills: [bill('Acme Phone', -45, '2026-05-15')],
      log: [{ key: 'bills:2026-05-15:2026-05-14', sentAt: new Date('2026-05-14T14:00:05Z') }],
    })
  )
  expect(out).toEqual([])
})

test('a connection needing a login notifies once every three days', () => {
  const items = [
    { id: 'item-1', institutionName: 'Maple Bank', status: 'REAUTH_REQUIRED' },
    { id: 'item-2', institutionName: 'Fine Bank', status: 'ACTIVE' },
    { id: 'item-3', institutionName: null, status: 'REAUTH_REQUIRED' },
  ]
  const fresh = buildDigest(base({ plaidItems: items }))
  expect(fresh.map((n) => n.key)).toEqual([
    'reconnect:item-1:2026-05-14',
    'reconnect:item-3:2026-05-14',
  ])
  expect(fresh[0]!.title).toBe('Maple Bank needs you to log in again')
  expect(fresh[1]!.title).toBe('A bank needs you to log in again')

  // Sent two days ago: still quiet. Three days ago: due again.
  const twoDays = buildDigest(
    base({
      plaidItems: items,
      log: [{ key: 'reconnect:item-1:2026-05-12', sentAt: new Date('2026-05-12T14:00:00Z') }],
    })
  )
  expect(twoDays.map((n) => n.key)).toEqual(['reconnect:item-3:2026-05-14'])

  const threeDays = buildDigest(
    base({
      plaidItems: items,
      log: [{ key: 'reconnect:item-1:2026-05-11', sentAt: new Date('2026-05-11T14:00:00Z') }],
    })
  )
  expect(threeDays.map((n) => n.key)).toContain('reconnect:item-1:2026-05-14')
})

test('ERROR status is not a login prompt', () => {
  const out = buildDigest(
    base({ plaidItems: [{ id: 'i', institutionName: 'Maple Bank', status: 'ERROR' }] })
  )
  expect(out).toEqual([])
})

test('an older ERROR row with a login code is a login prompt, as Settings shows it', () => {
  const out = buildDigest(
    base({
      plaidItems: [
        {
          id: 'old',
          institutionName: 'Maple Bank',
          status: 'ERROR',
          errorCode: 'ITEM_LOGIN_REQUIRED',
        },
        { id: 'outage', institutionName: 'Fine Bank', status: 'ERROR', errorCode: 'INTERNAL' },
      ],
    })
  )
  expect(out.map((n) => n.key)).toEqual(['reconnect:old:2026-05-14'])
})

test('review queue sends at most once a day when there is one or more', () => {
  expect(buildDigest(base({ needsReviewCount: 0 }))).toEqual([])

  const one = buildDigest(base({ needsReviewCount: 1 }))
  expect(one[0]).toMatchObject({
    kind: 'review',
    title: '1 transaction to review',
    // Opens the month the count covers, not whatever the list defaults to.
    url: '/transactions?uncategorized=true&month=2026-05',
  })
  expect(reviewMonth(new Date('2026-05-31T23:59:00Z'))).toBe('2026-05')
  expect(buildDigest(base({ needsReviewCount: 7 }))[0]!.title).toBe('7 transactions to review')

  const sentToday = buildDigest(
    base({
      needsReviewCount: 7,
      log: [{ key: 'review:queue:2026-05-14', sentAt: new Date('2026-05-14T09:00:00Z') }],
    })
  )
  expect(sentToday).toEqual([])

  const sentYesterday = buildDigest(
    base({
      needsReviewCount: 7,
      log: [{ key: 'review:queue:2026-05-13', sentAt: new Date('2026-05-13T23:59:00Z') }],
    })
  )
  expect(sentYesterday).toHaveLength(1)
})

test('month review runs from the 1st to the 7th until reviewed, every two days', () => {
  const on = (date: string, over: Partial<DigestInput> = {}) =>
    buildDigest(base({ today: new Date(`${date}T14:00:00Z`), lastMonthReviewed: false, ...over }))

  const first = on('2026-06-01')
  expect(first).toHaveLength(1)
  expect(first[0]).toMatchObject({
    kind: 'month_review',
    key: 'month_review:2026-05:2026-06-01',
    title: 'May 2026 is ready to review',
    url: '/review/2026-05',
  })

  const sent = [
    { key: 'month_review:2026-05:2026-06-01', sentAt: new Date('2026-06-01T14:00:00Z') },
  ]
  expect(on('2026-06-02', { log: sent })).toEqual([])
  expect(on('2026-06-03', { log: sent })).toHaveLength(1)

  expect(on('2026-06-07')).toHaveLength(1)
  expect(on('2026-06-08')).toEqual([])
  expect(on('2026-06-03', { lastMonthReviewed: true })).toEqual([])
})

test('January asks about December of the year before', () => {
  const out = buildDigest(
    base({ today: new Date('2027-01-02T14:00:00Z'), lastMonthReviewed: false })
  )
  expect(out[0]).toMatchObject({ key: 'month_review:2026-12:2027-01-02', url: '/review/2026-12' })
})

test('bills due on the 1st are caught on the last day of the month', () => {
  const out = buildDigest(
    base({ today: new Date('2026-05-31T14:00:00Z'), bills: [bill('Rent Co', -1500, '2026-06-01')] })
  )
  expect(out[0]).toMatchObject({ kind: 'bills', key: 'bills:2026-06-01:2026-05-31' })
})

test('toggles turn each kind off', () => {
  const busy = base({
    today: new Date('2026-06-02T14:00:00Z'),
    bills: [bill('Acme Phone', -45, '2026-06-03')],
    plaidItems: [{ id: 'i', institutionName: 'Maple Bank', status: 'REAUTH_REQUIRED' }],
    needsReviewCount: 3,
    lastMonthReviewed: false,
  })
  expect(buildDigest(busy).map((n) => n.kind)).toEqual([
    'bills',
    'reconnect',
    'review',
    'month_review',
  ])
  const off = buildDigest({
    ...busy,
    toggles: {
      notifyBills: false,
      notifyReconnect: false,
      notifyReview: false,
      notifyMonthReview: false,
    },
  })
  expect(off).toEqual([])
  expect(
    buildDigest({ ...busy, toggles: { ...ALL_ON, notifyReview: false } }).map((n) => n.kind)
  ).toEqual(['bills', 'reconnect', 'month_review'])
})

test('listNames joins in plain English', () => {
  expect(listNames([])).toBe('')
  expect(listNames(['A'])).toBe('A')
  expect(listNames(['A', 'B'])).toBe('A and B')
  expect(listNames(['A', 'B', 'C'])).toBe('A, B and C')
  expect(listNames(['A', 'B', 'C', 'D'])).toBe('A, B, C and 1 more')
})

import { test, expect } from '@playwright/test'
import {
  addDays,
  dayInZone,
  splitSpent,
  weekWindow,
  weeklyAllowance,
} from '../../lib/finance/weekly-allowance'
import {
  buildBudgetMonth,
  categorySections,
  type BudgetCategoryInput,
  type BudgetGroupInput,
} from '../../lib/finance/budget'

const TORONTO = 'America/Toronto'

// Made-up figures throughout. November 2026 starts on a Sunday.

const input = (
  today: string,
  spentThisMonth: number,
  extra: { flexibleBudget?: number; flexibleRolloverIn?: number; spentThisWeek?: number } = {}
) => ({
  today,
  flexibleBudget: 900,
  flexibleRolloverIn: 0,
  spentThisMonth,
  spentThisWeek: 0,
  ...extra,
})

test('a mid-month week is the whole Monday–Sunday week', () => {
  const w = weekWindow('2026-11-18')
  expect(w).toMatchObject({
    month: '2026-11',
    weekStart: '2026-11-16',
    weekEnd: '2026-11-22',
    windowStart: '2026-11-16',
    windowEnd: '2026-11-22',
    resetsOn: '2026-11-23',
    daysInWindow: 7,
    daysLeftInMonth: 13,
    daysLeftInWeek: 5,
  })
})

test('the 1st of a 30-day month on a Monday: 7 × budget ÷ 30', () => {
  // June 2026 starts on a Monday and has 30 days.
  const a = weeklyAllowance(input('2026-06-01', 0))
  expect(a.daysLeftInMonth).toBe(30)
  expect(a.daysLeftInWeek).toBe(7)
  expect(a.perDay).toBe(30)
  expect(a.left).toBe(210)
  expect(a.over).toBe(false)
})

test('mid-month: what is left of the month, times the days left in the week', () => {
  // Wed 18 Nov: 13 days left in the month (18–30), 5 in the week (Wed–Sun).
  const a = weeklyAllowance(input('2026-11-18', 380, { spentThisWeek: 80 }))
  expect(a.status).toBe('ok')
  expect(a.flexibleAvailable).toBe(900)
  expect(a.spentThisMonth).toBe(380)
  expect(a.remainingThisMonth).toBe(520)
  expect(a.perDay).toBe(40)
  // 520 × 5 ÷ 13
  expect(a.left).toBe(200)
  // This week's spending is context only; it is inside spentThisMonth.
  expect(a.spentThisWeek).toBe(80)
})

test('rolling: spending today spreads over the rest of the month', () => {
  const before = weeklyAllowance(input('2026-11-18', 380))
  const after = weeklyAllowance(input('2026-11-18', 380 + 65))
  // 65 × 5 ÷ 13 = 25 comes off this week; the rest off the weeks after.
  expect(before.left - after.left).toBe(25)
  expect(after.perDay).toBe(35)
})

test('a refund goes back to the month, not only the week', () => {
  const plain = weeklyAllowance(input('2026-11-18', 380))
  const refunded = weeklyAllowance(input('2026-11-18', 380 - 130, { spentThisWeek: -130 }))
  expect(refunded.remainingThisMonth).toBe(650)
  // 130 × 5 ÷ 13 = 50 more this week, 10 more a day.
  expect(refunded.left - plain.left).toBe(50)
  expect(refunded.perDay - plain.perDay).toBe(10)
})

test('first partial week: only the days of this month count', () => {
  // Sunday 1 Nov: the week began Monday 26 Oct, so this week is the 1st alone.
  const a = weeklyAllowance(input('2026-11-01', 12.5))
  expect(a.weekStart).toBe('2026-10-26')
  expect(a.windowStart).toBe('2026-11-01')
  expect(a.windowEnd).toBe('2026-11-01')
  expect(a.daysInWindow).toBe(1)
  expect(a.daysLeftInMonth).toBe(30)
  expect(a.daysLeftInWeek).toBe(1)
  expect(a.resetsOn).toBe('2026-11-02')
  // 887.5 ÷ 30
  expect(a.perDay).toBe(29.58)
  expect(a.left).toBe(29.58)
})

test('the last week of the month gets all that remains', () => {
  // Mon 28 Dec: the week is cut at Thu 31 Dec, four days, all that is left of December.
  const a = weeklyAllowance(input('2026-12-28', 820))
  expect(a.windowEnd).toBe('2026-12-31')
  expect(a.daysLeftInWeek).toBe(4)
  expect(a.daysLeftInMonth).toBe(4)
  expect(a.left).toBe(80)

  const end = weeklyAllowance(input('2026-11-30', 820))
  expect(end.weekEnd).toBe('2026-12-06')
  expect(end.daysInWindow).toBe(1)
  expect(end.left).toBe(80)
  // Resets on the 1st, a Tuesday, not the next Monday.
  expect(end.resetsOn).toBe('2026-12-01')

  // The same week seen from December starts again on the 1st.
  const next = weekWindow('2026-12-02')
  expect(next).toMatchObject({
    month: '2026-12',
    weekStart: '2026-11-30',
    windowStart: '2026-12-01',
    windowEnd: '2026-12-06',
    daysInWindow: 6,
    daysLeftInMonth: 30,
    daysLeftInWeek: 5,
    resetsOn: '2026-12-07',
  })
})

test('a month ending on a Sunday and starting on a Monday lines up with the weeks', () => {
  const feb = weekWindow('2027-02-22')
  expect(feb.windowEnd).toBe('2027-02-28')
  expect(feb.daysLeftInMonth).toBe(7)
  expect(feb.daysLeftInWeek).toBe(7)
  expect(feb.resetsOn).toBe('2027-03-01')
  const mar = weekWindow('2027-03-01')
  expect(mar.windowStart).toBe('2027-03-01')
  expect(mar.daysInWindow).toBe(7)
  expect(mar.daysLeftInMonth).toBe(31)
})

test('over the month: left is the overspend and nothing is left per day', () => {
  const a = weeklyAllowance(input('2026-11-18', 640, { flexibleBudget: 500 }))
  expect(a.remainingThisMonth).toBe(-140)
  expect(a.over).toBe(true)
  expect(a.left).toBe(-140)
  expect(a.perDay).toBe(0)
})

test('spending exactly the budget is not over', () => {
  const a = weeklyAllowance(input('2026-11-18', 900))
  expect(a.remainingThisMonth).toBe(0)
  expect(a.over).toBe(false)
  expect(a.left).toBe(0)
  expect(a.perDay).toBe(0)
})

test('no flexible budget: status no-budget and zero figures', () => {
  const a = weeklyAllowance(
    input('2026-11-18', 10, { flexibleBudget: 0, flexibleRolloverIn: 40, spentThisWeek: 5 })
  )
  expect(a.status).toBe('no-budget')
  expect(a.remainingThisMonth).toBe(0)
  expect(a.left).toBe(0)
  expect(a.over).toBe(false)
  expect(a.perDay).toBe(0)
  expect(a.resetsOn).toBe('2026-11-23')
})

test('rollover in adds to what is available; a negative carry takes from it', () => {
  const plus = weeklyAllowance(input('2026-11-18', 380, { flexibleRolloverIn: 130 }))
  expect(plus.flexibleAvailable).toBe(1030)
  // 650 × 5 ÷ 13
  expect(plus.left).toBe(250)

  const minus = weeklyAllowance(input('2026-11-18', 380, { flexibleRolloverIn: -130 }))
  expect(minus.flexibleAvailable).toBe(770)
  // 390 × 5 ÷ 13
  expect(minus.left).toBe(150)
})

test('splitSpent: signed rows, refunds reduce spending, month and today bound it', () => {
  const w = weekWindow('2026-11-18')
  const s = splitSpent(
    [
      { date: '2026-10-31', amount: -999 }, // last month
      { date: '2026-11-02', amount: -120 },
      { date: '2026-11-15', amount: -80.4 },
      { date: '2026-11-15', amount: 20.4 }, // refund before the week
      { date: '2026-11-16', amount: -60 },
      { date: '2026-11-18', amount: -45.5 }, // today, pending or posted alike
      { date: '2026-11-17', amount: 15.5 }, // refund this week
      { date: '2026-11-19', amount: -500 }, // after today
    ],
    w
  )
  expect(s.spentThisMonth).toBe(270)
  expect(s.spentThisWeek).toBe(90)
})

test('dayInZone reads the calendar day in Toronto, not UTC', () => {
  // 03:00 UTC is 22:00 the evening before in Toronto (EST).
  expect(dayInZone(new Date('2026-11-19T03:00:00Z'), TORONTO)).toBe('2026-11-18')
  expect(dayInZone(new Date('2026-11-19T12:00:00Z'), TORONTO)).toBe('2026-11-19')
  // Summer time, UTC−4.
  expect(dayInZone(new Date('2026-07-01T03:59:00Z'), TORONTO)).toBe('2026-06-30')
  expect(dayInZone(new Date('2026-07-01T04:00:00Z'), TORONTO)).toBe('2026-07-01')
})

test('addDays crosses months and years', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
})

test('weekWindow refuses a malformed day', () => {
  expect(() => weekWindow('2026-11')).toThrow()
  expect(() => weekWindow('not-a-day')).toThrow()
})

test('categorySections matches the Budget screen: only flexible lines count', () => {
  const groups: BudgetGroupInput[] = [
    { id: 'g-food', name: 'Food', type: 'PERSONAL', budgetLevel: 'GROUP', sortOrder: 1 },
    { id: 'g-home', name: 'Home', type: 'FIXED', budgetLevel: 'CATEGORY', sortOrder: 0 },
  ]
  const cat = (
    c: Partial<BudgetCategoryInput> & Pick<BudgetCategoryInput, 'id' | 'type'>
  ): BudgetCategoryInput => ({
    name: c.id,
    groupId: null,
    variability: null,
    rollover: false,
    excludeFromBudget: false,
    sortOrder: 0,
    ...c,
  })
  const categories = [
    cat({ id: 'groceries', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
    // Counts with its group's line, which is flexible.
    cat({
      id: 'snacks',
      type: 'PERSONAL',
      groupId: 'g-food',
      variability: 'NON_MONTHLY',
      sortOrder: 1,
    }),
    cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
    cat({ id: 'gifts', type: 'PERSONAL', variability: 'NON_MONTHLY' }),
    cat({ id: 'fun', type: 'PERSONAL' }), // no variability: flexible
    cat({ id: 'salary', type: 'INCOME' }),
    cat({ id: 'move', type: 'TRANSFER' }),
    cat({ id: 'etf', type: 'INVESTMENT' }),
    cat({ id: 'reimbursed', type: 'PERSONAL', excludeFromBudget: true }),
  ]
  const map = categorySections(groups, categories)
  const flexible = [...map].filter(([, s]) => s === 'FLEXIBLE').map(([id]) => id)
  expect(flexible.sort()).toEqual(['fun', 'groceries', 'snacks'])
  expect(map.get('rent')).toBe('FIXED')
  expect(map.get('gifts')).toBe('NON_MONTHLY')
  expect(map.get('salary')).toBe('INCOME')
  expect(map.has('move')).toBe(false)
  expect(map.has('etf')).toBe(false)
  expect(map.has('reimbursed')).toBe(false)

  // The same categories' actuals make up the Budget screen's flexible actual.
  const actuals = [
    { categoryId: 'groceries', amount: -200 },
    { categoryId: 'snacks', amount: -30 },
    { categoryId: 'fun', amount: -45 },
    { categoryId: 'rent', amount: -1000 },
    { categoryId: 'gifts', amount: -70 },
    { categoryId: 'move', amount: -500 },
  ]
  const month = buildBudgetMonth({
    month: '2026-11',
    groups,
    categories,
    budgets: [{ month: '2026-11', groupId: 'g-food', amount: 400 }],
    actuals,
    priorMonths: [],
  })
  const flexActual = month.sections.find((s) => s.key === 'FLEXIBLE')!.totals.actual
  const fromMap = -actuals
    .filter((a) => map.get(a.categoryId) === 'FLEXIBLE')
    .reduce((s, a) => s + a.amount, 0)
  expect(fromMap).toBe(flexActual)
  expect(flexActual).toBe(275)
})

test('weekWindow refuses a day that is not on the calendar', () => {
  expect(() => weekWindow('2026-02-30')).toThrow('Invalid day')
  expect(() => weekWindow('2026-13-01')).toThrow('Invalid day')
})

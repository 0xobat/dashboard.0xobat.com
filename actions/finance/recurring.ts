'use server'

import { readTimeZone } from '@/lib/finance/user-settings'
import { Prisma } from '@prisma/client'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { recordAudit } from '@/lib/finance/audit'
import { addMonths, monthOf } from '@/lib/finance/budget'
import {
  candidateCovered,
  detectStreams,
  manualStreamDraft,
  streamAmountInBase,
  streamNameUpdate,
  type RecurringRow,
} from '@/lib/finance/recurring'
import { BASE_CURRENCY, convertWithRates, rateToBase } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import {
  DAY,
  iso,
  loadRecurringMonth,
  loadRows,
  monthStart,
  nameMaps,
  type RecurringMonth,
} from '@/lib/finance/recurring-month'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import { getCurrentUserId } from './auth'

export type { RecurringItem, RecurringMonth } from '@/lib/finance/recurring-month'

export interface RecurringSuggestion {
  merchantKey: string
  accountId: string
  accountName: string | null
  name: string
  /** Signed, in BASE_CURRENCY. */
  amount: number
  dayOfMonth: number
  months: number
  lastDate: string
}

const SUGGESTION_MONTHS = 6

/** Active monthly streams for a month, each marked Paid or Due. */
export async function getRecurring(month: string): Promise<RecurringMonth> {
  const userId = await getCurrentUserId()
  return loadRecurringMonth(userId, month)
}

/** Detected monthly streams over the last six months that no stored stream covers. */
async function detectNew(userId: string) {
  // Today in the user's time zone as a plain date, the way transactions carry theirs.
  const today = new Date(`${dayInZone(new Date(), await readTimeZone(userId))}T00:00:00.000Z`)
  const from = monthStart(addMonths(monthOf(today), -(SUGGESTION_MONTHS - 1)))
  const [rows, existing] = await Promise.all([
    loadRows(userId, from, new Date(today.getTime() + DAY)),
    prisma.recurringStream.findMany({
      where: { userId },
      select: { merchantKey: true, accountId: true },
    }),
  ])

  const candidates = detectStreams(rows as RecurringRow[], today).filter(
    (c) => !candidateCovered(c, existing)
  )

  // The latest raw row for each candidate names it and gives its category.
  const latest = new Map<string, (typeof rows)[number]>()
  for (const r of rows) latest.set(`${r.merchantKey}\u0000${r.accountId}`, r)

  return candidates.map((c) => ({
    candidate: c,
    row: latest.get(`${c.merchantKey}\u0000${c.accountId}`),
  }))
}

export async function getSuggestions(): Promise<RecurringSuggestion[]> {
  const userId = await getCurrentUserId()
  const [found, names] = await Promise.all([detectNew(userId), nameMaps(userId)])
  return found.map(({ candidate: c, row }) => ({
    merchantKey: c.merchantKey,
    accountId: c.accountId,
    accountName: names.account.get(c.accountId) ?? null,
    name: (row?.description ?? c.merchantKey).slice(0, 100),
    amount: streamAmountInBase(c, names.toBase),
    dayOfMonth: c.dayOfMonth,
    months: c.months,
    lastDate: iso(c.lastDate),
  }))
}

/** What the audit log keeps of a recurring payment. */
const STREAM_SELECT = {
  id: true,
  name: true,
  merchantKey: true,
  accountId: true,
  categoryId: true,
  amount: true,
  dayOfMonth: true,
  status: true,
} as const

/** Creates a stream and its audit row together. */
async function addStream(
  userId: string,
  tool: string,
  data: Omit<Prisma.RecurringStreamUncheckedCreateInput, 'userId'>
) {
  await prisma.$transaction(async (tx) => {
    const stream = await tx.recurringStream.create({
      data: { ...data, userId },
      select: STREAM_SELECT,
    })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool,
      entityType: 'recurring_stream',
      entityId: stream.id,
      after: stream,
    })
  })
  done()
}

/** Changes a stream and records what it was, together. */
async function changeStream(
  userId: string,
  id: string,
  tool: string,
  data: Prisma.RecurringStreamUncheckedUpdateInput
) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.recurringStream.findFirst({
      where: { id, userId },
      select: STREAM_SELECT,
    })
    if (!before) throw new Error('Stream not found')
    const after = await tx.recurringStream.update({
      where: { id, userId },
      data,
      select: STREAM_SELECT,
    })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool,
      entityType: 'recurring_stream',
      entityId: id,
      before,
      after,
    })
  })
  done()
}

function done() {
  revalidatePath('/recurring')
  revalidatePath('/')
}

async function storeSuggestion(
  merchantKey: string,
  accountId: string,
  status: 'ACTIVE' | 'IGNORED'
) {
  if (typeof merchantKey !== 'string' || typeof accountId !== 'string') {
    throw new Error('Invalid suggestion')
  }
  const userId = await getCurrentUserId()
  // Re-run detection so nothing the client sends is trusted beyond the key.
  const match = (await detectNew(userId)).find(
    ({ candidate: c }) => c.merchantKey === merchantKey && c.accountId === accountId
  )
  if (!match) throw new Error('That suggestion is no longer available')
  const { candidate: c, row } = match

  await addStream(userId, status === 'ACTIVE' ? 'accept_recurring' : 'ignore_recurring', {
    name: (row?.description ?? c.merchantKey).slice(0, 100),
    merchantKey: c.merchantKey.slice(0, 255),
    accountId: c.accountId,
    categoryId: row?.categoryId ?? null,
    amount: new Prisma.Decimal(c.amount),
    frequency: 'MONTHLY',
    dayOfMonth: c.dayOfMonth,
    lastDate: c.lastDate,
    status,
    source: 'detected',
  })
}

/** Store a detected stream as active. */
export async function acceptSuggestion(merchantKey: string, accountId: string) {
  await storeSuggestion(merchantKey, accountId, 'ACTIVE')
}

/**
 * Ignore a stored stream (by id), or a suggestion (by merchant and account) so
 * the detector stops proposing it.
 */
export async function ignoreStream(
  target: { id: string } | { merchantKey: string; accountId: string }
) {
  if ('id' in target) {
    if (typeof target.id !== 'string') throw new Error('Invalid stream')
    const userId = await getCurrentUserId()
    await changeStream(userId, target.id, 'ignore_recurring', { status: 'IGNORED' })
    return
  }
  await storeSuggestion(target.merchantKey, target.accountId, 'IGNORED')
}

export interface NewStream {
  name: string
  /** Positive, in BASE_CURRENCY; `kind` gives the sign. */
  amount: number
  kind: 'expense' | 'income'
  dayOfMonth: number
  categoryId?: string | null
}

/**
 * Add a monthly bill or income by hand, on any account. Two may share a name
 * when their days differ: with no account, the (user, key, account) unique key
 * never clashes (Postgres treats NULL accounts as distinct), so the same name
 * on the same day is refused here instead.
 */
export async function createStream(input: NewStream) {
  if (!input || typeof input !== 'object') throw new Error('Invalid stream')
  const draft = manualStreamDraft(input)
  const userId = await getCurrentUserId()

  if (draft.categoryId !== null) {
    if (typeof draft.categoryId !== 'string') throw new Error('Invalid category')
    const owned = await prisma.category.count({ where: { id: draft.categoryId, userId } })
    if (!owned) throw new Error('Category not found')
  }
  const twin = await prisma.recurringStream.count({
    where: {
      userId,
      merchantKey: draft.merchantKey,
      accountId: null,
      dayOfMonth: draft.dayOfMonth,
      status: 'ACTIVE',
    },
  })
  if (twin) throw new Error('You already track a payment with that name on that day')

  await addStream(userId, 'create_recurring', {
    ...draft,
    amount: new Prisma.Decimal(draft.amount),
  })
}

export interface StreamUpdate {
  name?: string
  /** Signed: money out negative. In BASE_CURRENCY, as the screen shows it. */
  amount?: number
  categoryId?: string | null
  dayOfMonth?: number | null
}

export async function updateStream(id: string, input: StreamUpdate) {
  if (typeof id !== 'string' || !input || typeof input !== 'object') {
    throw new Error('Invalid stream')
  }
  const userId = await getCurrentUserId()
  const data: Prisma.RecurringStreamUncheckedUpdateInput = {}

  const stream = await prisma.recurringStream.findFirst({
    where: { id, userId },
    select: { name: true, accountId: true },
  })
  if (!stream) throw new Error('Stream not found')

  if (input.name !== undefined) {
    // A new name also changes what payments it matches.
    Object.assign(data, streamNameUpdate(stream.name, input.name))
  }
  if (input.amount !== undefined) {
    const amount = Number(input.amount)
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) >= 1e10) {
      throw new Error('Enter an amount other than $0')
    }
    // Stored in the account's own currency, which payment matching compares.
    const account = stream.accountId
      ? await prisma.account.findFirst({
          where: { id: stream.accountId, userId },
          select: { currency: true },
        })
      : null
    const currency = account?.currency ?? BASE_CURRENCY
    const rates = await getExchangeRates()
    if (rateToBase(rates, currency) === null) {
      throw new Error(`No exchange rate for ${currency} yet. Try again later`)
    }
    const native = convertWithRates(amount, BASE_CURRENCY, currency, rates)
    data.amount = new Prisma.Decimal(Math.round(native * 100) / 100)
  }
  if (input.dayOfMonth !== undefined) {
    const day = input.dayOfMonth
    if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= 31)) {
      throw new Error('Pick a day from 1 to 31')
    }
    data.dayOfMonth = day
  }
  if (input.categoryId !== undefined) {
    if (input.categoryId !== null) {
      if (typeof input.categoryId !== 'string') throw new Error('Invalid category')
      const owned = await prisma.category.count({ where: { id: input.categoryId, userId } })
      if (!owned) throw new Error('Category not found')
    }
    data.categoryId = input.categoryId
  }

  try {
    await changeStream(userId, id, 'update_recurring', data)
  } catch (e) {
    if (isUniqueClash(e)) {
      throw new Error('Another recurring payment on this account already has that name')
    }
    throw e
  }
}

/** A write that would break the (user, merchant key, account) unique key. */
function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
}

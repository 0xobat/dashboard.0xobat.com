import { prisma } from '@/lib/prisma'
import { isMissingRelation } from '@/lib/db-guards'
import { BASE_CURRENCY, type FxRates, type FxStatus, type MonthRate } from '@/lib/finance/currency'
import { monthInZone } from '@/lib/finance/snapshot-months'

/**
 * Exchange rates to CAD from the Bank of Canada's Valet API (free, no key),
 * one stored row per currency per month (fx_rates). A past month holds the
 * rate of its last business day; this month holds the latest. The daily cron
 * tops them up; a read does too when a currency has no rates yet, a month has
 * just ended or the cron has missed days. With the service down the stored
 * rates stand and fxStatus calls them stale. No rate is ever made up.
 */

const VALET_URL = 'https://www.bankofcanada.ca/valet/observations'
/** The Bank's daily series start in January 2017. */
const FIRST_DAY = '2017-01-01'
const TIMEOUT_MS = 8_000
/** The cron runs daily, so rates not confirmed for two days mean it failed. */
const STALE_MS = 2 * 24 * 60 * 60 * 1000
/**
 * The Bank of Canada's own zone (Ottawa). Rates are shared by every user, so
 * "the month has turned" is read where the Bank publishes, not in a user's zone.
 */
const BANK_TIME_ZONE = 'America/Toronto'
/** How long a read waits before it asks a failing service again. */
const RETRY_MS = 15 * 60 * 1000

export interface Observation {
  /** YYYY-MM-DD */
  day: string
  /** CAD for one unit. */
  rate: number
}

interface FxRow {
  currency: string
  month: string
  rate: unknown
  rateDate: Date
  fetchedAt: Date
}

/** A currency's daily rates since `start`, oldest first. Throws unless the response holds some. */
export async function fetchObservations(currency: string, start: string): Promise<Observation[]> {
  const series = `FX${currency}${BASE_CURRENCY}`
  const res = await fetch(
    `${VALET_URL}/${encodeURIComponent(series)}/json?start_date=${encodeURIComponent(start)}`,
    { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) }
  )
  if (!res.ok) throw new Error(`Bank of Canada answered ${res.status} for ${currency}`)
  const body = (await res.json()) as { observations?: unknown } | null
  const list = Array.isArray(body?.observations) ? body.observations : []
  const out: Observation[] = []
  for (const item of list as (Record<string, unknown> | null)[]) {
    const day = item?.d
    const value = (item?.[series] as { v?: unknown } | undefined)?.v
    const rate = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    if (!Number.isFinite(rate) || rate <= 0) continue
    out.push({ day, rate })
  }
  if (out.length === 0) throw new Error(`Bank of Canada sent no ${currency} rates`)
  return out.sort((a, b) => a.day.localeCompare(b.day))
}

/** The last observation of each month, oldest month first. */
export function monthRows(
  observations: readonly Observation[]
): (MonthRate & { rateDate: string })[] {
  const byMonth = new Map<string, Observation>()
  for (const o of observations) byMonth.set(o.day.slice(0, 7), o)
  return [...byMonth].map(([month, o]) => ({ month, rate: o.rate, rateDate: o.day }))
}

/** Currencies other than BASE_CURRENCY that any account uses. */
async function currenciesInUse(): Promise<string[]> {
  const rows = await prisma.account.findMany({
    where: { currency: { not: BASE_CURRENCY } },
    distinct: ['currency'],
    select: { currency: true },
  })
  return [...new Set(rows.map((r) => r.currency))].sort()
}

function storedRows(currencies: string[]): Promise<FxRow[]> {
  return prisma.fxRate.findMany({
    where: { currency: { in: currencies } },
    orderBy: { month: 'asc' },
  })
}

const latestOf = (rows: readonly FxRow[], currency: string): FxRow | undefined =>
  rows.filter((r) => r.currency === currency).at(-1)

export interface FxTopUp {
  updated: string[]
  failed: string[]
}

/**
 * Fetches each currency from the first day of its latest stored month, so a
 * month that has ended is settled at its last business day, or from the start
 * of the series when it has none. One currency failing leaves the others.
 */
async function topUp(currencies: string[], rows: readonly FxRow[], now: Date): Promise<FxTopUp> {
  const result: FxTopUp = { updated: [], failed: [] }
  for (const currency of currencies) {
    const latest = latestOf(rows, currency)
    try {
      const months = monthRows(
        await fetchObservations(currency, latest ? `${latest.month}-01` : FIRST_DAY)
      )
      await prisma.$transaction(
        months.map(({ month, rate, rateDate }) => {
          const data = { rate, rateDate: new Date(`${rateDate}T00:00:00Z`), fetchedAt: now }
          return prisma.fxRate.upsert({
            where: { currency_month: { currency, month } },
            create: { currency, month, ...data },
            update: data,
          })
        })
      )
      result.updated.push(currency)
    } catch (error) {
      console.error(
        `Exchange rates for ${currency} not updated:`,
        error instanceof Error ? error.message : error
      )
      result.failed.push(currency)
    }
  }
  return result
}

/** The daily cron's top-up, backfilling a currency seen for the first time. Never throws. */
export async function topUpFxRates(now = new Date()): Promise<FxTopUp> {
  try {
    const currencies = await currenciesInUse()
    if (currencies.length === 0) return { updated: [], failed: [] }
    return await topUp(currencies, await storedRows(currencies), now)
  } catch (error) {
    console.error('Exchange rates not updated:', error instanceof Error ? error.message : error)
    return { updated: [], failed: ['all'] }
  }
}

/** Each currency's latest rate day, and whether the rates have gone unconfirmed. */
export function fxStatus(rows: readonly FxRow[], currencies: string[], now: Date): FxStatus[] {
  return currencies.map((currency) => {
    const latest = latestOf(rows, currency)
    return {
      currency,
      rateDate: latest ? latest.rateDate.toISOString().slice(0, 10) : null,
      stale: !latest || now.getTime() - latest.fetchedAt.getTime() > STALE_MS,
    }
  })
}

/** When a read last asked the service per currency, so a failing one is not asked by every loader. */
const attempts = new Map<string, number>()

/** For the unit specs. */
export function resetFxAttempts(): void {
  attempts.clear()
}

function dueForTopUp(rows: readonly FxRow[], currency: string, now: Date): boolean {
  if (now.getTime() - (attempts.get(currency) ?? -Infinity) < RETRY_MS) return false
  const latest = latestOf(rows, currency)
  return (
    !latest ||
    now.getTime() - latest.fetchedAt.getTime() > STALE_MS ||
    // The month has turned since: the one that ended may lack its last day.
    monthInZone(latest.fetchedAt, BANK_TIME_ZONE) < monthInZone(now, BANK_TIME_ZONE)
  )
}

export interface LoadedFx {
  rates: FxRates
  status: FxStatus[]
}

async function read(now: Date): Promise<LoadedFx> {
  const currencies = await currenciesInUse()
  if (currencies.length === 0) return { rates: {}, status: [] }
  let rows: FxRow[]
  try {
    rows = await storedRows(currencies)
  } catch (error) {
    // Deployed before its migration ran: no rates yet, and the notices say so.
    if (!isMissingRelation(error)) throw error
    console.error('The fx_rates table is missing')
    return { rates: {}, status: fxStatus([], currencies, now) }
  }
  const due = currencies.filter((c) => dueForTopUp(rows, c, now))
  if (due.length > 0) {
    for (const c of due) attempts.set(c, now.getTime())
    const { updated } = await topUp(due, rows, now)
    if (updated.length > 0) rows = await storedRows(currencies)
  }
  const rates: Record<string, MonthRate[]> = {}
  for (const r of rows) (rates[r.currency] ??= []).push({ month: r.month, rate: Number(r.rate) })
  return { rates, status: fxStatus(rows, currencies, now) }
}

let inFlight: Promise<LoadedFx> | null = null

/** The stored rates and how fresh they are. Loaders that ask at once share one read. */
export function loadFx(now = new Date()): Promise<LoadedFx> {
  inFlight ??= read(now).finally(() => {
    inFlight = null
  })
  return inFlight
}

/** Rates for converting amounts (rateToBase, convertWithRates, baseAmountConverter). */
export async function getExchangeRates(now = new Date()): Promise<FxRates> {
  return (await loadFx(now)).rates
}

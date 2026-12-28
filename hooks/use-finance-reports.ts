'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useQuery } from '@tanstack/react-query'
import { getCashflowSummary, getCategoryBreakdown, getSavingsRate } from '@/actions/finance'
import { monthInZone } from '@/lib/finance/snapshot-months'

/**
 * Query cashflow summary for a month
 */
export function useCashflowSummary(month: string) {
  return useQuery({
    queryKey: ['cashflow-summary', month],
    queryFn: () => getCashflowSummary(month),
    enabled: !!month,
  })
}

/**
 * Query category breakdown for a month
 */
export function useCategoryBreakdown(month: string) {
  return useQuery({
    queryKey: ['category-breakdown', month],
    queryFn: () => getCategoryBreakdown(month),
    enabled: !!month,
  })
}

/**
 * Get current month string in YYYY-MM format, in the user's time zone as the server reads it
 */
export function getCurrentMonth(timeZone: string): string {
  return monthInZone(new Date(), timeZone)
}

/** This month (YYYY-MM) in the user's time zone. */
export function useCurrentMonth(): string {
  return getCurrentMonth(useTimeZone())
}

/**
 * Get previous month string in YYYY-MM format
 */
export function getPreviousMonth(current: string): string {
  const parts = current.split('-').map(Number)
  const year = parts[0] ?? 0
  const month = parts[1] ?? 1
  if (month === 1) {
    return `${year - 1}-12`
  }
  return `${year}-${String(month - 1).padStart(2, '0')}`
}

/**
 * Get next month string in YYYY-MM format
 */
export function getNextMonth(current: string): string {
  const parts = current.split('-').map(Number)
  const year = parts[0] ?? 0
  const month = parts[1] ?? 1
  if (month === 12) {
    return `${year + 1}-01`
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

/** Trailing savings rate across complete ledger months — never month-to-date. */
export function useSavingsRate() {
  return useQuery({
    queryKey: ['savings-rate'],
    queryFn: () => getSavingsRate(),
  })
}

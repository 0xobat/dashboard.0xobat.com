'use server'

import { getCurrentUserId } from './auth'
import {
  assertReviewable,
  listReviewMonthsFor,
  loadMonthlyReview,
  markReviewed,
  previewFigures,
  reopenReview,
  reviewNoticeFor,
  type MonthlyReviewView,
  type ReviewMonthRow,
  type ReviewNotice,
} from '@/lib/finance/review'
import type { ReviewFigures } from '@/lib/finance/monthly-review'
import { MonthCloseBlockedError, type Blocker } from '@/lib/finance/month-close'
import { loadMonthClose, type MonthClose } from '@/lib/finance/month-close-load'

export type { MonthlyReviewView, ReviewMonthRow, ReviewNotice } from '@/lib/finance/review'
export type { MonthClose } from '@/lib/finance/month-close-load'

/**
 * Monthly review actions. Each delegates to lib/finance/review.ts — one
 * implementation, shared with the finance API.
 */

/** Finished months from 2025-01, newest first, with their review status. */
export async function listReviewMonths(): Promise<ReviewMonthRow[]> {
  return listReviewMonthsFor(await getCurrentUserId())
}

/** A month's review: the saved figures when reviewed, otherwise computed now. */
export async function getMonthlyReview(month: string): Promise<MonthlyReviewView> {
  return loadMonthlyReview(await getCurrentUserId(), month)
}

/** Figures computed from today's data as closing would save them, not saved. */
export async function recalculateMonthlyReview(month: string): Promise<ReviewFigures> {
  const userId = await getCurrentUserId()
  await assertReviewable(userId, month)
  return previewFigures(userId, month)
}

/**
 * What blocks a month's close, and each account's month-end balance: the
 * Balances step. The same reader markReviewed uses.
 */
export async function getMonthClose(month: string): Promise<MonthClose> {
  const userId = await getCurrentUserId()
  await assertReviewable(userId, month)
  return loadMonthClose(userId, month)
}

/**
 * Mark a month reviewed with its notes. Figures are computed on the server:
 * kept from the saved review unless `recalculate` is set or none are saved.
 * While anything blocks the close, nothing is saved and the blockers come
 * back as the result (a thrown error's message does not reach the browser).
 */
export async function markMonthReviewed(
  month: string,
  notes: string,
  options: { recalculate?: boolean } = {}
): Promise<{ ok: true; month: string; reviewedAt: string } | { ok: false; blockers: Blocker[] }> {
  try {
    const { reviewedAt } = await markReviewed(
      await getCurrentUserId(),
      month,
      notes,
      options,
      'web'
    )
    return { ok: true, month, reviewedAt }
  } catch (error) {
    if (error instanceof MonthCloseBlockedError) return { ok: false, blockers: error.blockers }
    throw error
  }
}

/**
 * Reopen a reviewed month. Its notes and saved figures stay, but it counts as
 * not reviewed again, which also unlocks its month-end balances.
 */
export async function reopenMonthReview(month: string): Promise<{ month: string }> {
  return reopenReview(await getCurrentUserId(), month, 'web')
}

/** Home notice: last month when it has not been reviewed, else null. */
export async function getReviewNotice(): Promise<ReviewNotice | null> {
  return reviewNoticeFor(await getCurrentUserId())
}

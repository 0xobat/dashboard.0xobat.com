import { NextResponse } from 'next/server'
import { z } from 'zod'

import { badRequest, financeErrorResponse, guardFinanceRequest } from '@/lib/finance/api-auth'
import {
  listCategories,
  listCategoryGroups,
  resolveFinanceUserId,
  toCategoryRow,
} from '@/lib/finance/queries'

import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { CategoryCreateBody } from '@/lib/finance/api-schemas'
import { createCategory } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/** Takes no parameters — strict, so passing one says so instead of being ignored. */
const Query = z.object({}).strict()

/**
 * GET /api/finance/categories — read (list_categories). Active groups and
 * categories with their budget settings; each category's groupId names its group.
 *
 * The discovery endpoint for the two write tools. `recategorize_transaction`
 * and `create_categorization_rule` both take a categoryId and reject an unknown
 * one with 400 CATEGORY_NOT_FOUND. `GET /api/finance/spending` lists only
 * categories with spend in the period, so without this route an agent asked to
 * "recategorise this as Other Income" could only guess an id, get a 400, and
 * fall back to asking the user for it.
 */
export async function GET(request: Request) {
  const denied = guardFinanceRequest(request, 'ro')
  if (denied) return denied

  const params = Object.fromEntries(new URL(request.url).searchParams)
  const parsed = Query.safeParse(params)
  if (!parsed.success) return badRequest(parsed.error)

  try {
    const userId = await resolveFinanceUserId()
    const [rows, groups] = await Promise.all([listCategories(userId), listCategoryGroups(userId)])
    const categories = rows.map(toCategoryRow)
    return NextResponse.json({ groups, categories, count: categories.length })
  } catch (error) {
    return financeErrorResponse('Categories', error)
  }
}

/** POST /api/finance/categories — write, RW key (create_category). */
export async function POST(request: Request) {
  return financeWrite(request, 'Create category', CategoryCreateBody, async (ctx) => {
    const out = await createCategory(ctx.userId, ctx.body, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId, 201) : writeFailure(out)
  })
}

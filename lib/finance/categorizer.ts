import { prisma } from '@/lib/prisma'
import { generateText } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { financeConfig } from '@/lib/config'
import { ParsedTransaction } from '@/types/finance'
import { Prisma } from '@prisma/client'
import { firstMatchingRule } from '@/lib/import/rules'
import {
  activeCategoryByName,
  buildCategoryReference,
  categorizationHints,
  usableRules,
  type ResolvableCategory,
} from '@/lib/finance/category-resolve'

interface AICategorizationResult {
  categoryId: string
  categoryName: string
  confidence: number
}

/** One "no answer" per row, so the rows stay uncategorised and reach the review queue. */
const noAnswers = (count: number): AICategorizationResult[] =>
  Array.from({ length: count }, () => ({ categoryId: '', categoryName: '', confidence: 0 }))

/** A row to categorise; `accountId` lets account-specific rules apply. */
export type RuleInput = ParsedTransaction & { accountId?: string }

/**
 * Apply user's categorization rules to transactions, highest priority first,
 * with the same matcher the importer uses (`matchRule`): field, match type,
 * amount condition and account all apply, and text compares normalised. Rules
 * whose category is inactive are skipped (usableRules), as in the import pipeline.
 */
export async function applyCategorizationRules<T extends RuleInput>(
  transactions: T[],
  userId: string
): Promise<T[]> {
  const loaded = await prisma.categorizationRule.findMany({
    where: { userId, isActive: true },
    include: { category: true },
    orderBy: { priority: 'desc' },
  })
  const rules = usableRules(
    loaded,
    loaded.map((r) => r.category)
  )

  return transactions.map((t) => {
    // Skip already categorized or transfer transactions
    if (t.suggestedCategoryId || t.isTransfer) {
      return t
    }

    const rule = firstMatchingRule(rules, {
      accountId: t.accountId ?? '',
      amount: new Prisma.Decimal(String(t.amount)),
      description: t.description,
      originalDescription: t.originalDescription,
    })
    if (!rule) return t
    return {
      ...t,
      suggestedCategoryId: rule.categoryId,
      suggestedCategoryName: rule.category.name,
      matchedRule: rule.pattern,
    }
  })
}

/**
 * Use AI to categorize transactions that don't match any rules
 * Batches transactions for efficiency
 */
export async function categorizeWithAI(
  transactions: ParsedTransaction[],
  userId: string
): Promise<AICategorizationResult[]> {
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn('OPENROUTER_API_KEY not set, skipping AI categorization')
    return noAnswers(transactions.length)
  }

  // Hidden categories included: the prompt lists only active ones and the
  // response resolves only to active ones (category-resolve).
  const categories = await prisma.category.findMany({
    where: { userId },
    select: { id: true, name: true, type: true, isActive: true },
  })

  return categorizeInBatches(transactions, categories, callModel)
}

/**
 * categorizeWithAI's batches, with the categories and the model passed in.
 * Always one result per transaction, in order: callers read them by position,
 * so a failed or short batch must not move the rows after it.
 */
export async function categorizeInBatches(
  transactions: ParsedTransaction[],
  categories: ResolvableCategory[],
  ask: (prompt: string) => Promise<string>
): Promise<AICategorizationResult[]> {
  const categoryList = buildCategoryReference(categories)
  const hints = categorizationHints(categories)
  const batches = chunk(transactions, 20)
  const results: AICategorizationResult[] = []

  for (const batch of batches) {
    try {
      const prompt = buildCategorizationPrompt(batch, categoryList, hints)
      const response = await ask(prompt)
      results.push(...parseAIResponse(response, categories, batch.length))
    } catch (error) {
      console.error('AI categorization error:', error)
      // Return empty results for this batch
      results.push(...noAnswers(batch.length))
    }
  }

  return results
}

/**
 * Build the categorization prompt for AI
 */
function buildCategorizationPrompt(
  transactions: ParsedTransaction[],
  categoryList: string,
  hints: string
): string {
  // Quoted as JSON: bank text with a quote or line break cannot pose as another row.
  const transactionList = transactions
    .map((t, i) => `${i + 1}. ${JSON.stringify(t.description)} - $${t.amount.toFixed(2)}`)
    .join('\n')

  return `
You are a financial categorization assistant. Categorize the following transactions.

${categoryList}

## Rules
- Internal transfers, credit card payments, e-transfers between own accounts (e.g. "TRANSFER TO/FROM", "PAYMENT TO CREDIT CARD", "VISA PAYMENT", "MASTERCARD PAYMENT", "INTERAC E-TRANSFER") → NEVER classify as INCOME and NEVER classify as Reimbursements. Pick the Transfer category (type TRANSFER) if available, otherwise Miscellaneous (PERSONAL). These are not earnings.
${hints}

## Transactions to Categorize
${transactionList}

Respond ONLY with a JSON array, no other text:
[{"index": 1, "category": "Category Name", "type": "INCOME|FIXED|INVESTMENT|PERSONAL|TRANSFER", "confidence": 0.9}]
`.trim()
}

/**
 * Call the categorization model via OpenRouter (one OPENROUTER_API_KEY,
 * model ID owned by lib/config.ts — never hardcoded at the call site).
 */
async function callModel(prompt: string): Promise<string> {
  const openrouter = createOpenAICompatible({
    name: 'openrouter',
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: process.env.OPENROUTER_API_KEY,
  })

  const { text } = await generateText({
    model: openrouter(financeConfig.models.categorize),
    prompt,
    temperature: 0.1,
  })

  return text
}

/**
 * Parse a batch's AI response and match to category IDs. Each answer goes to
 * the row its `index` names (1 to `count`); a row with no answer stays empty.
 * An index that is missing, out of range or repeated means the numbering cannot
 * be trusted, so the whole batch is left empty, as it is on unreadable JSON.
 */
function parseAIResponse(
  response: string,
  categories: ResolvableCategory[],
  count: number
): AICategorizationResult[] {
  try {
    // Extract JSON from response (handle markdown code blocks)
    const jsonMatch = response.match(/\[[\s\S]*?\]/)?.[0]
    if (!jsonMatch) {
      console.error('No JSON found in AI response:', response)
      return noAnswers(count)
    }

    const parsed: { index: number; category: string; type: string; confidence: number }[] =
      JSON.parse(jsonMatch)

    const results = noAnswers(count)
    const answered = new Set<number>()
    for (const item of parsed) {
      const index = Number(item.index)
      if (!Number.isInteger(index) || index < 1 || index > count || answered.has(index)) {
        console.error('AI response numbering does not fit the batch:', response)
        return noAnswers(count)
      }
      answered.add(index)
      // Name and type first, then name alone; active categories only.
      const categoryId = activeCategoryByName(categories, item.category, item.type)
      results[index - 1] = {
        categoryId: categoryId ?? '',
        categoryName: item.category,
        confidence: item.confidence || 0.5,
      }
    }
    return results
  } catch (error) {
    console.error('Error parsing AI response:', error, response)
    return noAnswers(count)
  }
}

/**
 * Split array into chunks
 */
function chunk<T>(arr: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(arr.length / size) }, (_, i) =>
    arr.slice(i * size, i * size + size)
  )
}

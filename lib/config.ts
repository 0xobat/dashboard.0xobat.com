/**
 * Finance tunables — a typed TS object so the values are importable anywhere
 * without a parser. Each value can be overridden via env for one-off tuning
 * without a deploy-time code change.
 */

function envString(name: string, fallback: string): string {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return raw
}

export interface FinanceConfig {
  /**
   * Pinned model IDs. Model IDs are never hardcoded at the call site — read
   * them from here so there is one place to repoint them.
   *
   * Categorization runs over every uncategorized transaction, so it is the
   * most token-hungry surface. If that shows up on the bill, point
   * MODELS_CATEGORIZE at a lighter variant.
   */
  models: {
    /** Gateway the model IDs are addressed to */
    provider: string
    /** Bulk transaction categorization (lib/finance/categorizer.ts) */
    categorize: string
  }
}

export const financeConfig: FinanceConfig = {
  models: {
    provider: envString('MODELS_PROVIDER', 'openrouter'),
    categorize: envString('MODELS_CATEGORIZE', 'z-ai/glm-5.2'),
  },
}

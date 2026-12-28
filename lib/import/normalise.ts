/**
 * Normalises a name for matching: NFKC, case-fold, drop apostrophes, turn emoji
 * and other punctuation into spaces, collapse whitespace, trim.
 * `"Food, Drinks  & Snacks "` → `"food drinks snacks"`.
 *
 * Same rule as the Monarch parser's `normaliseName`, so a category or account
 * name matches however a source spells it.
 */
export function normaliseName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

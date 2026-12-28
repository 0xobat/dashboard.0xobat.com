/** "$1,200.50" → 1200.5; empty → null; anything else → NaN. */
export function parseBudgetInput(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, '')
  if (cleaned === '') return null
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return Number.NaN
  return Number(cleaned)
}

/** The input text for a budget: empty when the line has none, so a stored zero shows 0. */
export function displayBudget(amount: number, hasBudget: boolean): string {
  if (!hasBudget) return ''
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

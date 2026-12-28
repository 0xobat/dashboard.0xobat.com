// Plaid: positive = expense, negative = income
// App:   negative = expense, positive = income
export const normalizeAmount = (plaidAmount: number): number => -plaidAmount

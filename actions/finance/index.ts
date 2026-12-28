/**
 * Finance Module - Server Actions
 *
 * This module is split into focused files for maintainability:
 * - transactions.ts: Transaction CRUD operations
 * - categories.ts: Category management
 * - accounts.ts: Unified account management
 * - net-worth.ts: Net worth snapshots and history
 * - reports.ts: Summaries, breakdowns and the savings rate
 *
 * All exports are re-exported here for backward compatibility.
 */

// Transactions
export {
  getTransactions,
  updateTransactionCategory,
  bulkUpdateCategories,
  setTransactionExcluded,
  setTransactionTransfer,
} from './transactions'

// Categories
export {
  getCategories,
  getCategoriesWithCounts,
  createCategory,
  updateCategory,
  deleteCategory,
  getUncategorizedCount,
} from './categories'

// Accounts (unified)
export {
  getAccounts,
  getAccountsWithCounts,
  createAccount,
  updateAccount,
  getAccountRemoval,
  deleteAccount,
} from './accounts'

// Net Worth
export { saveNWSnapshots, getNWHistory } from './net-worth'

// Reports
export { getCashflowSummary, getCategoryBreakdown, getSavingsRate } from './reports'

// Categorization
export { categorizeUncategorized } from './categorize'

// Plaid
export {
  getPlaidItems,
  disconnectPlaidItem,
  reauthorizePlaidItem,
  syncPlaidAccounts,
  linkPlaidAccounts,
  syncPlaidTransactions,
} from './plaid'

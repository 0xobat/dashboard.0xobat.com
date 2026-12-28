'use client'

import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  useTransactions,
  useUpdateCategory,
  useBulkExclude,
  useBulkUpdateCategories,
  useSetExcluded,
  useSetTransfer,
  useUncategorizedCount,
} from '@/hooks/use-transactions'
import { useAccounts } from '@/hooks/use-accounts'
import { useCategories } from '@/hooks/use-categories'
import { useCategorizeUncategorized } from '@/hooks/use-categorize'
import { useCurrentMonth, getPreviousMonth, getNextMonth } from '@/hooks/use-finance-reports'
import { createRule } from '@/actions/categorization-rules'
import type { TransactionFilters, TransactionWithRelations } from '@/types/finance'
import { CategorySelector } from './category-selector'
import { categoryVisual, isCardPayment } from './category-visual'
import { errorText } from '@/lib/error-text'
import { cn } from '@/lib/utils'
import { Chip } from '@/components/ui/chip'
import { Amount, formatAmount } from '@/components/ui/amount'
import { LoadError } from '@/components/ui/load-error'
import { IconTile } from '@/components/ui/icon-tile'
import { AccountBadge } from '@/components/ui/account-badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  ListChecks,
  Loader2,
  MoreHorizontal,
  Receipt,
  Search,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  baseAmountOf,
  dayFigure,
  ledgerTotals,
  type DayFigure,
  type LedgerTotals,
} from '@/lib/finance/ledger-totals'
import { readTransactionParams } from '@/lib/finance/transaction-params'
import { TAB_BAR_HEIGHT } from '@/components/shell/tab-bar'
import { selectionLabel, toggleSelection, visibleSelection } from '@/lib/finance/selection'

type Tx = TransactionWithRelations

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

const SELECT_CLASS = cn(
  'h-11 min-w-0 rounded-control border border-line-strong bg-surface-2 px-3 text-base text-text md:text-sm',
  FOCUS_RING
)

const DEFAULT_FILTERS = {
  uncategorizedOnly: false,
  hiddenFilter: 'exclude',
  transferFilter: 'all',
} as const

// ---------------------------------------------------------------------------
// Classification helpers

function amountOf(t: Tx): number {
  const n = Number(t.amount)
  return Number.isFinite(n) ? n : 0
}

/** Transfers and card payments move money between accounts; they are not spending. */
function isNotSpending(t: Tx): boolean {
  return t.isTransfer || t.category?.type === 'TRANSFER' || isCardPayment(t.category)
}

/** Spending and income as Reports adds them: in CAD, by category type, signs kept. */
function totalsOf(rows: Tx[]): LedgerTotals {
  return ledgerTotals(
    rows.map((t) => ({
      amount: baseAmountOf(t),
      categoryType: t.category?.type,
      counts: !t.isExcluded && !isNotSpending(t),
    }))
  )
}

function needsCategory(t: Tx): boolean {
  return !t.categoryId && !t.isTransfer
}

/** Transaction dates are stored as calendar dates (UTC midnight). */
function dayKey(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10)
}

function localDayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function dayLabel(key: string): string {
  const now = new Date()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (key === localDayKey(now)) return 'Today'
  if (key === localDayKey(yesterday)) return 'Yesterday'
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

function shortDate(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

function rangeLabel(from: string, to: string): string {
  const fmt = (s: string) =>
    new Date(`${s}T00:00:00.000Z`).toLocaleDateString('en-CA', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
  return `${fmt(from)} – ${fmt(to)}`
}

function monthLabel(month: string, currentMonth: string): string {
  if (month === currentMonth) return 'This month'
  const [y, m] = month.split('-').map(Number)
  return new Date(y ?? 0, (m ?? 1) - 1).toLocaleDateString('en-CA', {
    month: 'long',
    year: 'numeric',
  })
}

function accountInstitution(t: Tx): string {
  return t.account.institution?.trim() || t.account.name
}

function accountLabel(t: Tx): string {
  const inst = t.account.institution?.trim()
  return inst && inst !== t.account.name ? `${inst} ${t.account.name}` : t.account.name
}

function categoryText(t: Tx): string {
  if (t.category) return t.category.name
  if (t.isTransfer) return 'Transfer'
  return 'Needs a category'
}

/** Secondary words after the category: pending, not spending, excluded. */
function rowNotes(t: Tx): string[] {
  const notes: string[] = []
  if (t.isPending) notes.push('Pending')
  if (isNotSpending(t)) notes.push('not spending')
  if (t.isExcluded) notes.push('Excluded')
  return notes
}

interface DayGroup {
  key: string
  rows: Tx[]
  spending: number
  income: number
}

function groupByDay(rows: Tx[]): DayGroup[] {
  const groups: DayGroup[] = []
  const byKey = new Map<string, DayGroup>()
  for (const t of rows) {
    const key = dayKey(t.date)
    let g = byKey.get(key)
    if (!g) {
      g = { key, rows: [], spending: 0, income: 0 }
      byKey.set(key, g)
      groups.push(g)
    }
    g.rows.push(t)
  }
  for (const g of groups) Object.assign(g, totalsOf(g.rows))
  return groups
}

/** Spending as a plain amount; money in (income or net refunds) as signed +$ or −$. */
function DayHeadingFigure({ figure }: { figure: DayFigure | null }) {
  if (!figure) return null
  if (figure.kind === 'spending') {
    return <span className="tabular-nums">{formatAmount(figure.value)}</span>
  }
  return <Amount value={figure.value} signed />
}

// ---------------------------------------------------------------------------

interface RuleSuggestion {
  merchant: string
  categoryId: string
  categoryName: string
}

export function TransactionList() {
  const searchParams = useSearchParams()
  // Drill-through from Reports (category and date range, or uncategorised by
  // direction), the cashflow breakdown (category and month) and the review bell.
  // The list opens on the month whose figure was clicked, not silently on the current one.
  const currentMonth = useCurrentMonth()
  const params = readTransactionParams((name) => searchParams.get(name), currentMonth)
  const initialMonth = params.month

  const [month, setMonth] = useState(initialMonth)
  // Opened when arriving pre-filtered by category, so an applied filter is never invisible.
  const [showFilters, setShowFilters] = useState(Boolean(params.categoryId))
  const [filters, setFilters] = useState<TransactionFilters>({
    ...DEFAULT_FILTERS,
    month: initialMonth,
    from: params.from,
    to: params.to,
    categoryId: params.categoryId,
    uncategorizedOnly: params.uncategorizedOnly,
    direction: params.direction,
    section: params.section,
  })

  // The URL can change while the list is open (the bell on this page). Apply
  // the new filters during render, the React way to adjust state to a prop.
  const [appliedParamsKey, setAppliedParamsKey] = useState(params.key)
  if (params.key !== appliedParamsKey) {
    setAppliedParamsKey(params.key)
    setMonth(params.month)
    setFilters((prev) => ({
      ...prev,
      month: params.month,
      from: params.from,
      to: params.to,
      categoryId: params.categoryId,
      uncategorizedOnly: params.uncategorizedOnly,
      direction: params.direction,
      section: params.section,
    }))
    if (params.categoryId) setShowFilters(true)
  }
  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Phone only: tapping a row selects it instead of opening it.
  const [selectMode, setSelectMode] = useState(false)
  const [suggestion, setSuggestion] = useState<RuleSuggestion | null>(null)
  const [ruleMessage, setRuleMessage] = useState<string | null>(null)
  const [categorizeResult, setCategorizeResult] = useState<{
    categorized: number
    remaining: number
  } | null>(null)

  const transactionsQuery = useTransactions(filters)
  const { data: transactions, isLoading } = transactionsQuery
  const { data: accounts } = useAccounts({ tracksCashflow: true })
  const { data: categories } = useCategories()
  const { data: reviewCount } = useUncategorizedCount(month)
  // The sidebar loads the same count, so it can already be cached when this
  // Suspense-wrapped list hydrates; show it only after mount to match the server HTML.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const updateCategory = useUpdateCategory()
  const bulkUpdate = useBulkUpdateCategories()
  const bulkExclude = useBulkExclude()
  const setExcluded = useSetExcluded()
  const setTransfer = useSetTransfer()
  const categorize = useCategorizeUncategorized()

  const ruleMutation = useMutation({
    mutationFn: (s: RuleSuggestion) =>
      createRule({ pattern: s.merchant, patternType: 'keyword', categoryId: s.categoryId }),
    onSuccess: (_data, s) => {
      setSuggestion(null)
      setRuleMessage(`Rule created. ${s.merchant} will go to ${s.categoryName} from now on.`)
    },
    onError: (err) => {
      setRuleMessage(errorText(err, 'Could not create the rule.'))
    },
  })

  const handleCategorize = useCallback(
    (m: string) => {
      setCategorizeResult(null)
      categorize.mutate(m, {
        onSuccess: (data) => {
          setCategorizeResult(data)
          setTimeout(() => setCategorizeResult(null), 5000)
        },
      })
    },
    [categorize]
  )

  const handleMonthChange = (newMonth: string) => {
    setMonth(newMonth)
    setSelected(new Set())
    setFilters((prev) => ({ ...prev, month: newMonth, from: undefined, to: undefined }))
  }

  const clearFilters = () => {
    setSearchQuery('')
    setFilters({ ...DEFAULT_FILTERS, month })
  }

  const filtersActive =
    !!searchQuery ||
    !!filters.uncategorizedOnly ||
    !!filters.direction ||
    !!filters.section ||
    !!filters.categoryId ||
    !!filters.accountId ||
    filters.hiddenFilter !== 'exclude' ||
    filters.transferFilter !== 'all'

  const filteredTransactions = useMemo(() => {
    if (!transactions) return undefined
    const q = searchQuery.trim().toLowerCase()
    if (!q) return transactions
    return transactions.filter((t) => t.description.toLowerCase().includes(q))
  }, [transactions, searchQuery])

  const totals = useMemo(() => totalsOf(filteredTransactions ?? []), [filteredTransactions])

  const groups = useMemo(() => groupByDay(filteredTransactions ?? []), [filteredTransactions])

  // Selection only ever refers to rows on screen.
  const visibleIds = useMemo(
    () => new Set((filteredTransactions ?? []).map((t) => t.id)),
    [filteredTransactions]
  )
  const selectedIds = useMemo(() => visibleSelection(selected, visibleIds), [selected, visibleIds])

  const toggleSelected = (id: string) => {
    setSelected((prev) => toggleSelection(prev, id))
  }

  const startSelecting = () => {
    setExpandedId(null)
    setSelectMode(true)
  }

  const stopSelecting = () => {
    setSelectMode(false)
    setSelected(new Set())
  }

  const toggleSelectAll = () => {
    if (selectedIds.length === visibleIds.size) setSelected(new Set())
    else setSelected(new Set(visibleIds))
  }

  const handleCategoryChange = (t: Tx, categoryId: string | null) => {
    setEditingId(null)
    if (categoryId === t.categoryId) return
    updateCategory.mutate(
      { transactionId: t.id, categoryId },
      {
        onSuccess: () => {
          if (!categoryId) return
          const cat = findCategory(categories, categoryId)
          if (!cat) return
          setRuleMessage(null)
          setSuggestion({ merchant: t.description, categoryId, categoryName: cat.name })
        },
      }
    )
  }

  const handleBulkCategory = (categoryId: string | null) => {
    if (!categoryId || selectedIds.length === 0) return
    bulkUpdate.mutate(
      { transactionIds: selectedIds, categoryId },
      { onSuccess: () => setSelected(new Set()) }
    )
  }

  const handleBulkExclude = () => {
    const rows = (filteredTransactions ?? []).filter(
      (t) => selectedIds.includes(t.id) && !t.isExcluded
    )
    if (rows.length === 0) {
      setSelected(new Set())
      return
    }
    bulkExclude.mutate(
      rows.map((t) => t.id),
      { onSuccess: ({ failed }) => setSelected(new Set(failed)) }
    )
  }

  const rowActions: RowActions = {
    onToggleTransfer: (t) => setTransfer.mutate({ transactionId: t.id, isTransfer: !t.isTransfer }),
    onToggleExclusion: (t) => setExcluded.mutate({ transactionId: t.id, excluded: !t.isExcluded }),
  }

  const count = filteredTransactions?.length ?? 0

  return (
    <div className="flex flex-col gap-4">
      {/* Search + filter toggle */}
      <div className="flex flex-col gap-3">
        <div className="flex h-11 items-center gap-1 rounded-control border border-line bg-surface pl-3 has-[input:focus-visible]:border-accent has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent">
          <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-faint" />
          <label htmlFor="tx-search" className="sr-only">
            Search transactions
          </label>
          <input
            id="tx-search"
            type="search"
            placeholder="Search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent px-2 text-base text-text placeholder:text-faint focus:outline-none md:text-sm"
          />
          <button
            type="button"
            aria-label="Filters"
            aria-expanded={showFilters}
            aria-controls="tx-filters"
            onClick={() => setShowFilters((v) => !v)}
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-control transition-colors',
              showFilters ? 'text-accent' : 'text-text hover:text-accent',
              FOCUS_RING
            )}
          >
            <SlidersHorizontal className="h-5 w-5" />
          </button>
        </div>

        {/* Chips */}
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 md:mx-0 md:flex-wrap md:px-0">
          <Chip
            selected={!!filters.uncategorizedOnly}
            onClick={() =>
              setFilters((prev) => ({
                ...prev,
                uncategorizedOnly: !prev.uncategorizedOnly,
                categoryId: !prev.uncategorizedOnly ? undefined : prev.categoryId,
                direction: undefined,
              }))
            }
          >
            Needs review
            {mounted && typeof reviewCount === 'number' && reviewCount > 0 && (
              <span className="tabular-nums"> · {reviewCount}</span>
            )}
          </Chip>
          {filters.section && (
            <Chip selected onClick={() => setFilters((prev) => ({ ...prev, section: undefined }))}>
              Flexible spending
              <X className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">, remove filter</span>
            </Chip>
          )}
          <div className="contents md:hidden">
            <Chip selected={selectMode} onClick={selectMode ? stopSelecting : startSelecting}>
              <ListChecks className="h-4 w-4" aria-hidden="true" />
              Select
            </Chip>
          </div>
          {filters.direction && (
            <Chip
              selected
              onClick={() => setFilters((prev) => ({ ...prev, direction: undefined }))}
            >
              {filters.direction === 'in' ? 'Money in only' : 'Money out only'}
              <X className="h-4 w-4" aria-hidden="true" />
            </Chip>
          )}

          <div className="flex h-11 shrink-0 items-center rounded-chip border border-line bg-surface">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => handleMonthChange(getPreviousMonth(month))}
              className={cn(
                'flex h-11 w-11 items-center justify-center rounded-chip text-muted hover:text-text',
                FOCUS_RING
              )}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[6.5rem] text-center text-sm text-text" aria-live="polite">
              {filters.from && filters.to
                ? rangeLabel(filters.from, filters.to)
                : monthLabel(month, currentMonth)}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => handleMonthChange(getNextMonth(month))}
              disabled={month >= currentMonth}
              className={cn(
                'flex h-11 w-11 items-center justify-center rounded-chip text-muted hover:text-text disabled:opacity-40 disabled:hover:text-muted',
                FOCUS_RING
              )}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="relative shrink-0">
            <select
              aria-label="Account"
              value={filters.accountId || ''}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, accountId: e.target.value || undefined }))
              }
              className={cn(
                'h-11 max-w-[14rem] appearance-none truncate rounded-chip border bg-surface pl-4 pr-9 text-base md:text-sm',
                filters.accountId
                  ? 'border-accent bg-accent-soft text-text'
                  : 'border-line text-muted hover:text-text',
                FOCUS_RING
              )}
            >
              <option value="">All accounts</option>
              {accounts?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            />
          </div>
        </div>

        {/* Expanded filters */}
        {showFilters && (
          <div
            id="tx-filters"
            className="grid grid-cols-1 gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <label className="flex flex-col gap-1.5 text-sm text-muted">
              Category
              <select
                value={filters.categoryId || ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    categoryId: e.target.value || undefined,
                    uncategorizedOnly: false,
                    direction: undefined,
                  }))
                }
                className={SELECT_CLASS}
              >
                <option value="">All categories</option>
                {categories && (
                  <>
                    <optgroup label="Income">
                      {categories.INCOME.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Fixed">
                      {categories.FIXED.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Investment">
                      {categories.INVESTMENT.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Personal">
                      {categories.PERSONAL.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  </>
                )}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-sm text-muted">
              Excluded transactions
              <select
                value={filters.hiddenFilter || 'exclude'}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    hiddenFilter: e.target.value as 'all' | 'only' | 'exclude',
                  }))
                }
                className={SELECT_CLASS}
              >
                <option value="exclude">Don’t show excluded</option>
                <option value="only">Excluded only</option>
                <option value="all">Show everything</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-sm text-muted">
              Transfers
              <select
                value={filters.transferFilter || 'all'}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    transferFilter: e.target.value as 'all' | 'only' | 'exclude',
                  }))
                }
                className={SELECT_CLASS}
              >
                <option value="all">Include transfers</option>
                <option value="only">Transfers only</option>
                <option value="exclude">No transfers</option>
              </select>
            </label>

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={clearFilters}
                disabled={!filtersActive}
                className={cn(
                  'inline-flex h-11 items-center gap-1.5 rounded-control border border-line px-4 text-sm text-text hover:bg-surface-2 disabled:opacity-40',
                  FOCUS_RING
                )}
              >
                <X className="h-4 w-4" />
                Clear filters
              </button>
            </div>
          </div>
        )}

        {/* Auto-categorise, offered while reviewing */}
        {filters.uncategorizedOnly && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-surface-2 py-2 pl-4 pr-2">
            <span className="text-sm text-muted" role="status">
              {categorizeResult
                ? `Categorised ${categorizeResult.categorized}. ${categorizeResult.remaining} still need a category.`
                : 'Let the categoriser suggest categories for everything that needs review.'}
            </span>
            <button
              type="button"
              onClick={() => handleCategorize(month)}
              disabled={categorize.isPending}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-accent px-4 text-sm font-medium text-text hover:bg-accent-soft disabled:opacity-50',
                FOCUS_RING
              )}
            >
              {categorize.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Auto-categorise
            </button>
          </div>
        )}
      </div>

      {/* Bulk action bar (desktop table) */}
      {selectedIds.length > 0 && (
        <div className="hidden flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-surface-2 py-2 pl-4 pr-2 md:flex">
          <span className="text-sm text-text">{selectedIds.length} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <CategorySelector
              value={null}
              onChange={handleBulkCategory}
              placeholder={bulkUpdate.isPending ? 'Updating…' : 'Set category'}
              showClear={false}
              disabled={bulkUpdate.isPending}
              align="end"
              className="w-48"
            />
            <button
              type="button"
              onClick={handleBulkExclude}
              disabled={bulkExclude.isPending}
              className={cn(
                'min-h-11 rounded-[10px] border border-line px-4 text-sm text-text hover:bg-surface-3 disabled:opacity-40',
                FOCUS_RING
              )}
            >
              Exclude
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className={cn(
                'min-h-11 rounded-[10px] border border-line px-4 text-sm text-text hover:bg-surface-3',
                FOCUS_RING
              )}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Rule prompt after a single recategorise */}
      {(suggestion || ruleMessage) && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface-2 p-4 md:flex-row md:items-center md:justify-between md:rounded-control md:py-2 md:pl-4 md:pr-2"
        >
          {suggestion ? (
            <>
              <span className="min-w-0 break-words text-sm text-text">
                {suggestion.merchant} set to {suggestion.categoryName}. Do this every time?
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => ruleMutation.mutate(suggestion)}
                  disabled={ruleMutation.isPending}
                  className={cn(
                    'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-control bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60 md:flex-none',
                    FOCUS_RING
                  )}
                >
                  {ruleMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create rule
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSuggestion(null)
                    setRuleMessage(null)
                  }}
                  className={cn(
                    'min-h-11 flex-1 rounded-control border border-line px-4 text-sm text-text hover:bg-surface-3 md:flex-none',
                    FOCUS_RING
                  )}
                >
                  Not now
                </button>
              </div>
              {ruleMessage && <span className="text-sm text-negative">{ruleMessage}</span>}
            </>
          ) : (
            <>
              <span className="text-sm text-text">{ruleMessage}</span>
              <button
                type="button"
                onClick={() => setRuleMessage(null)}
                className={cn(
                  'min-h-11 rounded-control border border-line px-4 text-sm text-text hover:bg-surface-3',
                  FOCUS_RING
                )}
              >
                Dismiss
              </button>
            </>
          )}
        </div>
      )}

      {/* Summary */}
      {count > 0 && (
        <p className="text-[13px] text-muted">
          Showing {count} {count === 1 ? 'transaction' : 'transactions'} · Spending{' '}
          {totals.spending >= 0 ? (
            <span className="tabular-nums text-text">{formatAmount(totals.spending)}</span>
          ) : (
            // Refunds outweigh spending: net money back, shown as +$.
            <Amount value={-totals.spending} signed />
          )}{' '}
          · Income <Amount value={totals.income} signed />
          <span className="hidden md:inline">
            {' '}
            · transfers and investments not counted as spending
          </span>
        </p>
      )}

      {/* Body */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16" role="status">
          <Loader2 className="h-8 w-8 animate-spin text-muted" aria-hidden="true" />
          <span className="sr-only">Loading transactions</span>
        </div>
      ) : !transactions ? (
        <div className="rounded-card border border-line bg-surface">
          <LoadError
            title="Could not load your transactions"
            onRetry={() => void transactionsQuery.refetch()}
          />
        </div>
      ) : count === 0 ? (
        <EmptyTransactions
          filtered={filtersActive}
          reviewing={!!filters.uncategorizedOnly}
          onClear={clearFilters}
        />
      ) : (
        <>
          {/* Phone: grouped rows */}
          <div className="-mx-3 md:hidden">
            {groups.map((g) => (
              <section key={g.key} aria-label={dayLabel(g.key)}>
                <div className="flex h-10 items-center justify-between bg-surface px-4 text-sm text-muted">
                  <span>{dayLabel(g.key)}</span>
                  <DayHeadingFigure figure={dayFigure(g)} />
                </div>
                <ul>
                  {g.rows.map((t) => (
                    <PhoneRow
                      key={t.id}
                      t={t}
                      selecting={selectMode}
                      selected={selected.has(t.id)}
                      expanded={!selectMode && expandedId === t.id}
                      onToggle={() =>
                        selectMode
                          ? toggleSelected(t.id)
                          : setExpandedId(expandedId === t.id ? null : t.id)
                      }
                      onCategoryChange={(id) => handleCategoryChange(t, id)}
                      actions={rowActions}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {/* Room for the select bar, so the last rows can scroll clear of it. */}
            {selectMode && <div aria-hidden="true" className="h-36" />}
          </div>

          {/* Desktop: table. From lg up the columns are fixed, so Merchant and
              Account truncate and Amount always shows without scrolling. */}
          <div className="hidden overflow-x-auto rounded-[16px] border border-line bg-surface md:block lg:overflow-x-visible">
            <table className="w-full min-w-[760px] border-collapse text-sm lg:min-w-0 lg:table-fixed">
              <thead>
                <tr className="text-left text-muted">
                  <th scope="col" className="w-11 border-b border-line py-3 pl-4 font-medium">
                    <SelectAllCheckbox
                      checked={selectedIds.length > 0 && selectedIds.length === visibleIds.size}
                      indeterminate={selectedIds.length > 0 && selectedIds.length < visibleIds.size}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th scope="col" className="border-b border-line p-3 font-medium lg:w-[5.5rem]">
                    Date
                  </th>
                  <th scope="col" className="border-b border-line p-3 font-medium">
                    Merchant
                  </th>
                  <th scope="col" className="border-b border-line p-3 font-medium lg:w-[13rem]">
                    Category
                  </th>
                  <th scope="col" className="border-b border-line p-3 font-medium lg:w-[9rem]">
                    Account
                  </th>
                  <th
                    scope="col"
                    className="border-b border-line p-3 text-right font-medium lg:w-[8.5rem]"
                  >
                    Amount
                  </th>
                  <th scope="col" className="w-14 border-b border-line py-3 pr-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredTransactions?.map((t) => (
                  <DesktopRow
                    key={t.id}
                    t={t}
                    selected={selected.has(t.id)}
                    onSelect={() => toggleSelected(t.id)}
                    editing={editingId === t.id}
                    onEdit={() => setEditingId(t.id)}
                    onEditDone={() => setEditingId(null)}
                    onCategoryChange={(id) => handleCategoryChange(t, id)}
                    actions={rowActions}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Phone select bar, fixed above the tab bar and the home indicator */}
      {selectMode && (
        <div
          role="region"
          aria-label="Selected transactions"
          className="fixed inset-x-0 z-30 border-t border-line bg-surface-2 px-4 pt-3 pb-3 md:hidden"
          // The tab bar is TAB_BAR_HEIGHT tall including its 6px minimum bottom
          // padding; that padding grows to the safe-area inset, so sit on its top edge.
          style={{
            bottom: `calc(${TAB_BAR_HEIGHT - 6}px + max(6px, env(safe-area-inset-bottom)))`,
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-text tabular-nums" aria-live="polite">
              {selectionLabel(selectedIds.length)}
            </span>
            <button
              type="button"
              onClick={stopSelecting}
              className={cn(
                'min-h-11 rounded-control px-4 text-sm font-medium text-accent hover:bg-surface-3',
                FOCUS_RING
              )}
            >
              Done
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <CategorySelector
              value={null}
              onChange={handleBulkCategory}
              placeholder={bulkUpdate.isPending ? 'Updating…' : 'Set category'}
              showClear={false}
              disabled={bulkUpdate.isPending || selectedIds.length === 0}
              ariaLabel={`Set category for ${selectionLabel(selectedIds.length)}`}
              className="min-w-0 flex-1"
            />
            <button
              type="button"
              onClick={handleBulkExclude}
              disabled={bulkExclude.isPending || selectedIds.length === 0}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control border border-line px-4 text-sm text-text hover:bg-surface-3 disabled:opacity-40',
                FOCUS_RING
              )}
            >
              <EyeOff className="h-4 w-4" aria-hidden="true" />
              Exclude
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function findCategory(
  categories: ReturnType<typeof useCategories>['data'],
  id: string
): { id: string; name: string } | null {
  if (!categories) return null
  for (const list of Object.values(categories)) {
    const found = (list as { id: string; name: string }[]).find((c) => c.id === id)
    if (found) return found
  }
  return null
}

interface RowActions {
  onToggleTransfer: (t: Tx) => void
  onToggleExclusion: (t: Tx) => void
}

function CategoryLine({ t }: { t: Tx }) {
  const notes = rowNotes(t)
  if (needsCategory(t)) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 rounded-chip border border-dashed border-accent px-2 text-xs leading-5 text-accent">
          Needs a category
        </span>
        {notes.length > 0 && (
          <span className="truncate text-[13px] text-muted">{notes.join(' · ')}</span>
        )}
      </span>
    )
  }
  return (
    <span className="truncate text-[13px] text-muted">
      {[categoryText(t), ...notes].join(' · ')}
    </span>
  )
}

function RowAmount({ t, signed }: { t: Tx; signed: boolean }) {
  const n = amountOf(t)
  const currency = t.account?.currency || 'CAD'
  const muted = t.isPending || isNotSpending(t) || t.isExcluded
  if (n > 0) {
    return (
      <Amount
        value={n}
        currency={currency}
        signed
        className={cn(muted && 'text-muted', t.isPending && 'italic')}
      />
    )
  }
  return (
    <Amount
      currency={currency}
      value={signed ? n : Math.abs(n)}
      className={cn(muted ? 'text-muted' : 'text-text', t.isPending && 'italic')}
    />
  )
}

function PhoneRow({
  t,
  selecting,
  selected,
  expanded,
  onToggle,
  onCategoryChange,
  actions,
}: {
  t: Tx
  selecting: boolean
  selected: boolean
  expanded: boolean
  onToggle: () => void
  onCategoryChange: (id: string | null) => void
  actions: RowActions
}) {
  const visual = categoryVisual(t.category, t.isTransfer)
  const panelId = `tx-panel-${t.id}`
  return (
    <li
      className={cn(
        'border-b border-line',
        t.isExcluded && 'opacity-60',
        selecting && selected && 'bg-surface-2'
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={selecting ? undefined : expanded}
        aria-controls={selecting ? undefined : panelId}
        aria-pressed={selecting ? selected : undefined}
        className={cn(
          'flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left',
          'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent'
        )}
      >
        {selecting ? (
          // The check mark, not only the colour, shows a row is selected.
          <span className="flex h-11 w-11 shrink-0 items-center justify-center">
            {selected ? (
              <CheckCircle2 className="h-6 w-6 text-accent" aria-hidden="true" />
            ) : (
              <Circle className="h-6 w-6 text-faint" aria-hidden="true" />
            )}
          </span>
        ) : (
          <IconTile icon={visual.icon} tone={visual.tone} />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span
            className={cn(
              'text-base font-medium',
              expanded ? 'break-words' : 'truncate',
              t.isPending && 'italic text-muted'
            )}
          >
            {t.description}
          </span>
          <CategoryLine t={t} />
        </span>
        <span className="shrink-0 text-base font-medium">
          <RowAmount t={t} signed={false} />
        </span>
        <AccountBadge institution={accountInstitution(t)} label={accountLabel(t)} />
      </button>

      {expanded && (
        <div id={panelId} className="flex flex-col gap-3 px-4 pb-4">
          <p className="text-[13px] text-muted">
            {shortDate(t.date)} · {accountLabel(t)}
          </p>
          <CategorySelector
            value={t.categoryId}
            onChange={onCategoryChange}
            disabled={t.isExcluded}
            ariaLabel={`Category for ${t.description}`}
          />
          {t.isExcluded && (
            <p className="text-[13px] text-muted">
              Left out of every total. Include it again to change it.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <PanelButton
              onClick={() => actions.onToggleTransfer(t)}
              disabled={t.isExcluded}
              icon={ArrowLeftRight}
            >
              {t.isTransfer ? 'Not a transfer' : 'Transfer'}
            </PanelButton>
            <PanelButton
              onClick={() => actions.onToggleExclusion(t)}
              icon={t.isExcluded ? Eye : EyeOff}
            >
              {t.isExcluded ? 'Include' : 'Exclude'}
            </PanelButton>
          </div>
        </div>
      )}
    </li>
  )
}

function PanelButton({
  onClick,
  disabled,
  icon: Icon,
  children,
}: {
  onClick: () => void
  disabled?: boolean
  icon: LucideIcon
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-line px-2 text-sm text-text hover:bg-surface-2 disabled:opacity-40',
        FOCUS_RING
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {children}
    </button>
  )
}

function DesktopRow({
  t,
  selected,
  onSelect,
  editing,
  onEdit,
  onEditDone,
  onCategoryChange,
  actions,
}: {
  t: Tx
  selected: boolean
  onSelect: () => void
  editing: boolean
  onEdit: () => void
  onEditDone: () => void
  onCategoryChange: (id: string | null) => void
  actions: RowActions
}) {
  const notes = [
    t.isPending && 'pending',
    isNotSpending(t) && 'not counted as spending',
    t.isExcluded && 'excluded',
  ].filter(Boolean) as string[]
  const cell = 'border-b border-line px-3'

  // The editor replaces the category button, so hand focus back to it when editing ends.
  const categoryBtnRef = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useEffect(() => {
    if (!editing && wasEditing.current) categoryBtnRef.current?.focus()
    wasEditing.current = editing
  }, [editing])

  return (
    <tr className={cn(selected && 'bg-surface-2', t.isExcluded && 'opacity-60')}>
      <td className="h-[52px] border-b border-line pl-4">
        <label className="-m-3 flex h-11 w-11 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            checked={selected}
            onChange={onSelect}
            aria-label={`Select ${t.description}`}
            className="h-[18px] w-[18px] accent-accent"
          />
        </label>
      </td>
      <td className={cn(cell, 'whitespace-nowrap text-muted')}>{shortDate(t.date)}</td>
      <td className={cn(cell, 'max-w-[22rem]')}>
        <span className={cn('block truncate', t.isPending && 'italic text-muted')}>
          <span className="font-medium">{t.description}</span>
          {notes.length > 0 && <span className="text-muted"> · {notes.join(' · ')}</span>}
        </span>
      </td>
      <td className={cn(cell, 'w-[14rem] lg:w-auto')}>
        {editing && !t.isExcluded ? (
          <CategorySelector
            value={t.categoryId}
            onChange={onCategoryChange}
            autoOpen
            onDismiss={onEditDone}
            ariaLabel={`Category for ${t.description}`}
          />
        ) : (
          <button
            ref={categoryBtnRef}
            type="button"
            onClick={onEdit}
            disabled={t.isExcluded}
            aria-label={`Change category for ${t.description}, currently ${categoryText(t)}`}
            className={cn(
              // Looks 32px tall; the pseudo element makes the hit area 44px.
              "relative inline-flex min-h-8 min-w-11 max-w-full items-center rounded-chip bg-surface-2 px-2.5 text-[13px] text-text after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] hover:bg-surface-3 disabled:cursor-not-allowed",
              needsCategory(t) ? 'border border-dashed border-faint' : 'border border-transparent',
              FOCUS_RING
            )}
          >
            <span className="truncate">{categoryText(t)}</span>
          </button>
        )}
      </td>
      <td className={cn(cell, 'max-w-[10rem] truncate text-muted')}>{t.account.name}</td>
      <td className={cn(cell, 'whitespace-nowrap text-right font-medium')}>
        <RowAmount t={t} signed />
      </td>
      <td className="border-b border-line pr-3 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Actions for ${t.description}`}
            className={cn(
              'inline-flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-surface-3 hover:text-text',
              FOCUS_RING
            )}
          >
            <MoreHorizontal className="h-5 w-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem
              disabled={t.isExcluded}
              onSelect={() => actions.onToggleTransfer(t)}
              className={MENU_ITEM}
            >
              <ArrowLeftRight />
              {t.isTransfer ? 'Not a transfer' : 'Mark as transfer'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onToggleExclusion(t)} className={MENU_ITEM}>
              {t.isExcluded ? <Eye /> : <EyeOff />}
              {t.isExcluded ? 'Include in totals' : 'Exclude from totals'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  )
}

const MENU_ITEM = 'min-h-11 focus:bg-surface-3 focus:text-text'

function SelectAllCheckbox({
  checked,
  indeterminate,
  onChange,
}: {
  checked: boolean
  indeterminate: boolean
  onChange: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label="Select all"
      className="h-[18px] w-[18px] accent-accent"
    />
  )
}

function EmptyTransactions({
  filtered,
  reviewing,
  onClear,
}: {
  filtered: boolean
  reviewing: boolean
  onClear: () => void
}) {
  const title = reviewing
    ? 'Nothing needs review'
    : filtered
      ? 'No transactions match these filters'
      : 'No transactions this month'
  const body = reviewing
    ? 'Every transaction this month has a category.'
    : filtered
      ? 'Try a different search or clear the filters.'
      : 'Connect a bank or import a CSV to bring transactions in.'

  return (
    <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-control bg-surface-3 text-muted">
        <Receipt className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="text-base font-medium text-text">{title}</p>
      <p className="max-w-sm text-sm text-muted">{body}</p>
      {filtered ? (
        <button
          type="button"
          onClick={onClear}
          className={cn(
            'mt-1 min-h-11 rounded-control border border-line px-4 text-sm text-text hover:bg-surface-2',
            FOCUS_RING
          )}
        >
          Clear filters
        </button>
      ) : (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <Link
            href="/settings"
            className={cn(
              'inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover',
              FOCUS_RING
            )}
          >
            Connect a bank
          </Link>
          <Link
            href="/settings/import"
            className={cn(
              'inline-flex min-h-11 items-center rounded-control border border-line px-4 text-sm text-text hover:bg-surface-2',
              FOCUS_RING
            )}
          >
            Import a CSV
          </Link>
        </div>
      )}
    </div>
  )
}

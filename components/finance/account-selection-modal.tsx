'use client'

import { useState } from 'react'
import { Check, Loader2, Minus } from 'lucide-react'
import { formatCurrencyPrecise } from '@/lib/finance/format'
import { AccountLinkDialog } from './account-link-dialog'

interface PlaidAccountInfo {
  plaidAccountId: string
  name: string
  type: string
  subtype: string | null
  mask: string | null
  balance: number | null
  currency: string | null
  suggestedMatch: { id: string; name: string } | null
}

interface AccountSelectionModalProps {
  institution: string
  accounts: PlaidAccountInfo[]
  onConfirm: (selectedAccountIds: string[]) => void
  onCancel: () => void
  isSubmitting: boolean
}

export function AccountSelectionModal({
  institution,
  accounts,
  onConfirm,
  onCancel,
  isSubmitting,
}: AccountSelectionModalProps) {
  // Pre-select only cashflow-eligible accounts (checking, credit cards). Other
  // types (savings, investment, loan) often arrive in bulk from institutions
  // that dump every account, and most aren't useful for daily cashflow
  // tracking. Users can manually opt in via the checkboxes if they want them.
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        accounts
          .filter(
            (a) => (a.type === 'depository' && a.subtype === 'checking') || a.type === 'credit'
          )
          .map((a) => a.plaidAccountId)
      )
  )

  const allSelected = selected.size === accounts.length
  const noneSelected = selected.size === 0
  const hasNonDefaultAccounts = accounts.some(
    (a) => !((a.type === 'depository' && a.subtype === 'checking') || a.type === 'credit')
  )

  const toggleAccount = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set())
    } else {
      setSelected(new Set(accounts.map((a) => a.plaidAccountId)))
    }
  }

  const handleConfirm = () => {
    onConfirm(Array.from(selected))
  }

  const formatBalance = (balance: number | null, currency: string | null) => {
    if (balance === null) return '—'
    return formatCurrencyPrecise(balance, currency ?? 'CAD')
  }

  return (
    <AccountLinkDialog
      title={`Choose accounts from ${institution}`}
      description="Pick which accounts to add to your dashboard"
      busy={isSubmitting}
      onCancel={onCancel}
    >
      {hasNonDefaultAccounts && (
        <p className="-mt-1 px-5 pb-4 text-[13px] leading-relaxed text-muted">
          Chequing and credit card accounts are selected for spending tracking. Tick others below if
          you want them imported too.
        </p>
      )}

      {/* Select all toggle */}
      <div className="border-t border-line px-3 pt-2">
        <button
          type="button"
          onClick={toggleAll}
          aria-pressed={allSelected}
          className="flex min-h-11 items-center gap-3 rounded-control px-2 text-sm text-muted transition-colors hover:text-text"
        >
          <span
            aria-hidden="true"
            className={`flex h-5 w-5 items-center justify-center rounded-[6px] border ${
              allSelected ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'
            }`}
          >
            {allSelected && <Check className="h-3.5 w-3.5" />}
            {!allSelected && !noneSelected && <Minus className="h-3.5 w-3.5 text-muted" />}
          </span>
          {allSelected ? 'Deselect all' : 'Select all'}
        </button>
      </div>

      {/* Account list */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pt-1 pb-3">
        {accounts.map((account) => {
          const isSelected = selected.has(account.plaidAccountId)
          return (
            <button
              type="button"
              key={account.plaidAccountId}
              role="checkbox"
              aria-checked={isSelected}
              onClick={() => toggleAccount(account.plaidAccountId)}
              className={`flex min-h-[60px] w-full items-center gap-3 rounded-control border px-3 py-2.5 text-left transition-colors ${
                isSelected
                  ? 'border-accent/60 bg-accent-soft'
                  : 'border-line bg-bg hover:border-line-strong'
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border ${
                  isSelected ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'
                }`}
              >
                {isSelected && <Check className="h-3.5 w-3.5" />}
              </span>

              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[15px] font-medium text-text">{account.name}</span>
                <span className="truncate text-[13px] text-muted">
                  {[account.subtype ?? account.type, account.mask ? `••${account.mask}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>

              <span className="flex shrink-0 items-center gap-1.5 text-[15px] text-text tabular-nums">
                {formatBalance(account.balance, account.currency)}
                {account.currency && account.currency !== 'CAD' && (
                  <span className="text-xs text-muted">{account.currency}</span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      {/* Actions */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 pt-3"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
      >
        <span className="text-sm text-muted">
          {selected.size} of {accounts.length} selected
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="min-h-11 rounded-chip px-4 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting || noneSelected}
            className="inline-flex min-h-11 items-center gap-2 rounded-chip bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Continue
          </button>
        </div>
      </div>
    </AccountLinkDialog>
  )
}

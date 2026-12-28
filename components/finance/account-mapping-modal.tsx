'use client'

import { useState } from 'react'
import { ArrowLeft, ArrowRight, Loader2, Plus } from 'lucide-react'
import { AccountLinkDialog } from './account-link-dialog'

interface PlaidAccountSuggestion {
  plaidAccountId: string
  name: string
  type: string
  subtype: string | null
  mask: string | null
  suggestedMatch: { id: string; name: string } | null
}

interface EligibleAccount {
  id: string
  name: string
  type: string
  subtype: string | null
}

interface AccountMappingModalProps {
  institution: string
  accounts: PlaidAccountSuggestion[]
  /** All existing Accounts not linked to Plaid, savings and investments included.
   *  Populates each row's dropdown beyond the single suggestedMatch. */
  eligibleAccounts: EligibleAccount[]
  /** Confirm mappings as chosen — finalize with the user's selections. */
  onConfirm: (mappings: Record<string, string>) => void
  /** Skip mapping — finalize with empty mappings (create all new accounts). */
  onSkip: () => void
  /** Go back to the selection step (no finalize, no cancel). */
  onBack: () => void
  /** Cancel the entire connection flow — reset to idle. Also fired on Esc / backdrop click. */
  onCancel: () => void
  isSubmitting: boolean
}

export function AccountMappingModal({
  institution,
  accounts,
  eligibleAccounts,
  onConfirm,
  onSkip,
  onBack,
  onCancel,
  isSubmitting,
}: AccountMappingModalProps) {
  const [selections, setSelections] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const account of accounts) {
      if (account.suggestedMatch) {
        initial[account.plaidAccountId] = account.suggestedMatch.id
      }
    }
    return initial
  })

  const handleSelect = (plaidAccountId: string, accountId: string) => {
    setSelections((prev) => {
      if (accountId === '__new__') {
        const next = { ...prev }
        delete next[plaidAccountId]
        return next
      }
      return { ...prev, [plaidAccountId]: accountId }
    })
  }

  const handleConfirm = () => {
    onConfirm(selections)
  }

  return (
    <AccountLinkDialog
      title={`Match accounts from ${institution}`}
      description="Link each bank account to one you already track, or create a new one"
      busy={isSubmitting}
      onCancel={onCancel}
    >
      {/* Account mappings */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto border-t border-line px-3 py-3">
        {accounts.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">
            Nothing to match. All accounts will be created for you.
          </p>
        ) : (
          accounts.map((account) => (
            <div
              key={account.plaidAccountId}
              className="flex flex-col gap-2 rounded-control border border-line bg-bg p-3 sm:flex-row sm:items-center sm:gap-3"
            >
              {/* Plaid account */}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[15px] font-medium text-text">{account.name}</span>
                <span className="truncate text-[13px] text-muted">
                  {[account.subtype ?? account.type, account.mask ? `••${account.mask}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>

              <ArrowRight
                className="hidden h-4 w-4 shrink-0 text-faint sm:block"
                aria-hidden="true"
              />

              {/* Mapping selector — shows all eligible existing accounts,
                    not just the suggested match. Disables accounts already
                    chosen in another row of this modal session to prevent a
                    single Account from being double-mapped. */}
              <div className="min-w-0 flex-1">
                <select
                  aria-label={`Match ${account.name} to`}
                  value={selections[account.plaidAccountId] ?? '__new__'}
                  onChange={(e) => handleSelect(account.plaidAccountId, e.target.value)}
                  className="h-11 w-full rounded-control border border-line-strong bg-bg px-3 text-base text-text focus:border-accent md:text-sm"
                >
                  <option value="__new__">Create a new account</option>
                  {(() => {
                    // Detect whether `id` is selected for any other Plaid
                    // account in this modal session — same check applied to
                    // both the suggested option and the regular eligible
                    // list to avoid silently double-mapping a single Account.
                    const isUsedElsewhere = (id: string) =>
                      Object.entries(selections).some(
                        ([plaidId, selectedId]) =>
                          plaidId !== account.plaidAccountId && selectedId === id
                      )

                    return (
                      <>
                        {account.suggestedMatch &&
                          (() => {
                            const sugId = account.suggestedMatch.id
                            const used = isUsedElsewhere(sugId)
                            return (
                              <option value={sugId} disabled={used}>
                                {account.suggestedMatch.name}
                                {used ? ' (already mapped)' : ' (suggested)'}
                              </option>
                            )
                          })()}
                        {eligibleAccounts
                          .filter((ea) => ea.id !== account.suggestedMatch?.id)
                          .map((ea) => {
                            const used = isUsedElsewhere(ea.id)
                            return (
                              <option key={ea.id} value={ea.id} disabled={used}>
                                {ea.name}
                                {used ? ' (already mapped)' : ''}
                              </option>
                            )
                          })}
                      </>
                    )
                  })()}
                </select>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Actions */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 pt-3"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
      >
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-chip px-3 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onSkip}
            disabled={isSubmitting}
            title="Create all accounts as new instead of matching existing ones"
            className="min-h-11 rounded-chip px-4 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50"
          >
            Skip matching
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className="inline-flex min-h-11 items-center gap-2 rounded-chip bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            Connect
          </button>
        </div>
      </div>
    </AccountLinkDialog>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import Link from 'next/link'
import { AppShell } from '@/components/shell/app-shell'
import {
  ChevronLeft,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Wallet,
  CreditCard,
  PiggyBank,
  TrendingUp,
  TrendingDown,
  Briefcase,
} from 'lucide-react'
import { AccountBadge } from '@/components/ui/account-badge'
import { LoadError } from '@/components/ui/load-error'
import { ActionButton, SettingsDialog } from '@/components/settings/settings-ui'
import { cn } from '@/lib/utils'
import {
  getAccountsWithCounts,
  createAccount,
  updateAccount,
  getAccountRemoval,
  deleteAccount,
} from '@/actions/finance'
import { AccountRole, AccountType } from '@prisma/client'
import { formatCurrencyPrecise } from '@/lib/finance/format'
import { plaidBalanceForAccount, SUBTYPE_OPTIONS, subtypeLabel } from '@/lib/finance/account-types'
import { ACCOUNT_CURRENCIES, BASE_CURRENCY, type AccountCurrency } from '@/lib/finance/currency'
import { invalidateLedger } from '@/hooks/report-queries'

// Derived from the server action so the row shape can't drift from the query.
// Note: serialize() converts Decimal/Date at runtime, but the declared types
// keep Prisma's Decimal — coerce numerics via Number() at the usage site.
type AccountWithCounts = Awaited<ReturnType<typeof getAccountsWithCounts>>[number]
type AccountRemoval = Awaited<ReturnType<typeof getAccountRemoval>>

/** "October 2026" for a YYYY-MM month, or the month of a YYYY-MM-DD day. */
const monthName = (month: string) =>
  new Date(`${month.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-CA', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

const ACCOUNT_TYPES: {
  value: AccountType
  label: string
  short: string
  icon: typeof Wallet
}[] = [
  { value: 'CASH', label: 'Cash', short: 'Cash', icon: PiggyBank },
  { value: 'CREDIT_CARD', label: 'Credit card', short: 'Credit card', icon: CreditCard },
  { value: 'INVESTMENT', label: 'Investment', short: 'Investment', icon: TrendingUp },
  { value: 'DEBT', label: 'Debt', short: 'Loan', icon: TrendingDown },
  { value: 'OTHER', label: 'Other', short: 'Other', icon: Briefcase },
]

/** What the money in an account is for (lib/finance/saving.ts). */
const ROLE_OPTIONS: { value: AccountRole; label: string }[] = [
  { value: 'SPENDING', label: 'Spending' },
  { value: 'SAVINGS', label: 'Savings' },
  { value: 'INVESTMENT', label: 'Investment' },
]

const CURRENCY_NAMES: Record<AccountCurrency, string> = {
  CAD: 'Canadian dollar',
  USD: 'US dollar',
  EUR: 'Euro',
  GBP: 'British pound',
}

const isAccountCurrency = (code: string): code is AccountCurrency =>
  (ACCOUNT_CURRENCIES as readonly string[]).includes(code)

const PRIMARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-chip bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50'
const SECONDARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-chip border border-line-strong px-5 text-sm font-medium text-text transition-colors hover:bg-surface-2 disabled:opacity-50'
const ICON_BUTTON =
  'inline-flex h-11 w-11 items-center justify-center rounded-chip text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-50'
const FIELD =
  'h-11 w-full rounded-control border border-line-strong bg-bg px-3 text-base text-text placeholder:text-faint focus:border-accent'
const LABEL = 'mb-1.5 block text-sm font-medium text-muted'

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<AccountWithCounts[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  // Modal states
  const [showAdd, setShowAdd] = useState(false)
  const [editing, setEditing] = useState<AccountWithCounts | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{
    account: AccountWithCounts
    removal: AccountRemoval
  } | null>(null)

  // Form states
  const [formName, setFormName] = useState('')
  const [formInstitution, setFormInstitution] = useState('')
  const [formType, setFormType] = useState<AccountType>('CASH')
  const [formSubtype, setFormSubtype] = useState('')
  const [formCurrency, setFormCurrency] = useState<AccountCurrency>(BASE_CURRENCY)
  const [formTracksCashflow, setFormTracksCashflow] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const queryClient = useQueryClient()

  const fetchData = async () => {
    try {
      const data = await getAccountsWithCounts()
      setAccounts(data)
      setLoadError(false)
    } catch (err) {
      console.error('Failed to load accounts:', err)
      setLoadError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
  }, [])

  const retryLoad = () => {
    setIsLoading(true)
    void fetchData()
  }

  /** After a write: this list, and every figure and picker already loaded elsewhere. */
  const refresh = async () => {
    void invalidateLedger(queryClient)
    await fetchData()
  }

  /** Subtype choices for a type. The edited account's own off-list value
   *  (legacy data) stays selectable — but only under its own type, so a
   *  type switch can't carry a wrong-vocabulary subtype across. */
  const subtypeOptions = (type: AccountType) => {
    const options = [...SUBTYPE_OPTIONS[type]]
    const legacy = editing?.type === type ? editing.subtype : null
    if (legacy && !options.includes(legacy)) options.push(legacy)
    return options
  }

  // Shared by both modals: selecting a type clears a subtype that isn't
  // valid for it.
  const applyTypeSelection = (type: AccountType) => {
    setFormType(type)
    setFormSubtype((prev) => (subtypeOptions(type).includes(prev) ? prev : ''))
  }

  // Add modal only: also auto-check tracksCashflow for CASH and
  // CREDIT_CARD. The edit modal must not silently change a saved setting.
  const handleTypeChange = (type: AccountType) => {
    applyTypeSelection(type)
    if (type === 'CASH' || type === 'CREDIT_CARD') {
      setFormTracksCashflow(true)
    }
  }

  const institutions = Array.from(
    new Set(accounts.map((a) => a.institution).filter((i): i is string => !!i))
  ).sort((a, b) => a.localeCompare(b))

  const handleAdd = () => {
    setFormName('')
    setFormInstitution('')
    setFormType('CASH')
    setFormSubtype('')
    setFormCurrency(BASE_CURRENCY)
    setFormTracksCashflow(true)
    setShowAdd(true)
  }

  const handleEdit = (account: AccountWithCounts) => {
    setEditing(account)
    setFormName(account.name)
    setFormInstitution(account.institution || '')
    setFormSubtype(account.subtype || '')
    setFormType(account.type)
    setFormCurrency(isAccountCurrency(account.currency) ? account.currency : BASE_CURRENCY)
    setFormTracksCashflow(account.tracksCashflow)
  }

  /**
   * The edit form offers a currency only where the server would take one: an
   * account no bank feeds, in a currency the list has (a legacy code stays).
   */
  const currencyEditable =
    editing !== null && editing.plaidAccounts.length === 0 && isAccountCurrency(editing.currency)

  const handleSave = async () => {
    if (!formName.trim()) return

    try {
      setIsSaving(true)
      if (editing) {
        await updateAccount(editing.id, {
          name: formName.trim(),
          type: formType,
          // null (not undefined) — Prisma skips undefined keys, so clearing
          // the field would otherwise silently keep the old value.
          institution: formInstitution.trim() || null,
          subtype: formSubtype.trim() || null,
          tracksCashflow: formTracksCashflow,
          // Sent only when it changed, so an untouched form never relabels an account.
          ...(currencyEditable && formCurrency !== editing.currency
            ? { currency: formCurrency }
            : {}),
        })
        setEditing(null)
      } else {
        await createAccount({
          name: formName.trim(),
          type: formType,
          institution: formInstitution.trim() || undefined,
          subtype: formSubtype.trim() || undefined,
          currency: formCurrency,
          tracksCashflow: formTracksCashflow,
        })
        setShowAdd(false)
      }
      await refresh()
    } catch (err) {
      console.error('Failed to save account:', err)
      toast.error('Could not save the account')
    } finally {
      setIsSaving(false)
    }
  }

  // The button stays enabled while this checks: disabling it would drop the
  // focus that the dialog gives back when it closes.
  const askDelete = async (account: AccountWithCounts) => {
    if (isDeleting) return
    try {
      setIsDeleting(true)
      setDeleteConfirm({ account, removal: await getAccountRemoval(account.id) })
    } catch (err) {
      console.error('Failed to check the account:', err)
      toast.error(`Could not open ${account.name}`)
    } finally {
      setIsDeleting(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteConfirm) return

    try {
      setIsDeleting(true)
      await deleteAccount(deleteConfirm.account.id)
      setDeleteConfirm(null)
      await refresh()
    } catch (err) {
      console.error('Failed to delete account:', err)
      toast.error(`Could not delete ${deleteConfirm.account.name}`)
    } finally {
      setIsDeleting(false)
    }
  }

  const [roleError, setRoleError] = useState<string | null>(null)
  const handleRoleChange = async (account: AccountWithCounts, role: AccountRole) => {
    const previous = account.role
    setRoleError(null)
    setAccounts((list) => list.map((a) => (a.id === account.id ? { ...a, role } : a)))
    try {
      await updateAccount(account.id, { role })
      void invalidateLedger(queryClient)
    } catch (err) {
      console.error('Failed to change role:', err)
      setAccounts((list) => list.map((a) => (a.id === account.id ? { ...a, role: previous } : a)))
      setRoleError(`Could not change the role of ${account.name}. Try again.`)
    }
  }

  const handleToggleActive = async (account: AccountWithCounts) => {
    try {
      await updateAccount(account.id, { isActive: !account.isActive })
      await refresh()
    } catch (err) {
      console.error('Failed to toggle:', err)
      toast.error(`Could not ${account.isActive ? 'hide' : 'show'} ${account.name}. Try again.`)
    }
  }

  const typeInfo = (type: string) => ACCOUNT_TYPES.find((t) => t.value === type)

  const renderForm = (mode: 'add' | 'edit') => {
    const onType = mode === 'add' ? handleTypeChange : applyTypeSelection
    const close = mode === 'add' ? () => setShowAdd(false) : () => setEditing(null)
    const prefix = `${mode}-account`
    return (
      <div className="flex flex-col gap-4">
        <fieldset>
          <legend className={LABEL}>Type</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ACCOUNT_TYPES.map((type) => {
              const selected = formType === type.value
              return (
                <button
                  type="button"
                  key={type.value}
                  aria-pressed={selected}
                  onClick={() => onType(type.value)}
                  className={cn(
                    'flex min-h-11 items-center justify-center gap-1.5 rounded-chip border px-3 text-sm transition-colors',
                    selected
                      ? 'border-accent bg-accent-soft font-medium text-text'
                      : 'border-line-strong text-muted hover:text-text'
                  )}
                >
                  <type.icon className="h-4 w-4" aria-hidden="true" />
                  {type.label}
                </button>
              )
            })}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${prefix}-name`} className={LABEL}>
            Name
          </label>
          <input
            id={`${prefix}-name`}
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="e.g. Main chequing"
            className={FIELD}
            autoFocus
          />
        </div>
        <div>
          <label htmlFor={`${prefix}-subtype`} className={LABEL}>
            Kind (optional)
          </label>
          <select
            id={`${prefix}-subtype`}
            value={formSubtype}
            onChange={(e) => setFormSubtype(e.target.value)}
            className={FIELD}
          >
            <option value="">Not set</option>
            {subtypeOptions(formType).map((s) => (
              <option key={s} value={s}>
                {subtypeLabel(s)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${prefix}-institution`} className={LABEL}>
            Bank or provider (optional)
          </label>
          <input
            id={`${prefix}-institution`}
            type="text"
            value={formInstitution}
            onChange={(e) => setFormInstitution(e.target.value)}
            placeholder="e.g. Tangerine"
            list={`${prefix}-institutions`}
            maxLength={100}
            className={FIELD}
          />
          <datalist id={`${prefix}-institutions`}>
            {institutions.map((i) => (
              <option key={i} value={i} />
            ))}
          </datalist>
        </div>
        {mode === 'add' || currencyEditable ? (
          <div>
            <label htmlFor={`${prefix}-currency`} className={LABEL}>
              Currency (optional)
            </label>
            <select
              id={`${prefix}-currency`}
              value={formCurrency}
              onChange={(e) => setFormCurrency(e.target.value as AccountCurrency)}
              aria-describedby={mode === 'edit' ? `${prefix}-currency-note` : undefined}
              className={FIELD}
            >
              {ACCOUNT_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code} · {CURRENCY_NAMES[code]}
                </option>
              ))}
            </select>
            {mode === 'edit' ? (
              <p id={`${prefix}-currency-note`} className="mt-1.5 text-[13px] text-muted">
                Changing this does not convert the transactions or balances already saved.
              </p>
            ) : null}
          </div>
        ) : null}
        {mode === 'add' ? (
          <p className="text-[13px] leading-relaxed text-muted">
            A new account has no balance yet. After adding it, enter its balance on the Accounts
            page under Month-end balances.
          </p>
        ) : null}
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={formTracksCashflow}
            onChange={(e) => setFormTracksCashflow(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-[15px] text-text">Track spending</span>
            <span className="text-[13px] text-muted">
              Include this account&rsquo;s transactions in spending and cash flow
            </span>
          </span>
        </label>
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={close}
            className={cn(SECONDARY_BUTTON, 'flex-1')}
            disabled={isSaving}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!formName.trim() || isSaving}
            className={cn(PRIMARY_BUTTON, 'flex-1')}
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : mode === 'add' ? (
              'Create'
            ) : (
              'Save'
            )}
          </button>
        </div>
      </div>
    )
  }

  return (
    <AppShell title="Connected accounts">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <Link
          href="/settings"
          className="inline-flex min-h-11 items-center gap-1 self-start rounded-chip pr-3 text-sm text-muted transition-colors hover:text-text"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Settings
        </Link>

        <section className="flex min-w-0 flex-col rounded-card border border-line bg-surface">
          <div className="flex items-center justify-between gap-3 border-b border-line py-3 pr-3 pl-5">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="text-lg font-semibold text-text">
                All accounts{' '}
                {isLoading || loadError ? null : (
                  <span className="font-normal text-muted">({accounts.length})</span>
                )}
              </h2>
              <p className="text-sm text-muted">
                Edit, hide or remove the accounts you track. The role says whether money in an
                account counts as saved or invested.
              </p>
            </div>
            <button type="button" onClick={handleAdd} className={cn(PRIMARY_BUTTON, 'px-4')}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </button>
          </div>

          {roleError ? (
            <p role="alert" className="border-b border-line px-5 py-3 text-sm text-negative">
              {roleError}
            </p>
          ) : null}
          <div className="divide-y divide-line">
            {isLoading ? (
              <div className="flex justify-center p-8">
                <Loader2
                  className="h-6 w-6 animate-spin text-muted"
                  aria-label="Loading accounts"
                />
              </div>
            ) : loadError ? (
              <LoadError title="Could not load your accounts" onRetry={retryLoad} />
            ) : accounts.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
                <Wallet className="h-6 w-6 text-muted" aria-hidden="true" />
                <p className="text-[15px] text-text">No accounts yet</p>
                <button type="button" onClick={handleAdd} className={SECONDARY_BUTTON}>
                  Add your first account
                </button>
              </div>
            ) : (
              accounts.map((account) => {
                const info = typeInfo(account.type)
                const plaid = account.plaidAccounts[0]
                const closedIn = account.closedAt ? monthName(String(account.closedAt)) : null
                const meta = [
                  closedIn ? `Closed ${closedIn}` : null,
                  info?.short,
                  account.subtype ? subtypeLabel(account.subtype) : null,
                  account._count.transactions > 0
                    ? `${account._count.transactions} transactions`
                    : null,
                  account._count.snapshots > 0 ? `${account._count.snapshots} snapshots` : null,
                  account.tracksCashflow ? 'Tracks spending' : null,
                  plaid ? 'Synced with Plaid' : null,
                ].filter(Boolean)
                return (
                  <div
                    key={account.id}
                    className={cn(
                      'flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
                      !account.isActive && 'opacity-60'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <AccountBadge
                        institution={account.institution || account.name}
                        label={account.institution ?? 'Manual account'}
                      />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate text-[15px] font-medium text-text">
                            {account.name}
                          </span>
                          {plaid?.mask && (
                            <span className="shrink-0 text-[13px] text-muted">••{plaid.mask}</span>
                          )}
                          {plaid?.balanceCurrent != null && (
                            <span className="ml-auto shrink-0 text-[15px] text-text tabular-nums sm:hidden">
                              {formatCurrencyPrecise(
                                plaidBalanceForAccount(
                                  account.type,
                                  plaid.type,
                                  Number(plaid.balanceCurrent)
                                ),
                                account.currency
                              )}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-2 text-[13px] text-muted">
                          {account.institution && (
                            <span data-institution={account.institution}>
                              {account.institution}
                            </span>
                          )}
                          {meta.map((m) => (
                            <span key={m}>
                              <span aria-hidden="true">· </span>
                              {m}
                            </span>
                          ))}
                          {account.currency !== 'CAD' && (
                            <span>
                              <span aria-hidden="true">· </span>
                              {account.currency}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                      {plaid?.balanceCurrent != null && (
                        <span className="mr-2 hidden text-[15px] text-text tabular-nums sm:inline">
                          {formatCurrencyPrecise(
                            plaidBalanceForAccount(
                              account.type,
                              plaid.type,
                              Number(plaid.balanceCurrent)
                            ),
                            account.currency
                          )}
                        </span>
                      )}
                      <select
                        aria-label={`Role of ${account.name}`}
                        value={account.role}
                        onChange={(e) => handleRoleChange(account, e.target.value as AccountRole)}
                        className="h-11 rounded-chip border border-line-strong bg-bg px-3 text-base text-text focus:border-accent md:text-sm"
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      {!closedIn && (
                        <button
                          type="button"
                          onClick={() => handleToggleActive(account)}
                          aria-pressed={account.isActive}
                          title={account.isActive ? 'Hide this account' : 'Show this account'}
                          className={cn(
                            'min-h-11 rounded-chip border px-4 text-sm transition-colors',
                            account.isActive
                              ? 'border-positive/40 text-positive hover:bg-positive-soft'
                              : 'border-line-strong text-muted hover:bg-surface-2'
                          )}
                        >
                          {account.isActive ? 'Active' : 'Inactive'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEdit(account)}
                        aria-label={`Edit ${account.name}`}
                        className={ICON_BUTTON}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                      {(account.isActive || !closedIn) && (
                        <button
                          type="button"
                          onClick={() => askDelete(account)}
                          aria-label={`Delete ${account.name}`}
                          className={cn(ICON_BUTTON, 'hover:text-negative')}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>
      </div>

      <SettingsDialog
        open={showAdd}
        onOpenChange={setShowAdd}
        dismissable={!isSaving}
        title="New account"
      >
        {renderForm('add')}
      </SettingsDialog>

      <SettingsDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        dismissable={!isSaving}
        title="Edit account"
      >
        {renderForm('edit')}
      </SettingsDialog>

      <SettingsDialog
        open={deleteConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null)
        }}
        dismissable={!isDeleting}
        title={
          deleteConfirm && deleteConfirm.removal.kind !== 'linked'
            ? `Delete “${deleteConfirm.account.name}”?`
            : 'Can’t delete yet'
        }
        footer={
          deleteConfirm?.removal.kind === 'linked' ? (
            <>
              <ActionButton onClick={() => setDeleteConfirm(null)}>OK</ActionButton>
              <Link href="/settings" className={PRIMARY_BUTTON}>
                Go to Settings
              </Link>
            </>
          ) : (
            <>
              <ActionButton onClick={() => setDeleteConfirm(null)} disabled={isDeleting}>
                Cancel
              </ActionButton>
              <ActionButton variant="danger" onClick={handleDelete} disabled={isDeleting}>
                {isDeleting ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : null}
                Delete account
              </ActionButton>
            </>
          )
        }
      >
        {deleteConfirm ? <RemovalNote {...deleteConfirm} /> : null}
      </SettingsDialog>
    </AppShell>
  )
}

/** What deleting this account does, or why it can't be deleted yet. */
function RemovalNote({
  account,
  removal,
}: {
  account: AccountWithCounts
  removal: AccountRemoval
}) {
  if (removal.kind === 'linked') {
    // Plaid-linked: hard block. No force-delete option.
    return (
      <>
        <p className="text-[15px] text-text">
          &ldquo;{account.name}&rdquo; is connected to Plaid
          {removal.institutions.length > 0 && <> via {removal.institutions.join(', ')}</>}.
        </p>
        <p className="text-sm leading-relaxed text-muted">
          Disconnect this bank in{' '}
          <Link href="/settings" className="text-accent hover:text-accent-hover">
            Settings › Connections
          </Link>{' '}
          first. Disconnecting removes <span className="text-text">all accounts</span> linked to
          that bank, not just this one. Transactions and balance history are kept. Then come back
          here to delete the account.
        </p>
      </>
    )
  }
  if (removal.kind === 'delete') {
    return (
      <p className="text-[15px] text-text">
        This account has no transactions or balances, so it is removed completely.
      </p>
    )
  }
  return (
    <>
      <p className="text-[15px] text-text">
        {removal.reviewed ? (
          <>
            It will be closed and hidden. Net worth and reports keep it through{' '}
            {monthName(removal.keptThrough)} and stop counting it after that.
          </>
        ) : (
          <>
            It will be closed and hidden. No month has been reviewed yet, so net worth and reports
            stop counting it.
          </>
        )}
      </p>
      <p className="text-sm text-muted">
        {removal.excluding > 0 && (
          <>
            {removal.excluding}
            {removal.reviewed ? ' later ' : ' '}
            {removal.excluding === 1
              ? 'transaction will be excluded'
              : 'transactions will be excluded'}{' '}
            from every total.{' '}
          </>
        )}
        Its transactions and balances are kept.
      </p>
    </>
  )
}

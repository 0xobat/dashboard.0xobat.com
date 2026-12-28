'use client'

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  CheckCircle2,
  History,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Workflow,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { AppShell } from '@/components/shell/app-shell'
import { Segmented } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import { invalidateLedger } from '@/hooks/report-queries'
import { errorText } from '@/lib/error-text'
import {
  ActionButton,
  BackLink,
  Field,
  IconButton,
  SettingsDialog,
  StatusToggle,
  fieldClass,
} from '@/components/settings/settings-ui'
import {
  getRules,
  createRule,
  updateRule,
  deleteRule,
  testPattern,
  applyRuleToPast,
  type RuleInput,
} from '@/actions/categorization-rules'
import { getAccounts, getCategories } from '@/actions/finance'

type CategoryType = 'INCOME' | 'FIXED' | 'INVESTMENT' | 'PERSONAL' | 'TRANSFER'
type RuleField = 'MERCHANT' | 'STATEMENT'
type MatchType = 'CONTAINS' | 'EXACT' | 'REGEX'
type AmountOp = 'EQ' | 'GT' | 'LT'

interface Category {
  id: string
  name: string
  type: CategoryType
}

type GroupedCategories = Record<CategoryType, Category[]>

interface AccountOption {
  id: string
  name: string
}

interface Rule {
  id: string
  pattern: string
  field: RuleField
  matchType: MatchType
  amountOp: AmountOp | null
  amountValue: string | null
  accountId: string | null
  categoryId: string
  priority: number
  isSystem: boolean
  isActive: boolean
  category: { id: string; name: string; type: CategoryType }
  account: { id: string; name: string } | null
}

const CATEGORY_GROUPS: { key: CategoryType; label: string }[] = [
  { key: 'INCOME', label: 'Income' },
  { key: 'FIXED', label: 'Fixed' },
  { key: 'PERSONAL', label: 'Personal' },
  { key: 'INVESTMENT', label: 'Investment' },
  { key: 'TRANSFER', label: 'Transfer' },
]

const FIELDS: { value: RuleField; label: string }[] = [
  { value: 'MERCHANT', label: 'Merchant' },
  { value: 'STATEMENT', label: 'Statement text' },
]

const MATCH_TYPES: { value: MatchType; label: string }[] = [
  { value: 'CONTAINS', label: 'Contains' },
  { value: 'EXACT', label: 'Exactly' },
]

const MATCH_LABEL: Record<MatchType, string> = {
  CONTAINS: 'Contains',
  EXACT: 'Exactly',
  REGEX: 'Regex (retired, never matches)',
}

const AMOUNT_OPS: { value: AmountOp | ''; label: string }[] = [
  { value: '', label: 'Any amount' },
  { value: 'EQ', label: 'Equal to' },
  { value: 'GT', label: 'Greater than' },
  { value: 'LT', label: 'Less than' },
]

const OP_SYMBOL: Record<AmountOp, string> = { EQ: '=', GT: '>', LT: '<' }

interface FormState {
  pattern: string
  field: RuleField
  matchType: MatchType
  categoryId: string
  accountId: string
  amountOp: AmountOp | ''
  amountValue: string
  priority: number
}

const EMPTY_FORM: FormState = {
  pattern: '',
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  categoryId: '',
  accountId: '',
  amountOp: '',
  amountValue: '',
  priority: 100,
}

function describeRule(rule: Rule): string {
  const parts = [
    `${rule.field === 'STATEMENT' ? 'Statement' : 'Merchant'} · ${MATCH_LABEL[rule.matchType]}`,
  ]
  if (rule.amountOp && rule.amountValue !== null) {
    parts.push(`Amount ${OP_SYMBOL[rule.amountOp]} ${rule.amountValue}`)
  }
  if (rule.account) parts.push(rule.account.name)
  parts.push(`Priority ${rule.priority}`)
  return parts.join(' · ')
}

export default function RulesPage() {
  const [rules, setRules] = useState<Rule[]>([])
  const [categories, setCategories] = useState<GroupedCategories | null>(null)
  const [accounts, setAccounts] = useState<AccountOption[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [formOpen, setFormOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<Rule | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const [deleting, setDeleting] = useState<Rule | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const [applying, setApplying] = useState<Rule | null>(null)
  const [isApplying, setIsApplying] = useState(false)

  const [testText, setTestText] = useState('')
  const [testResult, setTestResult] = useState<{ matches: boolean; error?: string } | null>(null)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    setFormError(null)
    if (key === 'pattern' || key === 'matchType') setTestResult(null)
  }

  const queryClient = useQueryClient()

  const fetchData = async () => {
    try {
      const [rulesData, categoriesData, accountsData] = await Promise.all([
        getRules(),
        getCategories(),
        getAccounts(),
      ])
      setRules(rulesData as unknown as Rule[])
      setCategories(categoriesData as unknown as GroupedCategories)
      setAccounts(accountsData.map((a) => ({ id: a.id, name: a.name })))
      setLoadError(false)
    } catch (err) {
      console.error('Failed to load data:', err)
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

  const openForm = (rule: Rule | null) => {
    setEditingRule(rule)
    setForm(
      rule
        ? {
            pattern: rule.pattern,
            field: rule.field,
            matchType: rule.matchType,
            categoryId: rule.categoryId,
            accountId: rule.accountId ?? '',
            amountOp: rule.amountOp ?? '',
            amountValue: rule.amountValue ?? '',
            priority: rule.priority,
          }
        : EMPTY_FORM
    )
    setFormError(null)
    setTestText('')
    setTestResult(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setEditingRule(null)
  }

  const handleSave = async () => {
    if (!form.pattern.trim() || !form.categoryId) return
    const input: RuleInput = {
      pattern: form.pattern.trim(),
      field: form.field,
      matchType: form.matchType,
      categoryId: form.categoryId,
      priority: form.priority,
      accountId: form.accountId || null,
      amountOp: form.amountOp || null,
      amountValue: form.amountOp ? form.amountValue : null,
    }
    try {
      setIsSaving(true)
      if (editingRule) await updateRule(editingRule.id, input)
      else await createRule(input)
      closeForm()
      await fetchData()
    } catch (err) {
      setFormError(errorText(err, 'Could not save the rule. Try again.'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    try {
      setIsDeleting(true)
      await deleteRule(deleting.id)
      setDeleting(null)
      await fetchData()
    } catch (err) {
      console.error('Failed to delete rule:', err)
      toast.error('Could not delete the rule. Try again.')
    } finally {
      setIsDeleting(false)
    }
  }

  const handleToggleActive = async (rule: Rule) => {
    try {
      await updateRule(rule.id, { isActive: !rule.isActive })
      await fetchData()
    } catch (err) {
      console.error('Failed to toggle rule:', err)
      toast.error(`Could not turn the rule ${rule.isActive ? 'off' : 'on'}. Try again.`)
    }
  }

  const handleApply = async () => {
    if (!applying) return
    try {
      setIsApplying(true)
      const { updated } = await applyRuleToPast(applying.id)
      void invalidateLedger(queryClient)
      toast.success(
        updated === 0
          ? 'No past transactions needed a change'
          : `Recategorised ${updated} past transaction${updated === 1 ? '' : 's'}`
      )
      setApplying(null)
    } catch (err) {
      toast.error(errorText(err, 'Could not apply the rule. Try again.'))
    } finally {
      setIsApplying(false)
    }
  }

  const handleTest = async () => {
    if (!testText.trim() || !form.pattern.trim()) return
    try {
      setTestResult(await testPattern(form.pattern, form.matchType, testText))
    } catch (err) {
      console.error('Failed to test pattern:', err)
      setTestResult({ matches: false, error: 'Could not test the pattern. Try again.' })
    }
  }

  const amountMissing = form.amountOp !== '' && !form.amountValue.trim()

  return (
    <AppShell
      title="Rules"
      actions={
        <IconButton label="Add rule" onClick={() => openForm(null)}>
          <Plus size={20} aria-hidden="true" />
        </IconButton>
      }
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div>
          <BackLink />
          <p className="text-sm text-muted">
            Rules set the category of imported transactions whose text matches. Higher priority
            rules are checked first. On the same text, the rule with the narrower conditions goes
            first.
          </p>
        </div>

        {isLoading ? (
          <ListSkeleton items={4} />
        ) : loadError ? (
          <div className="rounded-card border border-line bg-surface">
            <LoadError title="Could not load your rules" onRetry={retryLoad} />
          </div>
        ) : rules.length === 0 ? (
          <div className="rounded-card border border-line bg-surface">
            <EmptyState
              icon={Workflow}
              title="No rules yet"
              description="Create a rule so matching transactions are categorised for you."
              action={
                <ActionButton variant="primary" onClick={() => openForm(null)}>
                  <Plus size={16} aria-hidden="true" />
                  Add rule
                </ActionButton>
              }
            />
          </div>
        ) : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {rules.map((rule) => (
                <li
                  key={rule.id}
                  className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={`flex min-w-0 items-center gap-2 text-base ${rule.isActive ? 'text-text' : 'text-muted'}`}
                    >
                      <span className="min-w-0 truncate">&ldquo;{rule.pattern}&rdquo;</span>
                      <ArrowRight size={16} className="shrink-0 text-faint" aria-hidden="true" />
                      <span className="sr-only">sets category</span>
                      <span className="max-w-[45%] shrink-0 truncate">{rule.category.name}</span>
                    </span>
                    <span className="truncate text-[13px] text-muted">{describeRule(rule)}</span>
                  </div>
                  <div className="-ml-1 flex items-center gap-1 sm:ml-0">
                    <StatusToggle
                      on={rule.isActive}
                      onLabel="On"
                      offLabel="Off"
                      label={`Rule for ${rule.pattern}`}
                      onClick={() => handleToggleActive(rule)}
                    />
                    <span className="flex-1 sm:hidden" />
                    <IconButton
                      label={`Apply rule for ${rule.pattern} to past transactions`}
                      onClick={() => setApplying(rule)}
                      disabled={!rule.isActive}
                    >
                      <History size={18} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={`Edit rule for ${rule.pattern}`}
                      onClick={() => openForm(rule)}
                    >
                      <Pencil size={18} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={`Delete rule for ${rule.pattern}`}
                      onClick={() => setDeleting(rule)}
                      className="hover:text-negative"
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ul>
            <div>
              <ActionButton onClick={() => openForm(null)}>
                <Plus size={16} aria-hidden="true" />
                Add rule
              </ActionButton>
            </div>
          </>
        )}
      </div>

      <SettingsDialog
        open={applying !== null}
        onOpenChange={(open) => {
          if (!open) setApplying(null)
        }}
        dismissable={!isApplying}
        title="Apply to past transactions?"
        description={
          applying ? (
            <>
              Every past transaction matching &ldquo;{applying.pattern}&rdquo; moves to{' '}
              {applying.category.name}. Categories you set by hand are kept, and so are transactions
              another rule goes first on.
            </>
          ) : null
        }
        footer={
          <>
            <ActionButton onClick={() => setApplying(null)} disabled={isApplying}>
              Cancel
            </ActionButton>
            <ActionButton variant="primary" onClick={handleApply} disabled={isApplying}>
              {isApplying ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              Apply
            </ActionButton>
          </>
        }
      />

      <SettingsDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        dismissable={!isDeleting}
        title="Delete this rule?"
        description={
          deleting ? (
            <>
              New transactions matching &ldquo;{deleting.pattern}&rdquo; will no longer go to{' '}
              {deleting.category.name}. Past transactions keep their category.
            </>
          ) : null
        }
        footer={
          <>
            <ActionButton onClick={() => setDeleting(null)} disabled={isDeleting}>
              Cancel
            </ActionButton>
            <ActionButton variant="danger" onClick={handleDelete} disabled={isDeleting}>
              {isDeleting ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              Delete
            </ActionButton>
          </>
        }
      />

      <SettingsDialog
        open={formOpen}
        onOpenChange={(open) => {
          if (!open) closeForm()
        }}
        dismissable={!isSaving}
        title={editingRule ? 'Edit rule' : 'New rule'}
        footer={
          <>
            <ActionButton onClick={closeForm} disabled={isSaving}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="primary"
              onClick={handleSave}
              disabled={!form.pattern.trim() || !form.categoryId || amountMissing || isSaving}
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              {editingRule ? 'Save' : 'Create'}
            </ActionButton>
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">Match on</span>
          <Segmented
            options={FIELDS}
            value={form.field}
            onChange={(v) => set('field', v)}
            size="sm"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">Match type</span>
          <Segmented
            options={MATCH_TYPES}
            value={form.matchType}
            onChange={(v) => set('matchType', v)}
            size="sm"
          />
        </div>

        <Field
          label="Pattern"
          htmlFor="rule-pattern"
          hint="Case, accents, punctuation and extra spaces are ignored."
        >
          <input
            id="rule-pattern"
            type="text"
            value={form.pattern}
            onChange={(e) => set('pattern', e.target.value)}
            placeholder="For example, wealthsimple"
            className={fieldClass}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>

        <Field label="Category" htmlFor="rule-category">
          <select
            id="rule-category"
            value={form.categoryId}
            onChange={(e) => set('categoryId', e.target.value)}
            className={fieldClass}
          >
            <option value="">Choose a category</option>
            {categories &&
              CATEGORY_GROUPS.map((group) =>
                (categories[group.key] ?? []).length > 0 ? (
                  <optgroup key={group.key} label={group.label}>
                    {categories[group.key].map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null
              )}
          </select>
        </Field>

        <Field label="Account" htmlFor="rule-account">
          <select
            id="rule-account"
            value={form.accountId}
            onChange={(e) => set('accountId', e.target.value)}
            className={fieldClass}
          >
            <option value="">Any account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Amount"
          htmlFor="rule-amount-op"
          hint={
            form.amountOp
              ? 'Signed: money out is negative, so a purchase over 50 is less than -50.'
              : undefined
          }
        >
          <div className="flex gap-2">
            <select
              id="rule-amount-op"
              value={form.amountOp}
              onChange={(e) => set('amountOp', e.target.value as AmountOp | '')}
              className={`${fieldClass} ${form.amountOp ? 'w-auto flex-1' : ''}`}
            >
              {AMOUNT_OPS.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
            {form.amountOp ? (
              <input
                aria-label="Amount value"
                type="text"
                inputMode="decimal"
                value={form.amountValue}
                onChange={(e) => set('amountValue', e.target.value)}
                placeholder="-50.00"
                className={`${fieldClass} min-w-0 flex-1 tabular-nums`}
              />
            ) : null}
          </div>
        </Field>

        <Field label="Priority" htmlFor="rule-priority" hint="Higher numbers are checked first.">
          <input
            id="rule-priority"
            type="number"
            inputMode="numeric"
            value={form.priority}
            onChange={(e) => set('priority', parseInt(e.target.value) || 0)}
            className={fieldClass}
          />
        </Field>

        {formError ? (
          <p role="alert" className="flex items-center gap-2 text-sm text-negative">
            <XCircle size={16} aria-hidden="true" />
            {formError}
          </p>
        ) : null}

        <div className="flex flex-col gap-1.5 border-t border-line pt-4">
          <label htmlFor="rule-test" className="text-sm font-medium text-muted">
            Try the pattern on a description
          </label>
          <div className="flex gap-2">
            <input
              id="rule-test"
              type="text"
              value={testText}
              onChange={(e) => {
                setTestText(e.target.value)
                setTestResult(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleTest()
              }}
              placeholder="Paste a transaction description"
              className={`${fieldClass} min-w-0 flex-1`}
            />
            <ActionButton
              onClick={handleTest}
              disabled={!testText.trim() || !form.pattern.trim()}
              aria-label="Test pattern"
            >
              <Search size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Test</span>
            </ActionButton>
          </div>
          {testResult && (
            <p
              role="status"
              className={`flex items-center gap-2 text-sm ${
                testResult.error
                  ? 'text-negative'
                  : testResult.matches
                    ? 'text-positive'
                    : 'text-muted'
              }`}
            >
              {testResult.error ? (
                <>
                  <XCircle size={16} aria-hidden="true" />
                  {testResult.error}
                </>
              ) : testResult.matches ? (
                <>
                  <CheckCircle2 size={16} aria-hidden="true" />
                  Matches
                </>
              ) : (
                <>
                  <XCircle size={16} aria-hidden="true" />
                  No match
                </>
              )}
            </p>
          )}
        </div>
      </SettingsDialog>
    </AppShell>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LayoutGrid, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { AppShell } from '@/components/shell/app-shell'
import { Segmented } from '@/components/ui/segmented'
import { Chip } from '@/components/ui/chip'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import { invalidateLedger } from '@/hooks/report-queries'
import type { BudgetBucket } from '@prisma/client'
import {
  bucketChoices,
  bucketLabel,
  bucketOf,
  bucketSummary,
  newCategoryDefaults,
  type BudgetMoveSource,
} from '@/lib/finance/budget-buckets'
import { categoryMoveHint } from '@/lib/finance/category-move'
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
  getCategoriesWithCounts,
  createCategory,
  updateCategory,
  deleteCategory,
} from '@/actions/finance'

type CategoryType = 'INCOME' | 'FIXED' | 'INVESTMENT' | 'PERSONAL' | 'TRANSFER'

interface Category extends BudgetMoveSource {
  id: string
  name: string
  sortOrder: number
  _count: {
    transactions: number
  }
}

const CATEGORY_TYPES: { value: CategoryType; label: string }[] = [
  { value: 'INCOME', label: 'Income' },
  { value: 'FIXED', label: 'Fixed' },
  { value: 'INVESTMENT', label: 'Investment' },
  { value: 'PERSONAL', label: 'Personal' },
  { value: 'TRANSFER', label: 'Transfer' },
]

const typeLabel = (type: CategoryType) =>
  CATEGORY_TYPES.find((t) => t.value === type)?.label ?? type

/** One line on what each Budget bucket is for. */
const BUCKET_HELP: Record<BudgetBucket, string> = {
  FIXED: 'Bills that cost about the same each month. Runway divides by these.',
  BUILD: 'Money moved into savings and investments.',
  GOALS: 'Money set aside for a goal.',
  SPENDING: 'Everything else. The weekly allowance spends from here.',
}

/**
 * The one Budget bucket control, in the new and edit dialogs. `automatic` is
 * the bucket the category gets when none is picked by hand; null keeps it off
 * the Budget screen.
 */
function BucketField({
  id,
  type,
  value,
  automatic,
  onChange,
  disabled,
}: {
  id: string
  type: CategoryType
  value: BudgetBucket | null
  automatic: BudgetBucket | null
  onChange: (bucket: BudgetBucket | null) => void
  disabled: boolean
}) {
  const choices = bucketChoices(type)
  if (choices.length === 0) {
    return (
      <p className="text-[13px] text-muted">
        {typeLabel(type)} categories are not on the Budget screen, so they have no budget bucket.
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        Budget bucket
      </label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(e) => onChange((e.target.value || null) as BudgetBucket | null)}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        className={fieldClass}
      >
        <option value="">
          {automatic ? `Automatic (${bucketLabel(automatic)})` : 'Automatic (not on Budget)'}
        </option>
        {choices.map((b) => (
          <option key={b} value={b}>
            {bucketLabel(b)}
          </option>
        ))}
      </select>
      <dl id={`${id}-help`} className="flex flex-col gap-1 text-[13px] text-muted">
        <div>
          <dt className="inline font-medium text-text">Automatic</dt>{' '}
          <dd className="inline">
            {automatic
              ? `Follows the category’s type: ${bucketLabel(automatic)} for this one.`
              : 'Keeps this category off the Budget screen.'}
          </dd>
        </div>
        {choices.map((b) => (
          <div key={b}>
            <dt className="inline font-medium text-text">{bucketLabel(b)}</dt>{' '}
            <dd className="inline">{BUCKET_HELP[b]}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [activeTab, setActiveTab] = useState<CategoryType>('INCOME')

  // Modal states
  const [showAddModal, setShowAddModal] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [deleting, setDeleting] = useState<Category | null>(null)
  const [moveTo, setMoveTo] = useState<string | null>(null)

  // Form states
  const [formName, setFormName] = useState('')
  const [formType, setFormType] = useState<CategoryType>('INCOME')
  // Null is Automatic.
  const [formBucket, setFormBucket] = useState<BudgetBucket | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const queryClient = useQueryClient()

  const fetchCategories = async () => {
    try {
      const data = await getCategoriesWithCounts()
      setCategories(data as Category[])
      setLoadError(false)
    } catch (err) {
      console.error('Failed to load categories:', err)
      setLoadError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchCategories()
  }, [])

  const retryLoad = () => {
    setIsLoading(true)
    void fetchCategories()
  }

  /** What a refused save says, with the clash spelled out when the name is taken. */
  const refusal = (result: { code: string; error: string }, type: CategoryType) =>
    result.code === 'DUPLICATE_NAME'
      ? `You already have ${type === 'INCOME' || type === 'INVESTMENT' ? 'an' : 'a'} ${typeLabel(type).toLowerCase()} category named “${formName.trim()}”`
      : result.error

  /** After a write: this list, and every picker and figure already loaded elsewhere. */
  const refresh = async () => {
    void invalidateLedger(queryClient)
    await fetchCategories()
  }

  const handleAdd = () => {
    setFormName('')
    setFormError(null)
    setFormType(activeTab)
    setFormBucket(null)
    setShowAddModal(true)
  }

  const handleEdit = (category: Category) => {
    setEditingCategory(category)
    setFormName(category.name)
    setFormBucket(category.bucket)
    setFormError(null)
  }

  /** A bucket the new type cannot take goes back to Automatic. */
  const pickType = (type: CategoryType) => {
    setFormType(type)
    if (formBucket && !bucketChoices(type).includes(formBucket)) setFormBucket(null)
  }

  const handleSaveNew = async () => {
    if (!formName.trim()) return

    try {
      setIsSaving(true)
      setFormError(null)
      const result = await createCategory({
        name: formName.trim(),
        type: formType,
        bucket: formBucket,
      })
      if (!result.success) {
        setFormError(refusal(result, formType))
        return
      }
      setShowAddModal(false)
      await refresh()
    } catch (err) {
      console.error('Failed to create category:', err)
      setFormError(errorText(err, 'Could not create the category. Try again.'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleSaveEdit = async () => {
    if (!editingCategory || !formName.trim()) return

    try {
      setIsSaving(true)
      setFormError(null)
      const result = await updateCategory(editingCategory.id, {
        name: formName.trim(),
        // Sent only when changed, so a rename never touches the bucket.
        ...(formBucket !== editingCategory.bucket ? { bucket: formBucket } : {}),
      })
      if (!result.success) {
        setFormError(refusal(result, editingCategory.type))
        return
      }
      setEditingCategory(null)
      await refresh()
    } catch (err) {
      console.error('Failed to update category:', err)
      setFormError(errorText(err, 'Could not save the category. Try again.'))
    } finally {
      setIsSaving(false)
    }
  }

  const askDelete = (category: Category) => {
    setMoveTo(null)
    setDeleting(category)
  }

  const handleDelete = async () => {
    if (!deleting) return

    try {
      setIsDeleting(true)
      const result = await deleteCategory(deleting.id, doomedCount > 0 ? moveTo : null)
      if (result.success) setDeleting(null)
      else toast.error(result.error)
      // Refreshed on a refusal too: the count shown may be out of date.
      await refresh()
    } catch (err) {
      console.error('Failed to delete category:', err)
      toast.error(`Could not delete ${deleting.name}`)
    } finally {
      setIsDeleting(false)
    }
  }

  const handleToggleActive = async (category: Category) => {
    try {
      const result = await updateCategory(category.id, { isActive: !category.isActive })
      if (!result.success) toast.error(result.error)
      await refresh()
    } catch (err) {
      console.error('Failed to toggle category:', err)
      toast.error(`Could not ${category.isActive ? 'hide' : 'show'} ${category.name}. Try again.`)
    }
  }

  // The live row, so a refresh after a refusal shows the new count.
  const doomed = deleting && (categories.find((c) => c.id === deleting.id) ?? deleting)
  const doomedCount = doomed?._count.transactions ?? 0
  const moveTarget = categories.find((c) => c.id === moveTo)

  const filteredCategories = categories.filter((c) => c.type === activeTab)

  return (
    <AppShell
      title="Categories"
      actions={
        <IconButton label="Add category" onClick={handleAdd}>
          <Plus size={20} aria-hidden="true" />
        </IconButton>
      }
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div>
          <BackLink />
          <p className="text-sm text-muted">
            Categories group your transactions in reports and budgets. Each expense or investment
            category sits in one Budget bucket; edit a category to change it. Hidden categories stay
            on past transactions but are not offered for new ones.
          </p>
        </div>

        <Segmented
          options={CATEGORY_TYPES.map((type) => ({
            value: type.value,
            label:
              isLoading || loadError
                ? type.label
                : `${type.label} ${categories.filter((c) => c.type === type.value).length}`,
          }))}
          value={activeTab}
          onChange={setActiveTab}
          size="sm"
        />

        {isLoading ? (
          <ListSkeleton items={4} />
        ) : loadError ? (
          <div className="rounded-card border border-line bg-surface">
            <LoadError title="Could not load your categories" onRetry={retryLoad} />
          </div>
        ) : filteredCategories.length === 0 ? (
          <div className="rounded-card border border-line bg-surface">
            <EmptyState
              icon={LayoutGrid}
              title={`No ${typeLabel(activeTab).toLowerCase()} categories`}
              description="Add one to start sorting these transactions."
              action={
                <ActionButton variant="primary" onClick={handleAdd}>
                  <Plus size={16} aria-hidden="true" />
                  Add category
                </ActionButton>
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {filteredCategories.map((category) => (
              <li
                key={category.id}
                className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={`truncate text-base ${category.isActive ? 'text-text' : 'text-muted'}`}
                  >
                    {category.name}
                  </span>
                  <span className="text-[13px] text-muted">
                    {category._count.transactions}{' '}
                    {category._count.transactions === 1 ? 'transaction' : 'transactions'}
                    {bucketSummary(category) ? ` · ${bucketSummary(category)}` : null}
                  </span>
                </div>
                <div className="-ml-1 flex items-center gap-1 sm:ml-0">
                  <StatusToggle
                    on={category.isActive}
                    label={`${category.name} shown for new transactions`}
                    offLabel="Hidden"
                    onClick={() => handleToggleActive(category)}
                  />
                  <span className="flex-1 sm:hidden" />
                  <IconButton label={`Edit ${category.name}`} onClick={() => handleEdit(category)}>
                    <Pencil size={18} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Delete ${category.name}`}
                    onClick={() => askDelete(category)}
                    className="hover:text-negative"
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}

        {!isLoading && !loadError && filteredCategories.length > 0 ? (
          <div>
            <ActionButton onClick={handleAdd}>
              <Plus size={16} aria-hidden="true" />
              Add {typeLabel(activeTab).toLowerCase()} category
            </ActionButton>
          </div>
        ) : null}
      </div>

      <SettingsDialog
        open={showAddModal}
        onOpenChange={setShowAddModal}
        dismissable={!isSaving}
        title="New category"
        footer={
          <>
            <ActionButton onClick={() => setShowAddModal(false)} disabled={isSaving}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="primary"
              onClick={handleSaveNew}
              disabled={!formName.trim() || isSaving}
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              Create
            </ActionButton>
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted" id="new-category-type">
            Type
          </span>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="new-category-type">
            {CATEGORY_TYPES.map((type) => (
              <Chip
                key={type.value}
                selected={formType === type.value}
                onClick={() => pickType(type.value)}
              >
                {type.label}
              </Chip>
            ))}
          </div>
        </div>
        <Field label="Name" htmlFor="new-category-name">
          <input
            id="new-category-name"
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveNew()
            }}
            placeholder="For example, Groceries"
            className={fieldClass}
            autoFocus
          />
        </Field>
        <BucketField
          id="new-category-bucket"
          type={formType}
          value={formBucket}
          automatic={bucketOf({
            type: formType,
            variability: null,
            excludeFromBudget: false,
            ...newCategoryDefaults(formType, null),
          })}
          onChange={setFormBucket}
          disabled={isSaving}
        />
        {formError ? (
          <p role="alert" className="text-sm text-negative">
            {formError}
          </p>
        ) : null}
      </SettingsDialog>

      <SettingsDialog
        open={editingCategory !== null}
        onOpenChange={(open) => {
          if (!open) setEditingCategory(null)
        }}
        dismissable={!isSaving}
        title="Edit category"
        description={
          editingCategory
            ? `${typeLabel(editingCategory.type)} category. The type can't be changed.`
            : undefined
        }
        footer={
          <>
            <ActionButton onClick={() => setEditingCategory(null)} disabled={isSaving}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="primary"
              onClick={handleSaveEdit}
              disabled={!formName.trim() || isSaving}
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              Save
            </ActionButton>
          </>
        }
      >
        <Field label="Name" htmlFor="edit-category-name">
          <input
            id="edit-category-name"
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveEdit()
            }}
            className={fieldClass}
            autoFocus
          />
        </Field>
        {editingCategory ? (
          <BucketField
            id="edit-category-bucket"
            type={editingCategory.type}
            value={formBucket}
            automatic={bucketOf({ ...editingCategory, bucket: null })}
            onChange={setFormBucket}
            disabled={isSaving}
          />
        ) : null}
        {editingCategory?.excludeFromBudget ? (
          <p className="text-[13px] text-muted">
            This category is left off the Budget screen, so its bucket shows nowhere yet.
          </p>
        ) : null}
        {formError ? (
          <p role="alert" className="text-sm text-negative">
            {formError}
          </p>
        ) : null}
      </SettingsDialog>

      <SettingsDialog
        open={doomed !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        dismissable={!isDeleting}
        title={doomed ? `Delete “${doomed.name}”?` : 'Delete category?'}
        description={
          doomedCount > 0
            ? `This category has ${doomedCount} ${doomedCount === 1 ? 'transaction' : 'transactions'}. Which category should they move to?`
            : 'No transactions use this category. Its rules and budget amounts are deleted with it.'
        }
        footer={
          <>
            <ActionButton onClick={() => setDeleting(null)} disabled={isDeleting}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="danger"
              onClick={handleDelete}
              disabled={isDeleting || (doomedCount > 0 && !moveTo)}
            >
              {isDeleting ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              {doomedCount > 0 ? 'Move and delete' : 'Delete'}
            </ActionButton>
          </>
        }
      >
        {doomed && doomedCount > 0 ? (
          <Field
            label="Move to"
            htmlFor="move-category"
            hint={categoryMoveHint(doomed, moveTarget?.type ?? null)}
          >
            <select
              id="move-category"
              value={moveTo ?? ''}
              onChange={(e) => setMoveTo(e.target.value || null)}
              disabled={isDeleting}
              className={fieldClass}
            >
              <option value="">Choose a category</option>
              {CATEGORY_TYPES.map((type) => {
                const options = categories.filter(
                  (c) => c.type === type.value && c.isActive && c.id !== doomed.id
                )
                return options.length > 0 ? (
                  <optgroup key={type.value} label={type.label}>
                    {options.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null
              })}
            </select>
          </Field>
        ) : null}
      </SettingsDialog>
    </AppShell>
  )
}

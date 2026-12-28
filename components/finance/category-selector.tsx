'use client'

import { useState, useMemo, useRef, useCallback, useEffect, useId } from 'react'
import { useCategories } from '@/hooks/use-categories'
import { RetryButton } from '@/components/ui/load-error'
import { cn } from '@/lib/utils'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { CategoryType } from '@prisma/client'
import { Popover } from 'radix-ui'

interface CategorySelectorProps {
  value: string | null
  onChange: (categoryId: string | null) => void
  placeholder?: string
  className?: string
  showClear?: boolean
  disabled?: boolean
  /** Which edge of the trigger the dropdown lines up with. */
  align?: 'start' | 'end'
  /** Accessible name for the trigger when the visible text is not enough. */
  ariaLabel?: string
  /** Open the dropdown on mount (used when swapping a label for the editor). */
  autoOpen?: boolean
  /** Called when the dropdown closes without a selection. */
  onDismiss?: () => void
}

const TYPE_ORDER = ['INCOME', 'FIXED', 'INVESTMENT', 'PERSONAL', 'TRANSFER'] as const

const TYPE_DOTS: Record<CategoryType, string> = {
  INCOME: 'bg-positive',
  FIXED: 'bg-blue',
  INVESTMENT: 'bg-violet',
  PERSONAL: 'bg-accent',
  TRANSFER: 'bg-faint',
}

const TYPE_LABELS: Record<CategoryType, string> = {
  INCOME: 'Income',
  FIXED: 'Fixed',
  INVESTMENT: 'Investment',
  PERSONAL: 'Personal',
  TRANSFER: 'Transfer',
}

export function CategorySelector({
  value,
  onChange,
  placeholder = 'Choose a category',
  className,
  showClear = true,
  disabled = false,
  align = 'start',
  ariaLabel,
  autoOpen = false,
  onDismiss,
}: CategorySelectorProps) {
  const [isOpen, setIsOpen] = useState(autoOpen)
  const [search, setSearch] = useState('')
  const [highlightIndex, setHighlightIndex] = useState(-1)
  const { data: categories, isLoading, refetch } = useCategories()
  const listId = useId()

  const triggerRef = useRef<HTMLButtonElement>(null)
  const clearRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Find selected category
  const selectedCategory = useMemo(() => {
    if (!categories || !value) return null
    for (const type of TYPE_ORDER) {
      const found = categories[type].find((c) => c.id === value)
      if (found) return found
    }
    return null
  }, [categories, value])

  // Filter categories by search
  const filteredCategories = useMemo(() => {
    if (!categories) return null
    if (!search) return categories

    const searchLower = search.toLowerCase()
    return {
      INCOME: categories.INCOME.filter((c) => c.name.toLowerCase().includes(searchLower)),
      FIXED: categories.FIXED.filter((c) => c.name.toLowerCase().includes(searchLower)),
      INVESTMENT: categories.INVESTMENT.filter((c) => c.name.toLowerCase().includes(searchLower)),
      PERSONAL: categories.PERSONAL.filter((c) => c.name.toLowerCase().includes(searchLower)),
      TRANSFER: categories.TRANSFER.filter((c) => c.name.toLowerCase().includes(searchLower)),
    }
  }, [categories, search])

  // Flat list of visible category IDs for keyboard navigation
  const flatItems = useMemo(() => {
    if (!filteredCategories) return []
    const items: { id: string; name: string; type: CategoryType }[] = []
    for (const type of TYPE_ORDER) {
      for (const cat of filteredCategories[type]) {
        items.push({ id: cat.id, name: cat.name, type })
      }
    }
    return items
  }, [filteredCategories])

  // Reset highlight when search changes or dropdown opens
  useEffect(() => {
    setHighlightIndex(-1)
  }, [search])

  const handleSelect = useCallback(
    (categoryId: string) => {
      onChange(categoryId)
      setIsOpen(false)
      setSearch('')
      setHighlightIndex(-1)
    },
    [onChange]
  )

  const close = useCallback(() => {
    setIsOpen(false)
    setSearch('')
    setHighlightIndex(-1)
    onDismiss?.()
  }, [onDismiss])

  const handleOpenChange = (open: boolean) => {
    if (disabled) return
    if (open) setIsOpen(true)
    else close()
  }

  // Scroll highlighted item into view
  const scrollToHighlighted = useCallback((index: number) => {
    if (!listRef.current) return
    const items = listRef.current.querySelectorAll('[data-category-item]')
    const item = items[index] as HTMLElement | undefined
    if (item) {
      item.scrollIntoView({ block: 'nearest' })
    }
  }, [])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!isOpen) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
          e.preventDefault()
          setIsOpen(true)
        }
        return
      }

      // Nothing to pick from; leave the keys to the Try again button.
      if (!categories) return

      switch (e.key) {
        case 'ArrowDown': {
          e.preventDefault()
          const next = highlightIndex < flatItems.length - 1 ? highlightIndex + 1 : 0
          setHighlightIndex(next)
          scrollToHighlighted(next)
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          const prev = highlightIndex > 0 ? highlightIndex - 1 : flatItems.length - 1
          setHighlightIndex(prev)
          scrollToHighlighted(prev)
          break
        }
        case 'Enter': {
          e.preventDefault()
          const highlighted = flatItems[highlightIndex]
          if (highlightIndex >= 0 && highlighted) {
            handleSelect(highlighted.id)
          }
          break
        }
        // Escape is handled by the popover's dismiss layer (onOpenChange).
        case 'Tab': {
          close()
          break
        }
      }
    },
    [isOpen, categories, highlightIndex, flatItems, handleSelect, scrollToHighlighted, close]
  )

  if (isLoading) {
    return (
      <div
        className={cn(
          'flex min-h-11 items-center rounded-control border border-line-strong bg-surface-2 px-3 text-sm text-faint',
          className
        )}
      >
        Loading categories
      </div>
    )
  }

  return (
    <Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
      <div className={cn('relative', className)} onKeyDown={handleKeyDown}>
        {/* Trigger */}
        <Popover.Trigger asChild>
          <button
            ref={triggerRef}
            type="button"
            disabled={disabled}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-label={ariaLabel}
            className={cn(
              'flex min-h-11 w-full items-center justify-between gap-2 rounded-control border border-line-strong bg-surface-2 px-3 text-left text-sm transition-colors',
              'hover:border-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              'disabled:cursor-not-allowed disabled:opacity-50',
              selectedCategory ? 'text-text' : 'text-muted'
            )}
          >
            <span
              className={cn(
                'flex min-w-0 items-center gap-2',
                showClear && selectedCategory && !disabled && 'pr-9'
              )}
            >
              {selectedCategory && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    TYPE_DOTS[selectedCategory.type as CategoryType]
                  )}
                />
              )}
              <span className="truncate">
                {selectedCategory
                  ? selectedCategory.name
                  : categories
                    ? placeholder
                    : 'Could not load categories'}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'h-4 w-4 shrink-0 text-muted transition-transform',
                isOpen && 'rotate-180'
              )}
            />
          </button>
        </Popover.Trigger>

        {/* Beside the trigger, not inside it: a button within a button is not
            announced. Its 44px target ends where the chevron starts. */}
        {showClear && selectedCategory && !disabled ? (
          <button
            ref={clearRef}
            type="button"
            aria-label={`Clear ${selectedCategory.name}`}
            onClick={() => {
              onChange(null)
              setIsOpen(false)
              setSearch('')
              setHighlightIndex(-1)
              // This button goes away with the category.
              triggerRef.current?.focus()
            }}
            // The wrapper opens the picker on Enter and Space.
            onKeyDown={(e) => e.stopPropagation()}
            className="absolute top-1/2 right-7 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-control text-muted hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}

        {/* Dropdown: portalled so a scrolling ancestor (e.g. the table wrapper) cannot clip it.
          Key events still bubble to the wrapper's onKeyDown through the React tree. */}
        <Popover.Portal>
          <Popover.Content
            align={align}
            sideOffset={4}
            collisionPadding={16}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              searchInputRef.current?.focus()
            }}
            // Closing on the way to the clear button would unmount it, in a row
            // that swaps the picker out on dismiss, before its click lands.
            onInteractOutside={(e) => {
              if (clearRef.current?.contains(e.target as Node)) e.preventDefault()
            }}
            className="z-50 w-[min(20rem,calc(100vw-2rem))] rounded-control border border-line bg-surface-2 p-2 shadow-lg shadow-bg/60"
          >
            {/* Search */}
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input
                ref={searchInputRef}
                type="text"
                role="combobox"
                aria-label="Search categories"
                aria-autocomplete="list"
                aria-expanded={flatItems.length > 0}
                aria-controls={listId}
                aria-activedescendant={
                  flatItems[highlightIndex] ? `${listId}-${highlightIndex}` : undefined
                }
                placeholder="Search categories"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="flex h-11 w-full rounded-control border border-line-strong bg-surface py-2 pl-9 pr-3 text-base text-text placeholder:text-faint focus:border-accent md:text-sm"
              />
            </div>

            {/* Categories by type */}
            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label="Categories"
              className="max-h-[300px] space-y-1 overflow-y-auto"
            >
              {(() => {
                let itemIndex = 0
                return TYPE_ORDER.map((type) => {
                  const typeCats = filteredCategories?.[type] || []
                  if (typeCats.length === 0) return null

                  return (
                    <div key={type} role="group" aria-label={TYPE_LABELS[type]}>
                      <div className="flex items-center gap-2 px-2 pb-1 pt-2 text-xs font-medium text-faint select-none">
                        <span
                          aria-hidden="true"
                          className={cn('h-1.5 w-1.5 rounded-full', TYPE_DOTS[type])}
                        />
                        {TYPE_LABELS[type]}
                      </div>
                      {typeCats.map((cat) => {
                        const currentIndex = itemIndex++
                        const isHighlighted = currentIndex === highlightIndex
                        const isSelected = value === cat.id

                        return (
                          <button
                            key={cat.id}
                            type="button"
                            role="option"
                            id={`${listId}-${currentIndex}`}
                            tabIndex={-1}
                            aria-selected={isSelected}
                            data-category-item
                            onClick={() => handleSelect(cat.id)}
                            onMouseEnter={() => setHighlightIndex(currentIndex)}
                            className={cn(
                              'flex min-h-11 w-full items-center justify-between rounded-[8px] px-2 text-left text-sm text-text transition-colors',
                              isHighlighted ? 'bg-surface-3' : 'hover:bg-surface-3',
                              isSelected && !isHighlighted && 'bg-surface-3/60'
                            )}
                          >
                            <span className="truncate">{cat.name}</span>
                            {isSelected && <Check className="h-4 w-4 shrink-0 text-accent" />}
                          </button>
                        )
                      })}
                    </div>
                  )
                })
              })()}

              {!categories ? (
                <div role="status" className="flex flex-col items-center pt-4 text-sm text-muted">
                  Could not load categories
                  <RetryButton onRetry={() => void refetch()} />
                </div>
              ) : null}
              {filteredCategories &&
                Object.values(filteredCategories).every((arr) => arr.length === 0) && (
                  <div className="py-4 text-center text-sm text-muted">No categories match</div>
                )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </div>
    </Popover.Root>
  )
}

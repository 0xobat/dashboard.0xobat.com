/**
 * One page of a list. The page clamps into range, and an empty list is one
 * empty page, so previous/next controls never point nowhere.
 * Pure, pinned by tests/unit/paginate.spec.ts.
 */
export interface Page<T> {
  items: T[]
  /** Zero-based. */
  page: number
  pageCount: number
  hasPrevious: boolean
  hasNext: boolean
}

export function paginate<T>(items: readonly T[], page: number, size: number): Page<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / size))
  const p = Math.min(Math.max(Math.trunc(page) || 0, 0), pageCount - 1)
  return {
    items: items.slice(p * size, p * size + size),
    page: p,
    pageCount,
    hasPrevious: p > 0,
    hasNext: p < pageCount - 1,
  }
}

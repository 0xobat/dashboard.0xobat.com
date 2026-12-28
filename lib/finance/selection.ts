/**
 * Row selection for the transaction list's bulk actions. Pure, pinned by
 * tests/unit/selection.spec.ts.
 */

/** A copy of `selected` with `id` added, or removed when already there. */
export function toggleSelection(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Selected ids that are still on screen, in selection order. */
export function visibleSelection(
  selected: ReadonlySet<string>,
  visible: ReadonlySet<string>
): string[] {
  return [...selected].filter((id) => visible.has(id))
}

/** The bulk bar's count, in plain words. */
export function selectionLabel(count: number): string {
  if (count === 0) return 'Tap transactions to select'
  return `${count} selected`
}

/** Runs one save per id and says which went through, so none fails unseen. */
export async function splitSaved(
  ids: readonly string[],
  save: (id: string) => Promise<unknown>
): Promise<{ done: string[]; failed: string[] }> {
  const results = await Promise.allSettled(ids.map((id) => save(id)))
  return {
    done: ids.filter((_, i) => results[i]!.status === 'fulfilled'),
    failed: ids.filter((_, i) => results[i]!.status === 'rejected'),
  }
}

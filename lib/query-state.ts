/** The parts of a React Query result that say whether there is anything to show. */
export interface LoadState {
  data: unknown
  isError: boolean
  /** 'paused' while the device is offline. */
  fetchStatus: string
}

/**
 * True when a query has no answer to show: it failed, or it is waiting for a
 * connection. `isLoading` is false in both, so a screen that checks only that
 * reads the missing data as empty or zero. Data from an earlier load still
 * counts as an answer when a refresh fails.
 */
export function loadFailed(...queries: LoadState[]): boolean {
  return queries.some((q) => q.data === undefined && (q.isError || q.fetchStatus === 'paused'))
}

/** Asks again for the queries that have no answer. */
export function retryFailed(...queries: (LoadState & { refetch: () => unknown })[]): void {
  for (const q of queries) if (loadFailed(q)) void q.refetch()
}

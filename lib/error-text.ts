/**
 * What to tell the user about a failed save: the reason the server action gave,
 * or `fallback`. In production Next swaps the message of a thrown error for a
 * notice to developers and adds a `digest`, and a dropped connection is a bare
 * TypeError; neither says anything useful on screen.
 */
export function errorText(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || error instanceof TypeError || 'digest' in error) return fallback
  return error.message || fallback
}

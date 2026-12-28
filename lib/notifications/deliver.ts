/**
 * Send a notification whose key is already claimed in NotificationLog.
 * Pure of the database, pinned by tests/unit/notification-deliver.spec.ts.
 *
 * The claim stands only once a device received the push. When no device did,
 * or the send threw before reaching any (a failed subscription lookup, say),
 * the claim is released so the next run tries again instead of skipping the
 * key for the whole quiet period.
 */
export async function sendClaimed<T extends { sent: number }>(
  send: () => Promise<T>,
  release: () => Promise<unknown>
): Promise<T> {
  let result: T
  try {
    result = await send()
  } catch (error) {
    try {
      await release()
    } catch (releaseError) {
      console.error('Could not release a notification claim after a failed send', releaseError)
    }
    throw error
  }
  if (result.sent === 0) await release()
  return result
}

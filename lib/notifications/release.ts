/**
 * Sign-out step: forget this browser's push subscription so the daily digest
 * stops sending the signed-out user's bills and banks to the device.
 *
 * The saved row is deleted first, while the session still authorises the
 * server action, then the browser subscription is dropped. Never throws and
 * gives up after `timeoutMs`, so sign-out always goes ahead. Pure apart from
 * the injected steps, pinned by tests/unit/notification-release.spec.ts.
 */

export interface ReleasableSubscription {
  endpoint: string
  unsubscribe(): Promise<boolean>
}

export interface ReleaseSteps {
  /** This browser's subscription, or null when it has none. */
  getSubscription(): Promise<ReleasableSubscription | null | undefined>
  /** Deletes the current user's saved row for this endpoint. */
  removeSaved(endpoint: string): Promise<unknown>
}

export const RELEASE_TIMEOUT_MS = 3000

export async function releasePushSubscription(
  steps: ReleaseSteps,
  timeoutMs = RELEASE_TIMEOUT_MS
): Promise<void> {
  const run = async () => {
    const sub = await steps.getSubscription().catch(() => null)
    if (!sub) return
    try {
      await steps.removeSaved(sub.endpoint)
    } catch (error) {
      console.error('Could not remove this device’s saved subscription:', error)
    }
    try {
      await sub.unsubscribe()
    } catch (error) {
      console.error('Could not unsubscribe this device from push:', error)
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  try {
    await Promise.race([run(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** The browser's own steps: the registered service worker's subscription and the server action. */
export function browserReleaseSteps(
  removeSaved: (endpoint: string) => Promise<unknown>
): ReleaseSteps {
  return {
    async getSubscription() {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
      const reg = await navigator.serviceWorker.getRegistration()
      return (await reg?.pushManager?.getSubscription()) ?? null
    },
    removeSaved,
  }
}

import { sendNotification, setVapidDetails, WebPushError } from 'web-push'
import { prisma } from '@/lib/prisma'
import { isAllowedPushEndpoint } from './endpoint'

/**
 * Web push sender. Server-only. Sends one payload to every
 * subscription a user has; the service worker (public/sw.js) shows it.
 *
 * A 404 or 410 from the push service means the subscription is gone (app
 * removed, permission revoked), so the row is deleted. Any other failure
 * counts against the row and is retried on the next send.
 */

export interface PushPayload {
  title: string
  body: string
  /** Path to open when the notification is tapped. */
  url: string
  /** Notifications with the same tag replace each other on the device. */
  tag?: string
}

export interface SendResult {
  sent: number
  failed: number
  removed: number
  /** True when VAPID keys are missing, so nothing was attempted. */
  notConfigured?: boolean
}

let configured: boolean | null = null

/** Read the VAPID env once. False when any of the three is missing. */
export function vapidConfigured(): boolean {
  if (configured !== null) return configured
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim()
  if (!publicKey || !privateKey || !subject) {
    configured = false
    return false
  }
  setVapidDetails(subject, publicKey, privateKey)
  configured = true
  return true
}

function statusOf(error: unknown): number | null {
  if (error instanceof WebPushError) return error.statusCode
  const code = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof code === 'number' ? code : null
}

export async function sendToUser(userId: string, payload: PushPayload): Promise<SendResult> {
  if (!vapidConfigured()) return { sent: 0, failed: 0, removed: 0, notConfigured: true }

  const subs = await prisma.pushSubscription.findMany({ where: { userId } })
  const body = JSON.stringify(payload)
  const result: SendResult = { sent: 0, failed: 0, removed: 0 }

  await Promise.all(
    subs.map(async (sub) => {
      // Defence in depth: never fetch a stored endpoint outside the push services.
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        result.removed++
        await prisma.pushSubscription.deleteMany({ where: { id: sub.id } })
        return
      }
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
          { TTL: 60 * 60 * 12, urgency: 'normal' }
        )
        result.sent++
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { lastSuccessAt: new Date(), failureCount: 0 },
        })
      } catch (error) {
        const status = statusOf(error)
        if (status === 404 || status === 410) {
          result.removed++
          await prisma.pushSubscription.deleteMany({ where: { id: sub.id } })
          return
        }
        result.failed++
        const reason = error instanceof Error ? error.message.slice(0, 200) : 'unknown error'
        console.error(`Push to subscription ${sub.id} failed (${status ?? reason})`)
        await prisma.pushSubscription.updateMany({
          where: { id: sub.id },
          data: { failureCount: { increment: 1 } },
        })
      }
    })
  )

  return result
}

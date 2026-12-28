'use server'

import { prisma } from '@/lib/prisma'
import { getCurrentUserId } from '@/actions/finance/auth'
import { writeSettings } from '@/lib/finance/user-settings'
import type { NotificationToggles } from '@/lib/notifications/digest'
import { isAllowedPushEndpoint } from '@/lib/notifications/endpoint'
import { readToggles } from '@/lib/notifications/run'
import { sendToUser, vapidConfigured } from '@/lib/notifications/send'

/** Settings › Notifications. */

export interface PushDevice {
  id: string
  /** Lets the page tell which row is the device it is open on. */
  endpoint: string
  /** Short label derived from the user agent ("iPhone", "Mac · Safari"). */
  label: string
  createdAt: string
  lastSuccessAt: string | null
  failureCount: number
}

export interface NotificationSettingsView {
  toggles: NotificationToggles
  devices: PushDevice[]
  configured: boolean
}

export interface SubscriptionInput {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

const TOGGLE_FIELDS = [
  'notifyBills',
  'notifyReconnect',
  'notifyReview',
  'notifyMonthReview',
] as const

function deviceLabel(ua: string | null): string {
  if (!ua) return 'Unknown device'
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Device'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null
  return browser && os !== 'iPhone' && os !== 'iPad' ? `${os} · ${browser}` : os
}

async function listDevices(userId: string): Promise<PushDevice[]> {
  const rows = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map((r) => ({
    id: r.id,
    endpoint: r.endpoint,
    label: deviceLabel(r.userAgent),
    createdAt: r.createdAt.toISOString(),
    lastSuccessAt: r.lastSuccessAt?.toISOString() ?? null,
    failureCount: r.failureCount,
  }))
}

export async function getNotificationSettings(): Promise<NotificationSettingsView> {
  const userId = await getCurrentUserId()
  const [toggles, devices] = await Promise.all([readToggles(userId), listDevices(userId)])
  return { toggles, devices, configured: vapidConfigured() }
}

function validKey(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

/**
 * Store the browser's push subscription. The endpoint must belong to a known
 * push service (the sender fetches it server-side), and an endpoint already
 * saved for another user is never moved to this one.
 */
export async function saveSubscription(sub: SubscriptionInput, userAgent: string | null) {
  const userId = await getCurrentUserId()
  if (!sub || typeof sub !== 'object') throw new Error('Invalid subscription')
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    throw new Error('That push service is not supported')
  }
  if (!validKey(sub.keys?.p256dh, 200) || !validKey(sub.keys?.auth, 100)) {
    throw new Error('Invalid subscription')
  }
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 500) : null
  const keys = { p256dh: sub.keys.p256dh, auth: sub.keys.auth }

  const existing = await prisma.pushSubscription.findUnique({
    where: { endpoint: sub.endpoint },
    select: { id: true, userId: true },
  })
  if (existing && existing.userId !== userId) throw new Error('Invalid subscription')

  if (existing) {
    await prisma.pushSubscription.updateMany({
      where: { id: existing.id, userId },
      data: { ...keys, userAgent: ua, failureCount: 0 },
    })
  } else {
    try {
      await prisma.pushSubscription.create({
        data: { userId, endpoint: sub.endpoint, ...keys, userAgent: ua },
      })
    } catch (error) {
      // Lost a race with another save of the same endpoint: never take it over.
      if ((error as { code?: string } | null)?.code === 'P2002') {
        throw new Error('Invalid subscription')
      }
      throw error
    }
  }
  return listDevices(userId)
}

/** Remove one device by id, or by endpoint when the browser unsubscribes itself. */
export async function removeSubscription(target: { id: string } | { endpoint: string }) {
  const userId = await getCurrentUserId()
  if ('id' in target) {
    if (typeof target.id !== 'string') throw new Error('Invalid device')
    await prisma.pushSubscription.deleteMany({ where: { id: target.id, userId } })
  } else {
    if (typeof target.endpoint !== 'string') throw new Error('Invalid device')
    await prisma.pushSubscription.deleteMany({ where: { endpoint: target.endpoint, userId } })
  }
  return listDevices(userId)
}

export async function updateNotificationToggles(
  patch: Partial<NotificationToggles>
): Promise<NotificationToggles> {
  const userId = await getCurrentUserId()
  const data: Partial<NotificationToggles> = {}
  for (const field of TOGGLE_FIELDS) {
    const value = patch?.[field]
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new Error('Invalid notification setting')
    data[field] = value
  }
  await writeSettings(userId, data, 'update_notifications')
  return readToggles(userId)
}

export async function sendTestNotification() {
  const userId = await getCurrentUserId()
  const result = await sendToUser(userId, {
    title: 'Notifications are on',
    body: 'This is a test from Finance Hub. Bills, logins and reviews will show up like this.',
    url: '/settings/notifications',
    tag: 'test',
  })
  if (result.notConfigured) throw new Error('Push keys are not set on the server')
  return { ...result, devices: await listDevices(userId) }
}

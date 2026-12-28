'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Bell,
  BellOff,
  CalendarCheck,
  Inbox,
  Link2Off,
  Loader2,
  Receipt,
  Send,
  Share,
  Smartphone,
  SquarePlus,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/ui/empty-state'
import { IconTile, type IconTileTone } from '@/components/ui/icon-tile'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import {
  ActionButton,
  IconButton,
  ListGroup,
  StatusToggle,
} from '@/components/settings/settings-ui'
import {
  getNotificationSettings,
  removeSubscription,
  saveSubscription,
  sendTestNotification,
  updateNotificationToggles,
  type NotificationSettingsView,
  type PushDevice,
} from '@/actions/notifications'
import type { NotificationToggles } from '@/lib/notifications/digest'
import type { LucideIcon } from 'lucide-react'

type Support =
  | { kind: 'checking' }
  /** iPhone or iPad in a Safari tab: push only works from the Home Screen app. */
  | { kind: 'ios-browser' }
  | { kind: 'unsupported' }
  | { kind: 'ok' }

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''

const KINDS: {
  field: keyof NotificationToggles
  title: string
  description: string
  icon: LucideIcon
  tone: IconTileTone
}[] = [
  {
    field: 'notifyBills',
    title: 'Bills due tomorrow',
    description: 'One note the day before, with names and the total',
    icon: Receipt,
    tone: 'accent',
  },
  {
    field: 'notifyReconnect',
    title: 'Connections needing a login',
    description: 'When a bank stops syncing, at most every 3 days',
    icon: Link2Off,
    tone: 'negative',
  },
  {
    field: 'notifyReview',
    title: 'Transactions to review',
    description: 'When some need a category, at most once a day',
    icon: Inbox,
    tone: 'blue',
  },
  {
    field: 'notifyMonthReview',
    title: 'Month ready to review',
    description: 'From the 1st to the 7th until last month is reviewed',
    icon: CalendarCheck,
    tone: 'violet',
  },
]

function isIos(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches
}

function detectSupport(): Support {
  const hasPush =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (isIos() && !isStandalone()) return { kind: 'ios-browser' }
  return hasPush ? { kind: 'ok' } : { kind: 'unsupported' }
}

function keyToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

function deviceDetail(d: PushDevice): string {
  const added = `Added ${dateFmt.format(new Date(d.createdAt))}`
  if (d.failureCount > 0)
    return `${added} · last ${d.failureCount === 1 ? 'send' : `${d.failureCount} sends`} failed`
  if (d.lastSuccessAt)
    return `${added} · last delivered ${dateFmt.format(new Date(d.lastSuccessAt))}`
  return added
}

export function NotificationSettings() {
  const [support, setSupport] = useState<Support>({ kind: 'checking' })
  const [permission, setPermission] = useState<NotificationPermission | null>(null)
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null)
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null)
  const [view, setView] = useState<NotificationSettingsView | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<null | 'subscribe' | 'unsubscribe' | 'test' | string>(null)

  const load = useCallback(async () => {
    try {
      setView(await getNotificationSettings())
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void load()
    const s = detectSupport()
    setSupport(s)
    if (s.kind !== 'ok') return
    setPermission(Notification.permission)
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(async (reg) => {
        setRegistration(reg)
        const sub = await reg.pushManager.getSubscription()
        setThisEndpoint(sub?.endpoint ?? null)
      })
      .catch(() => setSupport({ kind: 'unsupported' }))
  }, [load])

  const subscribedHere =
    permission === 'granted' && !!view?.devices.some((d) => d.endpoint === thisEndpoint)

  async function turnOn() {
    if (!VAPID_PUBLIC_KEY || view?.configured === false) {
      toast.error('Push keys are not set up on the server yet')
      return
    }
    setBusy('subscribe')
    try {
      // First thing in the tap handler: iOS only shows the prompt from a user gesture.
      const result = await Notification.requestPermission()
      setPermission(result)
      if (result !== 'granted') {
        toast.error('Notifications were not allowed')
        return
      }
      if (!registration) await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      // register() can resolve while the worker is still installing; subscribe()
      // needs an active worker, so wait for it.
      const reg = await navigator.serviceWorker.ready
      setRegistration(reg)
      const existing = await reg.pushManager.getSubscription()
      const sub =
        existing ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyToBytes(VAPID_PUBLIC_KEY),
        }))
      const json = sub.toJSON()
      const devices = await saveSubscription(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
        },
        navigator.userAgent
      )
      setThisEndpoint(sub.endpoint)
      setView((v) => (v ? { ...v, devices } : v))
      toast.success('Notifications are on for this device')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not turn on notifications')
    } finally {
      setBusy(null)
    }
  }

  async function turnOffHere() {
    setBusy('unsubscribe')
    try {
      const sub = await registration?.pushManager.getSubscription()
      const endpoint = sub?.endpoint ?? thisEndpoint
      await sub?.unsubscribe()
      if (endpoint) {
        const devices = await removeSubscription({ endpoint })
        setView((v) => (v ? { ...v, devices } : v))
      }
      setThisEndpoint(null)
      toast.success('Notifications are off for this device')
    } catch {
      toast.error('Could not turn off notifications')
    } finally {
      setBusy(null)
    }
  }

  async function removeDevice(device: PushDevice) {
    setBusy(device.id)
    try {
      const devices = await removeSubscription({ id: device.id })
      // If that was this device, drop the browser's subscription too.
      if (device.endpoint === thisEndpoint) {
        const sub = await registration?.pushManager.getSubscription()
        await sub?.unsubscribe()
        setThisEndpoint(null)
      }
      setView((v) => (v ? { ...v, devices } : v))
      toast.success(`${device.label} removed`)
    } catch {
      toast.error('Could not remove that device')
    } finally {
      setBusy(null)
    }
  }

  async function sendTest() {
    setBusy('test')
    try {
      const r = await sendTestNotification()
      setView((v) => (v ? { ...v, devices: r.devices } : v))
      if (r.sent > 0) {
        toast.success(r.sent === 1 ? 'Test sent to 1 device' : `Test sent to ${r.sent} devices`)
      } else if (r.removed > 0) {
        toast.error('That device is no longer subscribed. Turn notifications on again.')
      } else {
        toast.error('The test did not reach any device')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not send a test')
    } finally {
      setBusy(null)
    }
  }

  async function toggle(field: keyof NotificationToggles) {
    if (!view) return
    const next = !view.toggles[field]
    setView({ ...view, toggles: { ...view.toggles, [field]: next } })
    try {
      const toggles = await updateNotificationToggles({ [field]: next })
      setView((v) => (v ? { ...v, toggles } : v))
    } catch {
      setView((v) => (v ? { ...v, toggles: { ...v.toggles, [field]: !next } } : v))
      toast.error('Could not save that setting')
    }
  }

  if (loadError) {
    return (
      <EmptyState
        icon={BellOff}
        title="Notification settings did not load"
        description="Check your connection and try again."
        action={
          <ActionButton variant="secondary" onClick={() => void load()}>
            Try again
          </ActionButton>
        }
      />
    )
  }

  if (!view || support.kind === 'checking') return <ListSkeleton items={4} />

  // Same conditions under which DeviceStatus offers "Turn on notifications".
  const canTurnOnHere =
    support.kind === 'ok' &&
    view.configured &&
    !!VAPID_PUBLIC_KEY &&
    permission !== 'denied' &&
    !subscribedHere

  return (
    <div className="flex flex-col gap-6">
      <ListGroup title="This device" id="this-device">
        <DeviceStatus
          support={support}
          permission={permission}
          subscribed={subscribedHere}
          configured={view.configured && !!VAPID_PUBLIC_KEY}
          busy={busy}
          onTurnOn={() => void turnOn()}
          onTurnOff={() => void turnOffHere()}
        />
      </ListGroup>

      <ListGroup title="What to send">
        {KINDS.map((k) => (
          <div key={k.field} className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3">
            <IconTile icon={k.icon} tone={k.tone} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-base text-text">{k.title}</span>
              <span className="text-[13px] text-muted">{k.description}</span>
            </span>
            <StatusToggle
              on={view.toggles[k.field]}
              onLabel="On"
              offLabel="Off"
              label={k.title}
              onClick={() => void toggle(k.field)}
            />
          </div>
        ))}
      </ListGroup>

      <ListGroup title="Devices">
        {view.devices.length === 0 ? (
          <EmptyState
            icon={Smartphone}
            title="No devices yet"
            description="Turn on notifications on your phone to add it here."
            action={
              canTurnOnHere ? (
                <ActionButton
                  variant="primary"
                  disabled={busy !== null}
                  onClick={() => void turnOn()}
                >
                  <Bell size={16} aria-hidden="true" />
                  Turn on on this device
                </ActionButton>
              ) : (
                <ActionButton
                  variant="secondary"
                  onClick={() =>
                    document
                      .getElementById('this-device')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                >
                  See how to set up this device
                </ActionButton>
              )
            }
          />
        ) : (
          view.devices.map((d) => (
            <div key={d.id} className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3">
              <IconTile icon={Smartphone} tone="neutral" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base text-text">
                  {d.label}
                  {d.endpoint === thisEndpoint ? (
                    <span className="text-muted"> · this device</span>
                  ) : null}
                </span>
                <span className="truncate text-[13px] text-muted">{deviceDetail(d)}</span>
              </span>
              <IconButton
                label={`Remove ${d.label}`}
                disabled={busy !== null}
                onClick={() => void removeDevice(d)}
              >
                {busy === d.id ? (
                  <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 size={18} aria-hidden="true" />
                )}
              </IconButton>
            </div>
          ))
        )}
        <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] text-muted">
            Sends to every device listed here. The daily check runs at 14:00 UTC.
          </p>
          <ActionButton
            variant="secondary"
            disabled={busy !== null || view.devices.length === 0}
            onClick={() => void sendTest()}
          >
            {busy === 'test' ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Send size={16} aria-hidden="true" />
            )}
            Send a test notification
          </ActionButton>
        </div>
      </ListGroup>
    </div>
  )
}

function DeviceStatus({
  support,
  permission,
  subscribed,
  configured,
  busy,
  onTurnOn,
  onTurnOff,
}: {
  support: Support
  permission: NotificationPermission | null
  subscribed: boolean
  configured: boolean
  busy: string | null
  onTurnOn: () => void
  onTurnOff: () => void
}) {
  if (support.kind === 'ios-browser') {
    return (
      <div className="flex flex-col gap-3 px-4 py-4">
        <div className="flex items-center gap-3">
          <IconTile icon={SquarePlus} tone="accent" />
          <p className="text-base text-text">Add Finance Hub to your Home Screen first</p>
        </div>
        <p className="text-sm text-muted">
          On iPhone and iPad, notifications only work from the Home Screen app, not from a Safari
          tab.
        </p>
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-muted">
          <li>
            Tap Share{' '}
            <Share size={14} className="inline align-[-2px]" aria-label="(the share icon)" /> in
            Safari’s toolbar.
          </li>
          <li>Choose Add to Home Screen, then Add.</li>
          <li>Open Finance Hub from the Home Screen and come back to Settings › Notifications.</li>
        </ol>
      </div>
    )
  }

  if (support.kind === 'unsupported') {
    return (
      <div className="flex items-center gap-3 px-4 py-4">
        <IconTile icon={BellOff} tone="neutral" />
        <p className="text-sm text-muted">
          This browser cannot receive push notifications. Use the installed app on your phone, or a
          current Chrome, Edge, Firefox or Safari.
        </p>
      </div>
    )
  }

  if (!configured) {
    return (
      <div className="flex items-center gap-3 px-4 py-4">
        <IconTile icon={BellOff} tone="neutral" />
        <p className="text-sm text-muted">
          Push keys are not set up on the server yet, so notifications cannot be turned on.
        </p>
      </div>
    )
  }

  if (permission === 'denied') {
    return (
      <div className="flex items-center gap-3 px-4 py-4">
        <IconTile icon={BellOff} tone="negative" />
        <p className="text-sm text-muted">
          Notifications are blocked for Finance Hub. Allow them in your device settings (on iPhone:
          Settings › Notifications › Finance Hub), then come back here.
        </p>
      </div>
    )
  }

  if (subscribed) {
    return (
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <IconTile icon={Bell} tone="positive" />
          <span className="flex min-w-0 flex-col">
            <span className="text-base text-text">Notifications are on</span>
            <span className="text-[13px] text-muted">This device gets the notes chosen below.</span>
          </span>
        </div>
        <ActionButton variant="secondary" disabled={busy !== null} onClick={onTurnOff}>
          {busy === 'unsubscribe' ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : (
            <BellOff size={16} aria-hidden="true" />
          )}
          Turn off on this device
        </ActionButton>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <IconTile icon={BellOff} tone="neutral" />
        <span className="flex min-w-0 flex-col">
          <span className="text-base text-text">Notifications are off</span>
          <span className="text-[13px] text-muted">
            You will be asked to allow them for Finance Hub.
          </span>
        </span>
      </div>
      <ActionButton variant="primary" disabled={busy !== null} onClick={onTurnOn}>
        {busy === 'subscribe' ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <Bell size={16} aria-hidden="true" />
        )}
        Turn on notifications
      </ActionButton>
    </div>
  )
}

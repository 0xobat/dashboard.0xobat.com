import { test, expect } from '@playwright/test'
import { releasePushSubscription } from '../../lib/notifications/release'

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc'

function fakeSub(fail = false) {
  const calls: string[] = []
  return {
    calls,
    sub: {
      endpoint: ENDPOINT,
      async unsubscribe() {
        calls.push('unsubscribe')
        if (fail) throw new Error('push service down')
        return true
      },
    },
  }
}

test('sign-out deletes the saved row first, then unsubscribes this browser', async () => {
  const { calls, sub } = fakeSub()
  await releasePushSubscription({
    getSubscription: async () => sub,
    removeSaved: async (endpoint) => {
      calls.push(`remove:${endpoint}`)
    },
  })
  expect(calls).toEqual([`remove:${ENDPOINT}`, 'unsubscribe'])
})

test('a browser with no subscription does nothing', async () => {
  let removed = false
  await releasePushSubscription({
    getSubscription: async () => null,
    removeSaved: async () => {
      removed = true
    },
  })
  expect(removed).toBe(false)
})

test('a failed server delete still unsubscribes, and nothing throws', async () => {
  const { calls, sub } = fakeSub()
  await expect(
    releasePushSubscription({
      getSubscription: async () => sub,
      removeSaved: async () => {
        throw new Error('offline')
      },
    })
  ).resolves.toBeUndefined()
  expect(calls).toEqual(['unsubscribe'])
})

test('failures reading or unsubscribing never block sign-out', async () => {
  await expect(
    releasePushSubscription({
      getSubscription: async () => {
        throw new Error('no service worker')
      },
      removeSaved: async () => undefined,
    })
  ).resolves.toBeUndefined()

  const { sub } = fakeSub(true)
  await expect(
    releasePushSubscription({
      getSubscription: async () => sub,
      removeSaved: async () => undefined,
    })
  ).resolves.toBeUndefined()
})

test('a step that never settles gives up after the timeout', async () => {
  const started = Date.now()
  await releasePushSubscription(
    { getSubscription: () => new Promise(() => {}), removeSaved: async () => undefined },
    50
  )
  expect(Date.now() - started).toBeLessThan(1000)
})

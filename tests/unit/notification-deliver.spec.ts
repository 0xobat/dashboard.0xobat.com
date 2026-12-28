import { test, expect } from '@playwright/test'
import { sendClaimed } from '../../lib/notifications/deliver'

test('a send that throws releases the claim and still fails', async () => {
  let released = 0
  await expect(
    sendClaimed(
      async () => {
        throw new Error('subscriptions could not load')
      },
      async () => {
        released++
      }
    )
  ).rejects.toThrow('subscriptions could not load')
  expect(released).toBe(1)
})

test('a send no device received releases the claim; a delivered one keeps it', async () => {
  let released = 0
  const release = async () => {
    released++
  }
  await sendClaimed(async () => ({ sent: 0 }), release)
  expect(released).toBe(1)
  await sendClaimed(async () => ({ sent: 2 }), release)
  expect(released).toBe(1)
})

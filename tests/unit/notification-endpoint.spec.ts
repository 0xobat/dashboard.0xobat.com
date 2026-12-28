import { test, expect } from '@playwright/test'
import { isAllowedPushEndpoint } from '../../lib/notifications/endpoint'

test('known push services are allowed', () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/abc123',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://api.push.apple.com/3/device/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://FCM.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com./fcm/send/abc',
  ]) {
    expect(isAllowedPushEndpoint(url), url).toBe(true)
  }
})

test('look-alike hosts are rejected', () => {
  for (const url of [
    'https://fcm.googleapis.com.evil.com/fcm/send/abc',
    'https://evilfcm.googleapis.com/fcm/send/abc',
    'https://evilpush.apple.com/abc',
    'https://notify.windows.com.attacker.net/w',
    'https://localhost/abc',
    'https://127.0.0.1/abc',
    'https://169.254.169.254/latest/meta-data',
  ]) {
    expect(isAllowedPushEndpoint(url), url).toBe(false)
  }
})

test('ports, userinfo and non-https are rejected', () => {
  for (const url of [
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://user@fcm.googleapis.com/fcm/send/abc',
    'http://fcm.googleapis.com/fcm/send/abc',
    'ftp://fcm.googleapis.com/abc',
  ]) {
    expect(isAllowedPushEndpoint(url), url).toBe(false)
  }
})

test('non-strings, junk and overlong values are rejected', () => {
  expect(isAllowedPushEndpoint(undefined)).toBe(false)
  expect(isAllowedPushEndpoint(42)).toBe(false)
  expect(isAllowedPushEndpoint('not a url')).toBe(false)
  expect(isAllowedPushEndpoint(`https://fcm.googleapis.com/${'a'.repeat(2000)}`)).toBe(false)
})

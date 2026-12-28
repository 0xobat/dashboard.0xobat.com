import { describe, expect, test } from 'bun:test'

import { callerFor } from '../src/auth'
import { RateLimiter } from '../src/rate-limit'

const callers = [
  { caller: 'claude' as const, token: 'c'.repeat(40) },
  { caller: 'reader' as const, token: 'v'.repeat(40) },
]

describe('callerFor', () => {
  test('maps each token to its own caller', () => {
    expect(callerFor(`Bearer ${'c'.repeat(40)}`, callers)).toBe('claude')
    expect(callerFor(`bearer ${'v'.repeat(40)}`, callers)).toBe('reader')
  })

  test('rejects missing, malformed and unknown tokens', () => {
    expect(callerFor(undefined, callers)).toBeUndefined()
    expect(callerFor('c'.repeat(40), callers)).toBeUndefined()
    expect(callerFor(`Basic ${'c'.repeat(40)}`, callers)).toBeUndefined()
    expect(callerFor(`Bearer ${'c'.repeat(39)}`, callers)).toBeUndefined()
    expect(callerFor('Bearer ', callers)).toBeUndefined()
  })
})

describe('RateLimiter', () => {
  test('allows a minute of calls, then refuses until the bucket refills', () => {
    let now = 0
    const limiter = new RateLimiter({ read: 3, write: 1 }, () => now)
    expect(limiter.take('claude', 'read').ok).toBe(true)
    expect(limiter.take('claude', 'read').ok).toBe(true)
    expect(limiter.take('claude', 'read').ok).toBe(true)
    const refused = limiter.take('claude', 'read')
    expect(refused).toEqual({ ok: false, retryAfterSeconds: 20 })
    now += 20_000
    expect(limiter.take('claude', 'read').ok).toBe(true)
  })

  test('keeps callers and access levels apart', () => {
    const limiter = new RateLimiter({ read: 1, write: 1 }, () => 0)
    expect(limiter.take('claude', 'write').ok).toBe(true)
    expect(limiter.take('claude', 'write').ok).toBe(false)
    expect(limiter.take('claude', 'read').ok).toBe(true)
    expect(limiter.take('reader', 'read').ok).toBe(true)
  })
})

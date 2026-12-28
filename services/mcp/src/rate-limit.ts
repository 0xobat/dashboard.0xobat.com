import type { Caller } from './auth'

export type ToolAccess = 'read' | 'write'

/** Calls allowed per minute for each caller, per access level. */
export type RateLimits = Record<ToolAccess, number>

export const DEFAULT_RATE_LIMITS: RateLimits = { read: 120, write: 20 }

export type RateDecision = { ok: true } | { ok: false; retryAfterSeconds: number }

interface Bucket {
  tokens: number
  updatedAt: number
}

/**
 * In-memory token bucket per caller and access level. Each bucket holds up to a
 * minute's allowance and refills continuously, so a burst is allowed but the
 * sustained rate is capped. State resets when the gateway restarts, which is
 * fine for a single local process.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>()

  constructor(
    private readonly limits: RateLimits = DEFAULT_RATE_LIMITS,
    private readonly now: () => number = Date.now
  ) {}

  take(caller: Caller, access: ToolAccess): RateDecision {
    const capacity = this.limits[access]
    const perMs = capacity / 60_000
    const key = `${caller}:${access}`
    const t = this.now()
    const bucket = this.buckets.get(key) ?? { tokens: capacity, updatedAt: t }
    bucket.tokens = Math.min(capacity, bucket.tokens + (t - bucket.updatedAt) * perMs)
    bucket.updatedAt = t
    this.buckets.set(key, bucket)

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1
      return { ok: true }
    }
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((1 - bucket.tokens) / perMs / 1000)),
    }
  }
}

import jwt from 'jsonwebtoken'
import jwkToPem from 'jwk-to-pem'
import { createHash, timingSafeEqual } from 'crypto'

import { getPlaidClient } from './client'

const MAX_CACHED_KEYS = 10
const KEY_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours
const FAILED_TTL_MS = 60 * 1000
const MAX_LOOKUPS_PER_MINUTE = 10
const MAX_TOKEN_AGE_SECONDS = 300 // 5 minutes
// Plaid's key ids are UUIDs
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Plaid's webhook signing keys by key id. The id comes from a token nobody has
 * verified yet, so made-up ones must not turn into Plaid calls: it has to look
 * like a key id, one that failed is not asked again for a minute, and lookups
 * are capped per minute. A webhook turned away by the cap is retried by Plaid.
 * Pinned by tests/unit/plaid-webhook-verify.spec.ts.
 */
export function createKeyStore(fetchPem: (kid: string) => Promise<string>, now = Date.now) {
  const keys = new Map<string, { pem: string; cachedAt: number }>()
  // Both hold at most MAX_LOOKUPS_PER_MINUTE entries: every one took a lookup.
  const failed = new Map<string, number>()
  let lookups: number[] = []

  return {
    async pemFor(kid: string): Promise<string> {
      if (!UUID_RE.test(kid)) throw new Error('Invalid webhook JWT: malformed kid')
      const cached = keys.get(kid)
      if (cached && now() - cached.cachedAt <= KEY_TTL_MS) return cached.pem

      for (const [id, at] of failed) if (now() - at > FAILED_TTL_MS) failed.delete(id)
      if (failed.has(kid)) throw new Error('Webhook key lookup recently failed for this kid')
      lookups = lookups.filter((at) => now() - at <= 60_000)
      if (lookups.length >= MAX_LOOKUPS_PER_MINUTE) {
        throw new Error('Too many webhook key lookups; try again in a minute')
      }
      lookups.push(now())

      let pem: string
      try {
        pem = await fetchPem(kid)
      } catch (error) {
        failed.set(kid, now())
        throw error
      }
      keys.delete(kid)
      if (keys.size >= MAX_CACHED_KEYS) {
        // Evict oldest entry
        const oldest = keys.keys().next().value
        if (oldest) keys.delete(oldest)
      }
      keys.set(kid, { pem, cachedAt: now() })
      return pem
    },
  }
}

const keyStore = createKeyStore(async (kid) => {
  const response = await getPlaidClient().webhookVerificationKeyGet({ key_id: kid })
  return jwkToPem(response.data.key as jwkToPem.JWK)
})

/**
 * Verify a Plaid webhook JWT token and validate the request body hash.
 */
export async function verifyWebhook(token: string, rawBody: string): Promise<boolean> {
  // 1. Decode JWT header without validating to get kid and algorithm
  const decoded = jwt.decode(token, { complete: true })

  if (!decoded || typeof decoded === 'string') {
    throw new Error('Invalid webhook JWT: unable to decode token')
  }

  if (decoded.header.alg !== 'ES256') {
    throw new Error('Invalid webhook JWT: unexpected algorithm')
  }

  const kid = decoded.header.kid
  if (!kid) {
    throw new Error('Invalid webhook JWT: missing kid in header')
  }

  // 2. Fetch public key (cached, and limited: see createKeyStore)
  const pem = await keyStore.pemFor(kid)

  // 3. Verify JWT signature with clock tolerance
  const payload = jwt.verify(token, pem, {
    algorithms: ['ES256'],
    clockTolerance: 30,
  }) as jwt.JwtPayload

  // 4. Reject tokens older than 5 minutes (replay protection)
  const iat = payload.iat ?? 0
  if (Date.now() / 1000 - iat > MAX_TOKEN_AGE_SECONDS) {
    throw new Error('Invalid webhook JWT: token too old')
  }

  // 5. Verify request body hash. Plaid's claim is `request_body_sha256` (hex SHA-256
  // of the raw body) — https://plaid.com/docs/api/webhooks/webhook-verification/
  const expectedHash = payload.request_body_sha256
  if (typeof expectedHash !== 'string' || !expectedHash) {
    throw new Error('Invalid webhook JWT: missing request_body_sha256 in payload')
  }

  const actual = createHash('sha256').update(rawBody).digest()
  const expected = Buffer.from(expectedHash, 'hex')

  // Constant-time compare; length check first because timingSafeEqual throws on mismatch
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error('Invalid webhook: request body hash mismatch')
  }

  return true
}

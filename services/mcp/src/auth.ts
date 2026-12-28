import { createHash, timingSafeEqual } from 'node:crypto'

/** Callers the gateway knows. Each has its own token; one leaked token grants only its own access. */
export type Caller = 'claude' | 'reader' | 'snapshot'

export const MIN_TOKEN_LENGTH = 32

/** Throws at startup if a configured token is too weak. */
export function assertStrongToken(token: string, name: string): string {
  if (token.trim().length < MIN_TOKEN_LENGTH) {
    throw new Error(`${name} must be at least ${MIN_TOKEN_LENGTH} characters`)
  }
  return token.trim()
}

/** One accepted bearer token and the caller it identifies. */
export interface CallerToken {
  caller: Caller
  token: string
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest()

/**
 * The caller whose token an `Authorization: Bearer <token>` header carries, or undefined.
 *
 * Constant time: hashing both sides keeps each comparison
 * length-independent, and every configured token is compared with no early exit,
 * so timing says nothing about which token, if any, matched.
 */
export function callerFor(
  authorizationHeader: string | undefined,
  callers: readonly CallerToken[]
): Caller | undefined {
  if (!authorizationHeader) return undefined
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorizationHeader)
  if (!match?.[1]) return undefined
  const presented = digest(match[1])
  let found: Caller | undefined
  for (const c of callers) {
    if (timingSafeEqual(presented, digest(c.token)) && found === undefined) found = c.caller
  }
  return found
}

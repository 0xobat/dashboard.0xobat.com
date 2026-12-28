import {
  createRemoteJWKSet,
  errors as joseErrors,
  type JWTPayload,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose'

import type { Caller } from './auth'

/**
 * OAuth resource-server mode (MCP authorization spec 2025-11-25).
 *
 * The gateway never issues tokens. An external authorization server (Supabase
 * Auth's OAuth 2.1 server, or any issuer with a JWKS) signs them; the gateway
 * checks signature, issuer, audience, expiry and, when configured, the OAuth
 * client, then maps the single owner subject to the `claude` caller. Every other
 * subject is refused. The token is never forwarded: the gateway calls the
 * finance API with its own keys (no token passthrough).
 *
 * See docs/mcp-remote.md for the research and design.
 */

/** Asymmetric only: a JWKS cannot carry an HS256 secret, and `none` is never accepted. */
export const ACCEPTED_ALGORITHMS = ['RS256', 'ES256'] as const

/** Allowance for clock drift between the authorization server and the gateway. */
export const CLOCK_TOLERANCE_SECONDS = 30

export interface OAuthConfig {
  /** The canonical MCP server URL, exactly as entered in claude.ai (RFC 8707 / RFC 9728 `resource`). */
  resource: string
  /** The authorization server's issuer, e.g. `https://<ref>.supabase.co/auth/v1`. */
  issuer: string
  jwksUrl: string
  /** Accepted `aud` values. The resource URL when the server binds tokens to it; `authenticated` for Supabase. */
  audiences: string[]
  /**
   * OAuth clients whose tokens are accepted (`client_id` claim). Required when the
   * audience is not the resource URL, so a plain web-session token from the same
   * issuer cannot be replayed at the gateway.
   */
  clientIds: string[]
  /** The one subject (`sub`) allowed in. Any other signed-in user is refused. */
  ownerSubject: string
  /** Caller the owner maps to. */
  caller: Caller
  /** Advertised in the protected resource metadata and the 401 challenge, when set. */
  scopes: string[]
}

export type OAuthDecision =
  | { ok: true; caller: Caller }
  | {
      ok: false
      /** 401: no or bad token (client should sign in again). 403: valid token, not allowed. 503: keys unreachable. */
      status: 401 | 403 | 503
      reason:
        | 'invalid_token'
        | 'expired_token'
        | 'wrong_issuer'
        | 'wrong_audience'
        | 'wrong_client'
        | 'subject_refused'
        | 'keys_unavailable'
    }

export interface OAuthVerifier {
  readonly config: OAuthConfig
  verify(token: string): Promise<OAuthDecision>
}

/** Path-specific metadata URL for the resource (RFC 9728 section 3.1). */
export function resourceMetadataUrl(resource: string): string {
  const url = new URL(resource)
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  return `${url.origin}/.well-known/oauth-protected-resource${path}`
}

/** Paths on the gateway that answer with the protected resource metadata. */
export function resourceMetadataPaths(resource: string): string[] {
  const specific = new URL(resourceMetadataUrl(resource)).pathname
  return [...new Set([specific, '/.well-known/oauth-protected-resource'])]
}

/** The protected resource metadata document (RFC 9728 section 2). */
export function protectedResourceMetadata(config: OAuthConfig): Record<string, unknown> {
  return {
    resource: config.resource,
    // Claude uses only the first entry; there is only one.
    authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'],
    resource_name: 'Finance Hub',
    ...(config.scopes.length > 0 ? { scopes_supported: config.scopes } : {}),
  }
}

const quote = (s: string) => `"${s.replace(/["\\]/g, '')}"`

/** `WWW-Authenticate` for a 401 (RFC 6750 section 3, RFC 9728 section 5.1). */
export function bearerChallenge(config: OAuthConfig, error?: 'invalid_token'): string {
  const parts = [`resource_metadata=${quote(resourceMetadataUrl(config.resource))}`]
  if (config.scopes.length > 0) parts.push(`scope=${quote(config.scopes.join(' '))}`)
  if (error) parts.push(`error=${quote(error)}`)
  return `Bearer ${parts.join(', ')}`
}

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

/** True when the bearer value is shaped like a JWS compact token. Static caller tokens never are. */
export function looksLikeJwt(token: string): boolean {
  return JWT_SHAPE.test(token)
}

function clientIdOf(payload: JWTPayload): string | undefined {
  const value = payload.client_id ?? payload.azp
  return typeof value === 'string' ? value : undefined
}

class KeysUnavailable extends Error {}

export interface CreateVerifierOptions {
  /** Injected in tests (a local JWKS). Defaults to fetching `config.jwksUrl`. */
  keys?: JWTVerifyGetKey
  /** Injected in tests. */
  now?: () => Date
}

export function createOAuthVerifier(
  config: OAuthConfig,
  opts: CreateVerifierOptions = {}
): OAuthVerifier {
  // jose caches the key set and refetches (with a cooldown) when a new `kid` appears.
  const remote =
    opts.keys ??
    createRemoteJWKSet(new URL(config.jwksUrl), {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    })
  // Any failure to obtain the key set (network error, timeout, non-200, bad JSON, malformed
  // set) is an outage, not a bad token: answering 401 would send Claude round the sign-in
  // loop. Only "no key matches this token" stays the caller's problem.
  const keys: JWTVerifyGetKey = async (header, token) => {
    try {
      return await remote(header, token)
    } catch (err) {
      if (
        err instanceof joseErrors.JWKSNoMatchingKey ||
        err instanceof joseErrors.JWKSMultipleMatchingKeys ||
        err instanceof joseErrors.JOSENotSupported
      ) {
        throw err
      }
      throw new KeysUnavailable()
    }
  }

  return {
    config,
    async verify(token: string): Promise<OAuthDecision> {
      if (!looksLikeJwt(token)) return { ok: false, status: 401, reason: 'invalid_token' }

      let payload: JWTPayload
      try {
        ;({ payload } = await jwtVerify(token, keys, {
          issuer: config.issuer,
          audience: config.audiences,
          algorithms: [...ACCEPTED_ALGORITHMS],
          requiredClaims: ['exp', 'sub'],
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
          ...(opts.now ? { currentDate: opts.now() } : {}),
        }))
      } catch (err) {
        if (err instanceof joseErrors.JWTExpired) {
          return { ok: false, status: 401, reason: 'expired_token' }
        }
        if (err instanceof joseErrors.JWTClaimValidationFailed) {
          if (err.claim === 'iss') return { ok: false, status: 401, reason: 'wrong_issuer' }
          if (err.claim === 'aud') return { ok: false, status: 401, reason: 'wrong_audience' }
          return { ok: false, status: 401, reason: 'invalid_token' }
        }
        if (err instanceof KeysUnavailable || err instanceof joseErrors.JWKSTimeout) {
          return { ok: false, status: 503, reason: 'keys_unavailable' }
        }
        if (err instanceof joseErrors.JOSEError) {
          return { ok: false, status: 401, reason: 'invalid_token' }
        }
        // Network failure fetching the key set, or a non-JSON answer: not the caller's fault.
        return { ok: false, status: 503, reason: 'keys_unavailable' }
      }

      // A token from the right issuer but another OAuth client (or none: a web session) is
      // not for this gateway. 401 so the client signs in again through the right client.
      if (config.clientIds.length > 0) {
        const clientId = clientIdOf(payload)
        if (clientId === undefined || !config.clientIds.includes(clientId)) {
          return { ok: false, status: 401, reason: 'wrong_client' }
        }
      }

      // Signed in, but not the owner: signing in again will not help.
      if (payload.sub !== config.ownerSubject) {
        return { ok: false, status: 403, reason: 'subject_refused' }
      }
      return { ok: true, caller: config.caller }
    },
  }
}

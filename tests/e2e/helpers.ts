import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** storageState file produced by auth.setup.ts */
export const AUTH_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '.auth',
  'user.json'
)

/**
 * Authenticated specs run only when fixture credentials exist in
 * .env.e2e.local (E2E_EMAIL / E2E_PASSWORD). Use a DEDICATED test user —
 * the specs create and delete accounts belonging to whoever signs in.
 * All app data is userId-scoped, so a dedicated user is fully isolated.
 */
export const hasCreds = !!process.env.E2E_EMAIL && !!process.env.E2E_PASSWORD

/** Empty storage state used when auth specs are skipped. */
export const EMPTY_STATE = { cookies: [], origins: [] }

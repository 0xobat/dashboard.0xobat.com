import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid'

const globalForPlaid = globalThis as unknown as {
  plaidClient: PlaidApi | undefined
}

/** False until the host has put its Plaid keys in the environment. */
export function plaidConfigured(): boolean {
  return Boolean(process.env.PLAID_CLIENT_ID?.trim() && process.env.PLAID_SECRET?.trim())
}

function createPlaidClient(): PlaidApi {
  const clientId = process.env.PLAID_CLIENT_ID
  const secret = process.env.PLAID_SECRET
  const env = process.env.PLAID_ENV || 'sandbox'

  if (process.env.NODE_ENV === 'production' && env === 'sandbox') {
    throw new Error('PLAID_ENV must not be sandbox in production')
  }

  if (!clientId || !secret) {
    throw new Error('PLAID_CLIENT_ID and PLAID_SECRET must be set')
  }

  const configuration = new Configuration({
    basePath: PlaidEnvironments[env],
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': clientId,
        'PLAID-SECRET': secret,
      },
    },
  })

  return new PlaidApi(configuration)
}

/**
 * Get the singleton Plaid client.
 *
 * Lazy-initialized on first call so importing this module doesn't trigger
 * env-var validation. Vercel's "Collecting page data" build step would
 * otherwise fail when PLAID_ENV=sandbox and NODE_ENV=production (which is
 * the default for preview builds).
 *
 * Cached on globalThis to survive HMR module reloads in dev.
 */
export function getPlaidClient(): PlaidApi {
  return (globalForPlaid.plaidClient ??= createPlaidClient())
}

/** The app name Plaid Link shows the user while they connect a bank. */
export function plaidClientName(): string {
  return process.env.PLAID_CLIENT_NAME?.trim() || 'Finance Hub'
}

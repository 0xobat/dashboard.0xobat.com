/**
 * Point every Plaid Item at PLAID_WEBHOOK_URL.
 *
 * Items only get a webhook when one is passed at link time (or in an update-mode
 * link token). A bank connected before PLAID_WEBHOOK_URL was set, or before it
 * changed (a new domain), has nowhere to send SYNC_UPDATES_AVAILABLE, so new
 * transactions wait at Plaid for the daily sync. This repairs existing Items in
 * place via /item/webhook/update; no re-link needed. When to run it:
 * docs/plaid.md.
 *
 * Dry-run by default — prints each Item's current webhook and what would change.
 * Pass --apply to write. Idempotent: Items already on the target URL are skipped.
 *
 * Plaid confirms each update by sending WEBHOOK_UPDATE_ACKNOWLEDGED to the new
 * URL; the webhook route logs it as an unhandled ITEM code, which is expected.
 *
 * Usage, with the deployment's environment loaded (DATABASE_URL,
 * TOKEN_ENCRYPTION_KEY, the Plaid keys and PLAID_WEBHOOK_URL):
 *   bun scripts/register-plaid-webhooks.ts
 *   bun scripts/register-plaid-webhooks.ts --apply
 */

import { decrypt } from '../lib/crypto'
import { getPlaidClient } from '../lib/plaid/client'
import { prisma } from '../lib/prisma'

async function main() {
  const apply = process.argv.includes('--apply')
  const target = process.env.PLAID_WEBHOOK_URL?.trim()

  if (!target) throw new Error('PLAID_WEBHOOK_URL is not set')
  if (!target.startsWith('https://')) throw new Error(`PLAID_WEBHOOK_URL must be https: ${target}`)

  const client = getPlaidClient()
  const items = await prisma.plaidItem.findMany({
    select: { id: true, institutionName: true, accessToken: true },
    orderBy: { createdAt: 'asc' },
  })

  console.log(`${apply ? 'APPLY' : 'DRY RUN'} — target ${target}\n`)

  let changed = 0
  for (const item of items) {
    const name = item.institutionName ?? item.id
    const accessToken = decrypt(item.accessToken)
    const current = (await client.itemGet({ access_token: accessToken })).data.item.webhook || null

    if (current === target) {
      console.log(`  ok       ${name}`)
      continue
    }

    console.log(`  ${apply ? 'update' : 'would'}   ${name}: ${current ?? '(none)'} → ${target}`)
    if (apply) {
      await client.itemWebhookUpdate({ access_token: accessToken, webhook: target })
    }
    changed++
  }

  console.log(
    `\n${changed} of ${items.length} item(s) ${apply ? 'updated' : 'need updating (re-run with --apply)'}`
  )
}

main()
  .catch((error) => {
    console.error(error?.response?.data ?? error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

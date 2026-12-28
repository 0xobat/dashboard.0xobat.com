# Bank connections (Plaid)

The hub reads transactions and balances through [Plaid](https://plaid.com). Setting up your own Plaid keys is covered in the [README](../README.md); this page covers day-to-day use.

## Connecting a bank

1. Open **Settings › Connections** and choose **Connect a bank**.
2. Plaid's window opens. Find your bank and sign in there. The hub never sees your bank password.
3. Pick the accounts to share.
4. Back in the hub, the accounts appear under Accounts and the first sync starts. Plaid is asked for up to two years of history; how much arrives depends on the bank.

**Choose accounts** on a connection reopens Plaid to add or remove accounts for that bank.

## Syncing

- Plaid tells the hub when new transactions are ready, and a daily job syncs every connection as a fallback.
- **Sync now** in Settings › Connections runs a sync straight away.
- Each sync also saves the day's balance for every linked account. The monthly review uses those to fill month-end balances.
- Pending transactions are shown as pending and are replaced when the bank posts them.

A bank learns where to send its "new transactions" message when it is connected. If you set or change `PLAID_WEBHOOK_URL` after connecting banks (a new domain, for example), point the existing connections at it once. With the deployment's environment loaded:

```bash
bun scripts/register-plaid-webhooks.ts           # shows what would change
bun scripts/register-plaid-webhooks.ts --apply   # writes it
```

Reconnecting a bank does the same for that one bank. Until then the daily job still picks its transactions up.

## When a connection needs attention

Banks expire sign-ins from time to time. The Dashboard page then shows a notice, and the connection shows **Reconnect**. Reconnecting opens Plaid for that bank only and keeps all history. Until it is done, that bank's accounts stop updating and the monthly review cannot be marked reviewed.

## Disconnecting and deleting

- **Disconnect** removes the bank connection and every account linked to it. Transactions and balance history are kept.
- An account that is still connected cannot be deleted on its own. Disconnect its bank first.
- Deleting an account with history closes it instead: months you have already reviewed keep it, and later months stop counting it.

## Categories

New transactions are categorised in this order:

1. Your rules (Settings › Rules).
2. Plaid's own category, mapped to yours.
3. A language model, if `OPENROUTER_API_KEY` is set.

Anything left uncertain lands in **Needs review** on the Transactions page. Changing a category there offers to save a rule for next time.

## Bank logos

Accounts show their bank's initials until a logo is stored. To fetch each bank's own site icon (only banks listed in `INSTITUTION_DOMAINS` in `lib/finance/institution-logo.ts`; nothing is asked of a third-party service), run this once and again after adding a new bank:

```bash
export DATABASE_URL='…' DIRECT_URL='…'
IMPORT_TARGET=production bun scripts/import/institution-logos.ts --confirm-production
```

`IMPORT_TARGET=local` is for a database on this machine. Add `--refresh` to replace logos already stored.

## Banks Plaid does not cover

Use **Settings › Import** to upload the bank's CSV export. See the help text on that page for the columns it needs.

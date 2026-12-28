# Finance Hub

[![Checks](https://github.com/0xobat/dashboard.0xobat.com/actions/workflows/checks.yml/badge.svg)](https://github.com/0xobat/dashboard.0xobat.com/actions/workflows/checks.yml) [![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

Personal finance hub: Plaid-synced transactions, categories, budget, net worth, runway and financial goals. Self-hosted, one user per deployment, for Canadian accounts, installable as a PWA.

The product spec is [`docs/spec.md`](docs/spec.md). Architecture, the design system and working rules are in [`CLAUDE.md`](CLAUDE.md). To report a security problem, see [`SECURITY.md`](SECURITY.md); to contribute, [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Stack

| Layer     | Tech                                               |
| --------- | -------------------------------------------------- |
| Framework | Next.js 16 (App Router)                            |
| Language  | TypeScript                                         |
| Styling   | Tailwind CSS v4, Inter, tokens in `app/tokens.css` |
| UI        | shadcn/ui primitives plus finance components       |
| Auth      | Supabase SSR Auth                                  |
| Database  | PostgreSQL (Supabase) through Prisma               |
| Bank data | Plaid                                              |
| State     | TanStack React Query                               |
| Charts    | Recharts, and `@nivo/sankey` for the cash flow     |
| Agents    | MCP gateway in `services/mcp`, deployed on Fly     |
| Hosting   | Vercel, with two daily crons (`vercel.json`)       |

## Pages

| Page           | Route           | What it shows                                                        |
| -------------- | --------------- | -------------------------------------------------------------------- |
| Dashboard      | `/`             | Left to spend this week, notices, spending, budget, net worth, goals |
| Accounts       | `/accounts`     | Accounts by type, net worth chart, month-end balances, Plaid connect |
| Transactions   | `/transactions` | Date-grouped list, category editor, needs-review filter              |
| Reports        | `/reports`      | Cash flow, income and expense breakdowns                             |
| Budget         | `/budget`       | Four buckets: Fixed, Build, Goals, Spending                          |
| Recurring      | `/recurring`    | Monthly bills and income, paid or due                                |
| Runway         | `/runway`       | Personal and business runway                                         |
| Business       | `/business`     | Latest Venn snapshot                                                 |
| Goals          | `/goals`        | Savings, net worth, revenue and custom goals                         |
| Monthly review | `/review`       | Month-end walkthrough that locks the month                           |
| Settings       | `/settings`     | Connections, accounts, categories, rules, import                     |

## Getting started

To run it on your own machine you need [Bun](https://bun.sh) 1.3, Node 22, Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development). The local Supabase stack gives you the database and sign-in; nothing leaves your machine.

```bash
bun install
supabase init && supabase start   # prints the API URL, the anon key and the database URL
cp .env.example .env.local
```

In `.env.local`, fill in four values from `supabase status`; nothing else is needed to start:

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the API URL and the anon (or publishable) key
- `DATABASE_URL` and `DIRECT_URL`: the database URL, in both

Create your user in the local Studio (Authentication › Users, "Add user", auto-confirm on), then prepare the database and start the app:

```bash
export DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' DIRECT_URL="$DATABASE_URL"
IMPORT_TARGET=local bun run db:setup   # tables, row level security, your starting categories
bun run dev                            # http://localhost:3000
```

Sign in with that user. Without Plaid keys the hub still works: add accounts by hand under Settings › Accounts and bring transactions in under Settings › Import.

## Self-hosting

The hub is built for one person, in Canada: amounts are in CAD, dates follow the Canadian time zone you choose and Plaid Link offers Canadian banks only. Each person runs their own copy with their own Supabase project and their own Plaid account. Do not put a second person on your deployment or lend out your Plaid keys: their bank data would run under your Plaid agreement, and the finance API and MCP gateway act for one owner.

You need a Supabase project, a Plaid account, somewhere to host a Next.js app (Vercel is assumed below) and, for AI categorisation, an OpenRouter key.

### 1. Supabase project and your user

1. Create a Supabase project. Put its pooled connection string in `DATABASE_URL` (the transaction pooler on port 6543 needs `?pgbouncer=true` at the end) and its direct one in `DIRECT_URL`, and the project URL and anon key in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
2. Create your user in Supabase under Authentication › Users.
3. **Turn public sign-ups off** (Authentication › Sign In / Providers › "Allow new users to sign up"). Until you do, sign-up is open to anyone who finds the address. As a second lock, set `ALLOWED_EMAILS` to your email (several are separated by commas): any other address is refused at sign-up and sign-in. Unset, anyone who can sign up gets in.
4. Under Authentication › URL Configuration, set the site URL to your domain and add `https://your-domain/auth/callback` to the redirect URLs.

### 2. Database setup

One command prepares the database. Give it the two URLs on purpose, in one shell:

```bash
export DATABASE_URL='…' DIRECT_URL='…'
IMPORT_TARGET=production bun run db:setup -- --confirm-production
```

It does three things, in order, and stops at the first that fails:

1. Creates the tables (`prisma migrate deploy`). The baseline migration also locks them: it takes table access away from Supabase's `anon` and `authenticated` roles and turns on row level security for every table, so `prisma migrate deploy` on its own is safe. Without that lock, anyone holding the public anon key, which ships in the browser bundle, could read and change the ledger through Supabase's Data API.
2. Runs `prisma/rls-policies.sql`, which adds the policies and checks that no table was missed.
3. Gives your user the starting categories. Without categories, synced transactions stay uncategorised.

`IMPORT_TARGET=local` is for a database on this machine. Anything hosted, your own project included, counts as `production` and needs the flag. The command is safe to repeat: it skips what is already done and never touches a user who already has categories. If it reports that there is no user yet, do step 1.2 and run it again. Edit the categories afterwards in Settings › Categories.

### 3. Plaid

1. Open your own Plaid account at [dashboard.plaid.com](https://dashboard.plaid.com). Sandbox keys work at once. Real banks need production access, which Plaid grants after an application and a security questionnaire, and some banks that sign in through OAuth need a further registration. Expect days, not minutes.
2. Set `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV` (`sandbox` or `production`).
3. For banks that sign in through OAuth, which includes most large Canadian banks, register `https://your-domain/api/plaid/oauth-redirect` under Allowed redirect URIs in the Plaid dashboard and set `PLAID_REDIRECT_URI` to the same value. Without it those banks cannot return to the app.
4. Set `PLAID_WEBHOOK_URL` to `https://your-domain/api/plaid/webhook`.
5. Generate `TOKEN_ENCRYPTION_KEY` (command in `.env.example`). It encrypts the Plaid access tokens at rest. Keep it: losing it means reconnecting every bank.

### 4. Deploy

1. Deploy to Vercel with every variable from `.env.example` that applies to you. `vercel.json` runs two daily jobs at fixed UTC times, whatever your time zone: the bank sync (with exchange rates) at 13:00 UTC and notifications at 14:00 UTC. Both need `CRON_SECRET`: Vercel sends it for you once it is set, and without it the jobs are refused, so nothing syncs or notifies on its own.
2. Optional: `OPENROUTER_API_KEY` for AI categorisation (rules and Plaid's own labels still work without it), the VAPID keys for phone notifications ([`docs/notifications.md`](docs/notifications.md)), and the finance API keys with the MCP gateway for Claude ([`docs/mcp.md`](docs/mcp.md)).
3. Sign in, connect a bank under Settings, and check that Accounts and Transactions fill in.

### 5. Make it yours

- **Name.** Settings › Profile sets the name in the menu. `PLAID_CLIENT_NAME` sets the app name Plaid Link shows (default "Finance Hub").
- **Time zone.** Settings › Profile sets the zone "today" and "this month" are read in (default Toronto).
- **Categories.** Settings › Categories edits the starting set, and sets which budget bucket (Fixed, Build, Goals, Spending) a category belongs to.
- **Business module.** Off by default. It shows business cash, spending and revenue from snapshots a scheduled Claude task writes from Venn ([`docs/business-snapshot-job.md`](docs/business-snapshot-job.md)). Turn it on under Settings › Modules only if you run that job.
- **Older history.** Settings › Import takes CSV exports from Monarch, CIBC, Wealthsimple and American Express, and any other bank's CSV that has a date column, a description column and an amount column (negative is money out) or debit and credit columns. The first upload of a file asks which account it belongs to. Rows before `LEDGER_START` (default 2025-01-01) are left out; set it earlier if your history goes back further. An imported account has no balance until you enter its month-end balances on the Accounts page, so net worth leaves it out until then.
- **GitHub.** The workflows need nothing to pass checks. The Claude workflows need the `CLAUDE_CODE_OAUTH_TOKEN` secret and only answer people with write access. The gateway deploy stays off until the repository variable `FLY_APP` is set (see `.github/workflows/deploy-mcp.yml`).

## Known limits

- **One person per deployment.** There are no roles or sharing.
- **Canadian dollars.** Every total is in CAD and the reporting currency cannot be changed. An account added by hand or by import can be given its own currency, and Plaid accounts carry theirs; other currencies are converted to CAD at the Bank of Canada's monthly rate.
- **Canadian banks.** Plaid Link is opened for Canada only.
- **No demo data.** An empty hub shows empty states until you connect a bank or import a CSV. Plaid is optional: without its keys, Connect a bank is replaced by a note, and accounts added by hand plus CSV imports work throughout.

## Commands

```bash
bun run dev                 # Dev server on port 3000
bun run build               # Production build
bun run lint                # ESLint, zero warnings
bun run check-types         # TypeScript
bun run test:unit           # Unit specs
bun run verify              # lint, types, unit tests, gateway tests, build; must pass before every commit
bun run db:setup            # New database: tables, row level security, starting categories (see Self-hosting)
bun run db:migrate          # Write a migration (local database; a branch one needs MIGRATE_BRANCH_REF)
bun run db:seed-categories  # Reset to the starting categories (retires ones not in the set)
bun run db:studio           # Prisma Studio
bun run mcp:dev             # MCP gateway on port 8787
bun run mcp:smoke           # End-to-end check against a running app and gateway
bun run export:net-worth    # Read-only CSV export of net worth snapshots
```

Environment variables are listed, with notes, in [`.env.example`](.env.example).

`db:migrate` refuses to start unless `DATABASE_URL` and `DIRECT_URL` both point at this machine. For a branch database, set `MIGRATE_BRANCH_REF` to the branch's Supabase project ref; both URLs must be for it. It refuses the production project, which it knows from the `.env` file or, without one, from `PRODUCTION_PROJECT_REF`. Production only ever gets `prisma migrate deploy` (see Release).

## Release

Merging to `main` deploys the app through Vercel. It does **not** touch the database: applying migrations is a manual step, and code that reads a column production does not have yet breaks every screen on that table. For a PR that adds a folder under `prisma/migrations`:

1. Read the SQL. A change that only adds (a table, a nullable column, an enum value) is applied **before** the merge. One that drops or renames something the live app still reads is applied **after** the new version is live.
2. Back up the production database.
3. See what is pending, then apply it, with the production URLs given on purpose:

   ```bash
   export DATABASE_URL='…' DIRECT_URL='…'   # production, in this shell only
   bunx prisma migrate status
   bunx prisma migrate deploy
   ```

4. If the migration adds a table, the same PR adds it to `prisma/rls-policies.sql`. Re-run that file (`bunx prisma db execute --file prisma/rls-policies.sql --schema prisma/schema.prisma`; it is safe to repeat) so row level security covers the new table. `bun run db:setup` does steps 3 and 4 together and checks the result.
5. `bunx prisma migrate status` reports nothing pending. Close that shell.
6. Merge, wait for the Vercel deploy, and open Accounts, Transactions and Budget.

### Coming from version 1

Version 2 replaces the old migration history with one baseline, `0_init`. A database built from the old history already has the tables, so tell Prisma the baseline is applied before the first `prisma migrate deploy`:

1. Back up the database.
2. Clear the old history: `DELETE FROM _prisma_migrations;`
3. Mark the baseline as applied: `bunx prisma migrate resolve --applied 0_init`
4. Run `bun run db:setup` as in Self-hosting. It finds nothing to migrate, re-runs the row level security file and leaves your categories alone.

Pull requests run formatting, lint, types, unit tests, the gateway tests and a scan for committed secrets (`.github/workflows/checks.yml`). To keep a failing one out of `main`, mark the `checks` and `secrets` jobs as required in the GitHub branch protection rule (private repositories need a paid GitHub plan for that).

## Docs

- [`docs/mcp.md`](docs/mcp.md) and [`mcp-remote.md`](docs/mcp-remote.md): the MCP gateway and the claude.ai connector
- [`docs/notifications.md`](docs/notifications.md): web push setup
- [`docs/business-snapshot-job.md`](docs/business-snapshot-job.md): the daily Venn snapshot
- [`docs/spec.md`](docs/spec.md): what the app does and what it leaves out
- [`docs/plaid.md`](docs/plaid.md): connecting, reconnecting and disconnecting banks, webhooks and bank logos
- [`docs/design/`](docs/design): design notes for the budget
- [`CHANGELOG.md`](CHANGELOG.md): what changed in each release

## Licence

[MIT](LICENSE). Copyright Obat ([@0xobat](https://x.com/0xobat)).

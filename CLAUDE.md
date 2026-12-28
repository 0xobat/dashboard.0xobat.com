# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Personal finance hub: Plaid-synced transactions, categories, net worth, runway, and financial goals. Standalone Next.js 16 app with Supabase Auth, Prisma ORM, and Tailwind CSS v4.

The product spec is `docs/spec.md`. Read it before changing scope.

## Commands

```bash
bun run dev                 # Start dev server on port 3000 (Turbopack)
bun run build               # Production build
bun run lint                # ESLint with zero warnings
bun run check-types         # TypeScript type checking
bun run test:unit           # Unit specs (Playwright test runner)
bun run verify              # lint + check-types + test:unit + build; must pass before every commit
bun run db:generate         # Generate Prisma client
bun run db:setup            # New database in one command: migrations, row level security, starting categories
bun run db:migrate          # Run migrations (local DB, or a branch named in MIGRATE_BRANCH_REF; refuses production)
bun run db:studio           # Open Prisma Studio
bun run export:net-worth    # Read-only CSV export of nw_snapshots (output must be outside the repo)
bun run mcp:dev             # MCP gateway on port 8787 (services/mcp)
bun run mcp:smoke           # End-to-end check against a running app and gateway (docs/mcp.md)
```

## Architecture

### Authentication Flow

- **Supabase SSR Auth** via `lib/supabase/` (client.ts, server.ts, middleware.ts)
- **Middleware** protects all routes except: `/api/*`, `/sign-in`, `/sign-up`, `/auth/callback`
- Route group `(auth-pages)` contains public auth pages with shared layout
- A signed-out first visit to `/` lands on `/welcome`, a splash poster with the owner's links, a link to the code and a Sign in link (`app/welcome`, set up in `lib/splash.ts`; empty `links` turns it off; it has its own look and does not use the design tokens); deep links and expired sessions still go to `/sign-in`
- `ALLOWED_EMAILS`, when set, limits who may use the server: `getCurrentUserId` and the proxy both refuse a signed-in user whose email is not listed (`lib/auth/allowed-emails.ts`)
- The proxy skips only `/api/`, `/_next/`, the auth pages and files at the root of `public/`; a folder added to `public/` needs a matcher entry (`tests/unit/proxy-matcher.spec.ts`)

### Data Layer

- **Prisma ORM** with PostgreSQL (Supabase)
- **Server Actions** in `actions/` directory for all data mutations
- **React Query Hooks** in `hooks/` for client-side data fetching and caching
- **Balances**: `balanceToday` (`lib/finance/account-status.ts`) is the one balance per account, read by Accounts, net worth, goals and Runway
- **Time zone**: `Settings.timeZone` (an IANA name, default and check in `lib/finance/time-zone.ts`) is where "today" and "this month" are read; server code reads it with `readTimeZone(userId)` and passes it down, client code uses `useTimeZone` (`hooks/use-profile.ts`)
- **Account currency**: a manual account can be in CAD, USD, EUR or GBP (`ACCOUNT_CURRENCIES` in `lib/finance/currency.ts`), set in Settings › Accounts; a bank-linked account keeps its bank's currency; changing it converts nothing already saved
- **Budget bucket**: set per category in Settings › Categories (Automatic, Fixed, Build, Goals, Spending); a new Fixed category lands in Fixed and a new Investment one in Build (`newCategoryDefaults`)
- **Runway with no answer** names its cause (`lib/finance/runway-blocker.ts`: no finished month of transactions, no Fixed spending, no runway accounts, no balances); accounts without a balance are left out, and the line of credit guardrail is left out when there is no debt account
- **Hide balances**: a per-device switch (`hooks/use-hide-balances.ts`, localStorage). Every balance or net worth figure is drawn through `PrivateBalance` (`components/ui/private-balance.tsx`); a goal also hides its percentage, bar and pace, which would give the balance away beside a visible target
- **Exchange rates**: one CAD rate per currency per month in `fx_rates`, from the Bank of Canada (`lib/finance/fx-rates.ts`), topped up by the daily cron. Past amounts convert at their own month's rate, today's at the latest; there is no fallback rate; `ExchangeRateNotice` (`components/finance/exchange-rate-notice.tsx`) says when a rate is missing or old on every page that converts

### Modules

| Module         | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard      | `/` — left to spend this week (flexible budget, Mon–Sun), notices (needs review, stale feeds, monthly review), spending, budget with pace, business spending, net worth, bills due, runway personal and business, goals, recent transactions (`components/dashboard/`)                                                                                                                                                                                                                                                                                                            |
| Accounts       | `/accounts` — accounts by type, net worth chart, month-end balance editor, Plaid connect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Transactions   | `/transactions` — date-grouped list, inline category editor, needs-review filter, create-rule prompt; `category`, `from`, `to`, `section=flexible` query filters                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Reports        | `/reports` — cash flow (period picker, monthly bars, Sankey, ranked list), 6-month cashflow, income and expense breakdowns, Plaid sync                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Budget         | `/budget` — four buckets: Fixed, Build, Goals, Spending (`lib/finance/budget-buckets.ts`; a category's `bucket`, or its type and variability when null); Build and Goals lines are transfers that land against a target; summary line with savings rate, left in Spending and runway; budgets carry forward until changed, rollover resets each January (`components/budget/`)                                                                                                                                                                                                    |
| Recurring      | `/recurring` — monthly bills and income, paid or due, detector suggestions to accept or ignore (`components/recurring/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Runway         | `/runway` — personal runway months, guardrails, runway accounts, fixed costs, thresholds; Business tab: Venn cash over trailing 3-month net burn, or "not burning cash" (`components/runway/`)                                                                                                                                                                                                                                                                                                                                                                                    |
| Business       | `/business` — optional module, off unless `Settings.businessEnabled` (Settings › Modules; `hooks/use-profile.ts`): off hides its nav item, Home widget, Runway tab and the Revenue goal kind. Latest Venn snapshot: cash, spend and revenue this month, revenue year to date, unpaid invoices, top spend, snapshot time with a stale warning past 24h, link to Venn (`components/business/`, `lib/finance/business.ts`)                                                                                                                                                           |
| Goals          | `/goals` — savings, net worth, revenue (from Venn snapshots, per year or per month) and custom goals with pace needed, archive, reorder; a goal can link to a budget category (`Goal.categoryId`): its card shows that line's monthly target and what has moved, and the budget line shows the goal's progress (`lib/finance/goal-contribution.ts`); `/vision` shows the same page                                                                                                                                                                                                |
| Monthly review | `/review` — finished months; `/review/[month]` opens on Balances (each account's month-end balance and where it came from), then walks through the month and saves figures and notes. Marking reviewed fills linked accounts' month-end balances from Plaid (saved daily balance nearest the month end, within 7 days; the latest balance only for the month that just ended) and locks the month; it is blocked while a connection needs reconnecting or has not synced since the month ended, or an account has no balance (`components/review/`, `lib/finance/month-close.ts`) |
| Settings       | `/settings` — profile (display name, time zone), modules (the Business switch), connections, accounts, categories, categorisation rules, import (known exports and any bank CSV; unmapped files ask for an account)                                                                                                                                                                                                                                                                                                                                                               |

Old `/finance/*` paths redirect to the new routes (`next.config.ts`).

### UI Components

- shadcn/ui primitives in `components/ui/` (button, input, dialog, dropdown-menu, select, ...) follow the tokens through the remapped shadcn variables.
- Finance primitives in `components/ui/`: `WidgetCard`, `ProgressBar`, `Segmented`, `Chip`, `Amount`, `IconTile`, `AccountBadge`, `PageSection`, plus `EmptyState` and the loading skeletons.
- App shell in `components/shell/`: `AppShell`, `SidebarNav`, `TopBar`, `TabBar`, `MenuDrawer`, `AccountMenu`, `nav-items` (`NAV_TABS`, `NAV_MORE`, `NAV_ACCOUNT`).

### Environment Variables

```
DATABASE_URL (Prisma; the pooled connection)
DIRECT_URL (Prisma migrations; the direct connection)
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
ALLOWED_EMAILS (optional; comma-separated emails allowed to sign in; unset means anyone who can sign up)
TOKEN_ENCRYPTION_KEY (64 hex characters; encrypts Plaid access tokens at rest)
PLAID_CLIENT_ID + PLAID_SECRET + PLAID_ENV (optional; without them the hub runs on manual accounts and imports)
PLAID_WEBHOOK_URL (https://your-domain/api/plaid/webhook)
PLAID_REDIRECT_URI (https://your-domain/api/plaid/oauth-redirect; banks that sign in through OAuth)
CRON_SECRET (bearer for /api/cron/sync and /api/cron/notify)
VAPID_PUBLIC_KEY + NEXT_PUBLIC_VAPID_PUBLIC_KEY (same value; web push)
VAPID_PRIVATE_KEY (web push, server only)
VAPID_SUBJECT (mailto: contact for push services, e.g. mailto:you@example.com)
FINANCE_API_KEY_RO / FINANCE_API_KEY_RW (bearers for /api/finance/*; RW for writes)
FINANCE_DRY_RUN_SECRET (signs dry-run ids for writes over 25 rows)
MCP_USER_ID (the Supabase user id /api/finance/* acts for; set it whenever the finance keys are set)
OPENROUTER_API_KEY (optional; AI categorisation)
MODELS_CATEGORIZE (optional; the categoriser model id, default in lib/config.ts)
LEDGER_START (optional; Settings › Import ignores rows before it, default 2025-01-01)
PLAID_CLIENT_NAME (optional; the app name Plaid Link shows)
DEV_ALLOWED_ORIGINS (optional; other machines allowed to load the dev server)
```

Gateway only (`services/mcp`): `FINANCE_API_URL`, `FINANCE_API_KEY_RO`, `FINANCE_API_KEY_RW`, `MCP_TOKEN_CLAUDE`, `MCP_TOKEN_READER`, `MCP_TOKEN_SNAPSHOT`, `PORT`.

Web push setup and the phone steps: `docs/notifications.md`.

### MCP gateway

- `services/mcp` is a separate bun service (port 8787, loopback) that speaks MCP over streamable HTTP and forwards each tool to one `/api/finance/*` route. It holds no database access; every number comes from `lib/finance/` behind the API.
- Callers: `claude` (read and write tools, RW key), `reader` (read tools, RO key), `snapshot` (`record_business_snapshot` only, for the daily Venn job). Writes are audited in `audit_log`; over 25 rows needs a dry run.
- Bank text leaves the API only as `merchantName` or `description`; the gateway labels it as data. Keep new routes to those names.
- `bun run mcp:dev` runs it, `bun run mcp:verify` tests it (part of `verify`), `bun run mcp:smoke` checks a running app and gateway. Setup and the Claude Code connect command: `docs/mcp.md`.

---

## Design System: Finance Hub

Warm dark ground, one honey accent, Inter, Monarch-style information layout. Phone first (390px), installable as a PWA. There is no light theme; `html` keeps `class="dark"`.

### Tokens

Defined once in `app/tokens.css` and exposed to Tailwind through `@theme inline` in `app/globals.css`, so classes read `bg-surface`, `text-muted`, `border-line`, `bg-accent`, `text-positive` and so on. Do not use raw Tailwind palette colours (`neutral-*`, `orange-*`, `bg-black`).

| Token                                  | Use                                                          |
| -------------------------------------- | ------------------------------------------------------------ |
| `bg`                                   | Page ground (`#121110`)                                      |
| `surface`                              | Cards, sidebar, tab bar, date-group bands                    |
| `surface-2`                            | Raised rows, active nav item, toasts, popovers               |
| `surface-3`                            | Progress tracks, pressed segmented item, menu focus          |
| `line` / `line-strong`                 | Borders and dividers / input borders                         |
| `text` / `muted` / `faint`             | Primary / secondary / tertiary text                          |
| `accent` (+ `-hover`, `-ink`, `-soft`) | Primary actions, links, selection, review banner, focus ring |
| `positive` (+ `-soft`, `-strong`)      | Income, remaining, on track; area-chart fill                 |
| `negative` (+ `-soft`)                 | Over budget, stale, errors                                   |
| `blue`, `violet` (+ `-soft`)           | Category and goal colours                                    |

The shadcn variables (`--background`, `--card`, `--primary`, `--border`, `--ring`, `--destructive`, ...) are remapped to these tokens, so `components/ui/*` follow without edits.

Radii: `rounded-card` 18px, `rounded-control` 12px, `rounded-chip` 999px. Type: Inter via `next/font/google`, tabular figures on `body`. Sizes in px: 11 (tab labels), 12–16 (body; 16 on phone), 18 (card and top-bar titles), 20 (section titles), 24, 28 (page titles desktop, big numbers phone), 36 (big numbers desktop).

### Shell

- `AppShell({ title, actions?, children })` wraps every signed-in page.
- Desktop (`lg` and up): 240px left sidebar (the tabs, then Goals, Recurring, Runway, Business, Monthly review; Transactions shows the needs-review count) and a scrolling main column with a page title row.
- Phone: sticky top bar (menu, notifications, centred title, up to two action buttons), content, and a fixed bottom tab bar (`NAV_TABS`: Dashboard, Accounts, Transactions, Reports, Budget). `MenuDrawer` (Radix Dialog) lists `NAV_MORE` (Goals, Recurring, Runway, Business, Monthly review).
- Settings and Import live in the avatar menu, not the nav lists. `AccountMenu` sits at the bottom of the sidebar and the drawer: the app icon as avatar, the display name (`Settings.displayName`, else the start of the email) with the email below, and a chevron. It opens an upward Radix dropdown (`components/ui/dropdown-menu`) with `NAV_ACCOUNT` (Settings, Import), then Sign out in `negative`. No theme or what's-new items.
- Top bar and tab bar use `env(safe-area-inset-*)` so the installed PWA clears the status bar and home indicator. Do not add dead nav links.

### Rules

- Copy is sentence case in plain words ("Spending this month"). No all-caps labels, `uppercase`/`tracking-wider` headings, `font-mono`, pulsing status dots, or "classified"/version/uptime flourishes.
- Money: `Intl.NumberFormat('en-CA', { style: 'currency', currency })` via `Amount`; money out is a plain amount in lists (`−$` where a sign is needed), money in is `+$` in `positive`. Colour is never the only signal.
- Names truncate, amounts never do. Wide tables become stacked rows below `md`.
- Tap targets at least 44px; text contrast at least 4.5:1; visible `accent` focus ring on every interactive element.
- Icons from `lucide-react` only, no emoji. Charts use `recharts` coloured with the token CSS variables; the one exception is the Reports cash flow Sankey (`components/reports/cashflow-sankey.tsx`), which uses `@nivo/sankey` at the owner's request and is still coloured from the token CSS variables.
- Empty data shows an `EmptyState` with one next action, never `NaN` or a blank card. A screen that needs data no hook provides shows an empty state, never invented numbers.

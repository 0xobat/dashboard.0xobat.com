# Finance Hub: product spec

What the app is and what it is not. Setup is in the [README](../README.md); architecture, the design system and working rules are in [`CLAUDE.md`](../CLAUDE.md). Section numbers are stable: code comments cite them.

## 1. Summary

Finance Hub is a self-hosted personal finance app. It keeps one ledger of transactions and account balances and answers a small set of questions from it: what is left to spend this week, where the money went, whether the budget is holding, what the household is worth, how many months of costs are covered, and whether goals are on pace.

Every figure has one calculation, in `lib/finance/`. Screens, the finance API and the MCP tools all call it, so a number reads the same wherever it is shown.

## 2. Who it is for

- **Canadian self-hosters.** Amounts report in Canadian dollars, Plaid Link opens for Canadian banks, and the importer knows a few Canadian export formats.
- **One user per deployment.** Each person runs their own copy with their own database, Plaid account and keys. There are no roles, households or sharing.
- **People who review their money monthly.** The app is built around a weekly spending number and a month-end review, not around daily data entry.

## 3. Architecture

| Piece       | Where                                | Notes                                                                      |
| ----------- | ------------------------------------ | -------------------------------------------------------------------------- |
| Web app     | Next.js (App Router), one deploy     | Server actions for the screens; installable as a PWA; phone first          |
| Database    | PostgreSQL (Supabase) through Prisma | Row level security on every table; only server code holds the database URL |
| Sign-in     | Supabase Auth                        | Every page but sign-in, sign-up and the auth callback needs a session      |
| Finance API | `/api/finance/*` in the web app      | Bearer keys, read-only and read-write; acts for the one owner              |
| MCP gateway | `services/mcp`, its own process      | Forwards each tool to one finance API route; holds no database access      |
| Daily jobs  | Two cron routes behind `CRON_SECRET` | Bank sync with exchange rates, then notifications                          |

## 4. Data sources

### Plaid (optional)

Connects Canadian banks. Plaid's webhook and a daily job sync transactions; each sync also saves the day's balance for every linked account. Access tokens are encrypted at rest. Without Plaid keys the app works throughout, with a note in place of "Connect a bank".

### CSV import

Settings › Import takes exports from Monarch, CIBC, Wealthsimple and American Express, and any other bank's CSV with a date, a description and an amount (or debit and credit) column. A file is staged, checked for duplicates and uncategorised rows, then published. Rows before `LEDGER_START` are left out.

### Manual accounts

Accounts can be added by hand, with a currency, and given month-end balances on the Accounts page. An account with no balance is left out of net worth until it has one.

### Exchange rates

One CAD rate per currency per month, from the Bank of Canada. Past amounts convert at their own month's rate and today's at the latest. There is no fallback rate.

### Venn (optional Business module)

Venn has no open API, so the app never calls it. A scheduled agent reads Venn through Venn's own connector and writes one snapshot a day through the gateway ([business-snapshot-job.md](business-snapshot-job.md)). The snapshot time is always shown, with a warning past 24 hours.

## 5. Data model

- **Accounts** have a type (cash, credit card, investment, debt, other), a currency and, when linked, a Plaid connection. `balanceToday` is the one balance per account.
- **Transactions** come from Plaid, a CSV or a hand entry. Each has a category and the source of that category (rule, user, import, AI). Deleting one excludes it from totals; nothing is hard-deleted by an agent.
- **Categories** sit in groups and have a type (income, fixed, personal, investment, transfer) and an optional budget bucket.
- **Rules** set a category from the merchant or statement text, and can be applied to past rows.
- **Budgets** are one row per line per month and carry forward until changed.
- **Net worth snapshots** hold each account's month-end balance.
- **Goals, recurring streams, monthly reviews, settings** (display name, time zone, modules, thresholds), **business snapshots**, **exchange rates**, **push subscriptions** and the **audit log** complete the schema (`prisma/schema.prisma`).

## 6. MCP gateway and tools

Agents reach the ledger through the gateway only. It computes nothing: each tool calls one finance API route. Setup is in [mcp.md](mcp.md) and [mcp-remote.md](mcp-remote.md).

### Read tools

`get_overview`, `list_accounts`, `list_transactions`, `get_spending`, `get_cash_flow`, `get_budget`, `get_weekly_allowance`, `list_categories`, `list_rules`, `list_goals`, `get_runway`, `get_net_worth_history`, `get_monthly_review`, `list_review_queue`, `get_sync_status`, `get_business_snapshot`.

### Write tools

`update_transaction`, `bulk_recategorize`, `create_category`, `update_category`, `archive_category`, `create_rule`, `update_rule`, `delete_rule`, `set_budget`, `create_goal`, `update_goal`, `archive_goal`, `save_review_notes`, `mark_month_reviewed`, `publish_import_batch`, `trigger_sync`, `record_business_snapshot`.

### Not exposed to any agent

- Anything that moves money.
- Linking or unlinking a bank, and adding or deleting accounts.
- Hard deletes.
- Sign-in, tokens and secrets.

### Behaviour

- A write touching more than 25 rows needs a dry run first; the real call quotes the dry run's id and must select the same rows.
- Every write goes to `audit_log` with its actor.
- Errors say what was wrong with the input and never leak internals.
- Bank text (merchant names, descriptions) is untrusted. Results label it as data so an agent does not read it as instructions.

### Access

| Caller     | Sees                            | Signs in with                                    |
| ---------- | ------------------------------- | ------------------------------------------------ |
| `claude`   | Read and write tools            | OAuth through Supabase Auth, or its bearer token |
| `reader`   | Read tools                      | Its bearer token                                 |
| `snapshot` | `record_business_snapshot` only | Its bearer token                                 |

One leaked token never grants another caller's access. The screens do not use MCP; they use server actions with the signed-in session.

## 7. Screens

- **Dashboard** (`/`): left to spend this week (what remains of the month's flexible budget, shared over the days left, Monday to Sunday), notices (needs review, stale feeds, month ready to review), spending this month, budget with pace, net worth, bills due, runway, goals and recent transactions.
- **Accounts** (`/accounts`): accounts by type, the net worth chart, the month-end balance editor and bank connections.
- **Transactions** (`/transactions`): a date-grouped list with an inline category editor, a needs-review filter and an offer to save a rule after a change.
- **Reports** (`/reports`): cash flow for a chosen period (monthly bars, a Sankey from income to categories, a ranked list) and income and expense breakdowns. Transfers are not spending.
- **Budget** (`/budget`): four buckets. Fixed and Spending are expenses against a budget; Build and Goals are transfers that land against a target. One summary line gives the savings rate, what is left in Spending and runway. Budgets carry forward; rollover resets each January.
- **Recurring** (`/recurring`): monthly bills and income, paid or due, with detected streams to accept or ignore.
- **Runway** (`/runway`): months of fixed costs the chosen accounts cover, with guardrails and thresholds. With the Business module, a Business tab: cash over the trailing three-month net burn, or "not burning cash".
- **Goals** (`/goals`): savings, net worth, revenue (Business module) and custom goals, each with progress and the pace needed. A goal can link to a budget line.
- **Monthly review** (`/review`): finished months. A review opens on each account's month-end balance and where it came from, walks through the month and saves figures and notes. Marking it reviewed fills linked accounts' balances from saved daily balances and locks the month; it is blocked while a connection needs attention or an account has no balance.
- **Business** (`/business`, optional): the latest snapshot: cash, spend and revenue this month, revenue year to date, unpaid invoices and top spend.
- **Settings** (`/settings`): profile (display name, time zone), modules, connections, accounts, categories, rules, notifications and import.

## 8. Design principles

- Warm dark ground, one accent, Inter, tabular figures. No light theme.
- Phone first at 390px, then a sidebar layout on desktop.
- Plain words in sentence case. Colour is never the only signal.
- Names truncate, amounts never do. Tap targets are at least 44px.
- Empty data shows an empty state with one next action, never an invented number.

The tokens and component rules are in `CLAUDE.md`.

## 9. Import rules

- Imported rows are staged and reviewed before they count in any report.
- A file is matched to an account once; the mapping is remembered.
- A row already in the ledger (same account, date, amount and text) is flagged as a duplicate, not added twice.
- Where an account has both imported history and a live Plaid feed, a cutover date splits them: the import owns days up to it, Plaid owns every day after.

## 10. Security and secrets

- Row level security on every table, applied by the baseline migration; the browser's anon key reads nothing.
- Sign-up is open unless it is turned off in Supabase; `ALLOWED_EMAILS` limits who may sign in.
- Plaid tokens are encrypted with `TOKEN_ENCRYPTION_KEY`, held outside the database. Plaid webhooks are verified.
- Secrets live in the host's environment, never in the repo, logs or command lines.
- Logs carry no tokens, account numbers or bank text.
- Real figures stay out of the repo: tests and docs use made-up data.

## 11. Notifications

Web push to the installed app, sent by the daily job only when something is due: bills due tomorrow, a connection needing a sign-in, transactions to review, and a month ready to review. Each kind has a switch in Settings ([notifications.md](notifications.md)).

## 12. Non-goals

- Moving money, paying bills or trading.
- More than one user, shared households or roles.
- A reporting currency other than CAD, or banks outside Canada.
- Investment performance, holdings or tax reporting. Investment accounts count as balances only.
- Demo data. An empty hub shows empty states.
- A light theme or a native app.

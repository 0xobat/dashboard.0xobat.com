# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A splash page at `/welcome` for a signed-out first visit to `/`: a poster saying this copy is private, with the owner's links, a link to the code, and a Sign in link. Set your own links and repository in `lib/splash.ts`, or empty the links to go straight to sign-in.

## [2.0.0] - 2026-12-27

The first release meant to be run by people other than its author.

### Added

- Hide balances: an eye button by the net worth figure (Accounts and the dashboard) masks net worth, account balances, runway cash, business cash and goal progress on this device.
- Self-hosting guide, MIT licence, security policy and contributing guide.
- One database setup: a single baseline migration and one category seed.
- Settings › Profile: display name and time zone.
- Settings › Modules: the Business module can be switched on or off.
- Import accepts a CSV from any bank and asks which account an unknown file belongs to.
- Budget page with four buckets (Fixed, Build, Goals, Spending); goals can link to a budget line.
- Monthly exchange rates from the Bank of Canada; past amounts convert at their own month's rate.
- A CI workflow that runs lint, types, unit specs and the MCP gateway's checks on every pull request.
- `bun run db:setup`: tables, row-level security and starting categories in one command.
- Budget says how many transactions are uncategorised and what they total, with a link to them.
- The hub works without Plaid: accounts added by hand and CSV imports, with a note in place of Connect a bank.
- `ALLOWED_EMAILS`: an optional list of the emails allowed to sign in.
- Settings › Categories sets a category's budget bucket.
- Accounts added by hand or by import can be given a currency.
- A product spec of what the app does and leaves out (`docs/spec.md`).

### Changed

- Deleting an account closes it and keeps its history; deleting a transaction excludes it from totals.
- Deleting a category asks where its transactions should move.
- The MCP gateway's read-only caller is now `reader` (`MCP_TOKEN_READER`).
- The gateway's deploy workflow takes its app name and URLs from repository variables.
- The app is named Finance Hub in tab titles, the installed app, the sign-in and consent pages and notifications.
- Starting categories, examples, test data and docs use invented names and figures, not the author's.
- American Express imports create an account named American Express, whatever the card.
- "Today" and "this month" follow each user's time zone, no longer Toronto for everyone.
- Monthly review lists months from the first one with data.
- Import stages a file as soon as its account is chosen, without asking for the file again.
- New accounts take any bank name, and account kinds read in plain words (Chequing, TFSA).
- Starting categories add Mortgage, Home Improvement, Auto Payment, Auto Maintenance, Pets, Children and Student Loans.
- The finance API finds its user by accounts when no bank is connected.

### Removed

- `/api/finance/targets` and `/api/finance/spending-by-category`.
- One-off launch scripts and the ledger rebuild script (`bun run import`). Settings › Import is the way in.
- The old migration history: one baseline replaces it (see "Coming from version 1" in the README).

### Fixed

- The monthly review list failed to load for a user with saved month-end balances.

### Security

- The baseline migration locks every table: no access for Supabase's `anon` and `authenticated` roles and row-level security on, so `prisma migrate deploy` alone leaves nothing open.
- `ALLOWED_EMAILS` refuses any other address at sign-up and sign-in.
- A content security policy that allows only the app, Supabase and Plaid.

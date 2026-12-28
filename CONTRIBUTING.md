# Contributing

Thanks for wanting to help. This is a small project with one maintainer, so a short issue before a large change saves everyone time.

## Before you start

- **Bugs:** open an issue with the steps, what you expected and what happened.
- **Features:** open an issue first. The product spec (`docs/spec.md`) says what the app does and what is out of scope; changes to those need agreement before code.
- **Security problems:** do not open an issue. See [SECURITY.md](SECURITY.md).

Never paste real transactions, balances, account numbers, tokens or keys into an issue, a pull request, a test or a screenshot. Use made-up data.

## Setup

Follow the [README](README.md) to get a local copy running. You need Bun 1.3, Node 22, Docker and the Supabase CLI: sign-in uses Supabase Auth, so a plain Postgres database is not enough.

## Making a change

1. Branch from `main`.
2. Keep the change to one thing. Unrelated clean-ups go in their own pull request.
3. Add or update unit specs in `tests/unit` for any change in behaviour.
4. Run `bun run verify`. It runs lint, the type check, the unit specs, the MCP gateway's checks and the build, and it must pass.
5. Open a pull request using the template.

## Conventions

- **Code:** TypeScript, formatted by Prettier (a commit hook runs it). ESLint must report no warnings.
- **Money and dates:** every figure has one calculation, in `lib/finance/`. Screens and API routes call it; they do not redo the maths.
- **Database:** schema changes come with a Prisma migration. Every table has row-level security; add the policy to `prisma/rls-policies.sql`.
- **Interface:** follow the design rules in `CLAUDE.md` (tokens, sentence case, 44px tap targets, no emoji, an empty state instead of a blank card).
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(import): refuse amounts with a comma decimal`.
- **Docs:** if behaviour, setup or an environment variable changes, update the README, `.env.example` and the matching file in `docs/`.

## Licence

By contributing you agree that your work is released under the [MIT licence](LICENSE).

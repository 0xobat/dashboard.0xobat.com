# Security policy

This app stores bank access tokens and personal financial data. Please report security problems privately.

## Reporting a vulnerability

Email **hi@0xobat.com** with:

- what you found and where (file, route or screen)
- the steps to reproduce it
- what an attacker could read or change

Do not open a public issue for a vulnerability, and do not include real financial data, access tokens or keys in any report.

You should get a reply within 7 days. Once a fix is released, the report is credited in the changelog unless you ask otherwise.

## Supported versions

Only the latest release gets security fixes.

## In scope

- Reading or changing another user's data
- Getting past sign-in, the `/api/finance/*` keys, the cron secret or the MCP gateway's tokens
- Leaking Plaid access tokens, the token encryption key or any other secret
- Injection through bank text, CSV uploads or MCP tool input

## Out of scope

- Problems that need access to the host's own Vercel, Supabase, Fly or Plaid account
- Missing rate limits on a deployment whose sign-ups are closed (see below)
- A stranger registering on a deployment that left both sign-up controls below off
- Findings from automated scanners with no working example

## If you host your own copy

The sign-up page ships with the app, so a new deployment is open to anyone who finds it until you close it. There are two controls, and you should use both:

1. **Supabase's switch, first.** Once your own account exists, turn off "Allow new users to sign up" (Authentication › Sign In / Providers). No new account can then be created at all.
2. **`ALLOWED_EMAILS`, second.** A comma-separated list of the addresses allowed on this server. Anyone else is refused at sign-up, signed out by the app if they do get a session, and refused by every server action and Plaid route. Unset or empty, it allows everyone Supabase lets in.

The list only covers the app. It does not stop an account being created in Supabase when the switch is on, which is why the switch comes first; the tables themselves are closed to Supabase's Data API by the first migration.

You are responsible for your deployment's secrets. If one leaks, rotate it at its source (Supabase, Plaid, your host) and redeploy. Changing `TOKEN_ENCRYPTION_KEY` makes stored Plaid tokens unreadable, so every bank has to be reconnected afterwards.

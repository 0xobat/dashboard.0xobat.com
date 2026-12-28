# Notifications

Web push to the installed app. A daily job at 14:00 UTC (an hour after the 13:00 Plaid sync) sends only what is due:

| Kind                        | When                                                               | Opens                              |
| --------------------------- | ------------------------------------------------------------------ | ---------------------------------- |
| Bills due tomorrow          | One note listing up to 3 names and the total                       | `/recurring`                       |
| Connections needing a login | Each Plaid item in `REAUTH_REQUIRED`, at most every 3 days         | `/settings#connections`            |
| Transactions to review      | One or more uncategorised, at most once a day                      | `/transactions?uncategorized=true` |
| Month ready to review       | 1st to 7th of the month until last month is reviewed, every 2 days | `/review/YYYY-MM`                  |

Each kind has an on/off toggle in Settings › Notifications (columns `notify_*` on `settings`). Sent keys go to `notification_logs`, which is how the job dedupes.

## Pieces

- `public/sw.js`: service worker for `push` and `notificationclick` only. No caching, no offline. Registered from Settings › Notifications.
- `lib/notifications/digest.ts`: pure decision logic (`tests/unit/notification-digest.spec.ts`).
- `lib/notifications/run.ts`: loads the inputs per user, claims each key, sends.
- `lib/notifications/endpoint.ts`: only browser push-service hosts (FCM, Mozilla, Apple, Windows) are saved or sent to, since the server fetches the endpoint. An endpoint saved for one user is never moved to another.
- `lib/notifications/send.ts`: sends to every device of a user; deletes a subscription on 404/410, counts other failures.
- `app/api/cron/notify/route.ts`: `CRON_SECRET` bearer, same guard as `/api/cron/sync`. In `vercel.json` at `0 14 * * *`.
- Tables `push_subscriptions` and `notification_logs` (row level security in `prisma/rls-policies.sql`).

## Keys

Generate a VAPID pair once:

```bash
bunx web-push generate-vapid-keys
```

Set four variables. The public key goes in twice because the browser needs it at build time:

```
VAPID_PUBLIC_KEY=<public key>
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<same public key>
VAPID_PRIVATE_KEY=<private key>
VAPID_SUBJECT=mailto:you@example.com
```

Locally they go in `.env.local` (git-ignored). On Vercel, add them under Project › Settings › Environment Variables for Production (and Preview if you test there), then redeploy: `NEXT_PUBLIC_*` values are baked in at build time. `CRON_SECRET` must already be set for the sync cron; the notify cron uses the same one.

Changing the key pair invalidates every existing subscription. After a rotation, turn notifications on again on each device.

## Turn it on on the iPhone (iOS 16.4 or later)

1. Open https://your-domain.com in Safari and sign in.
2. Tap Share, then Add to Home Screen, then Add.
3. Open Finance Hub from the Home Screen icon (not Safari) and sign in again if asked.
4. Go to Settings › Notifications and tap Turn on notifications, then Allow.
5. Tap Send a test notification. It should arrive within a few seconds; tapping it opens the app.

If the prompt never appears or was declined, allow it in iOS Settings › Notifications › Finance Hub, then come back to the page. Removing the Home Screen app drops the subscription; the next send gets 410 and the device disappears from the list.

## Run the job by hand

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://your-domain.com/api/cron/notify
```

A second run on the same day sends nothing new: the log already holds that day's keys.

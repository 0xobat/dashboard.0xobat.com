/**
 * Saving the cursor a transactions sync ends on, only when the Item is as the
 * sync read it. Two things can change it meanwhile:
 *
 * - another sync of the same bank (the webhook, the cron and Sync can overlap)
 *   that saved newer changes. Saving older ones after it could bring back a
 *   transaction Plaid has already removed, behind the saved cursor for good;
 * - a cursor reset (an account role change, or an account linked later), which
 *   the next sync must see.
 *
 * The guard is the Item's `updatedAt`, which every write to the row bumps
 * (the reset included, even when the cursor was already null). When it does
 * not match, the sync saves nothing and starts again from the Item as it is
 * now. Called first in the save's transaction, the update also locks the row:
 * a second sync waits for the first to commit, then sees the change. No Prisma
 * import, pinned by tests/unit/plaid-sync-cursor.spec.ts.
 */

interface CursorWriter {
  plaidItem: {
    updateMany(args: {
      where: { id: string; updatedAt: Date }
      data: { syncCursor: string; lastSyncedAt: Date }
    }): PromiseLike<{ count: number }>
  }
}

/** Returns whether the cursor was saved. */
export async function saveSyncCursor(
  db: CursorWriter,
  item: { id: string; updatedAt: Date },
  cursor: string,
  now = new Date()
): Promise<boolean> {
  const saved = await db.plaidItem.updateMany({
    where: { id: item.id, updatedAt: item.updatedAt },
    data: { syncCursor: cursor, lastSyncedAt: now },
  })
  return saved.count > 0
}

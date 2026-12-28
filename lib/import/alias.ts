import { ImportSource } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { recordAudit, type FinanceActor } from '@/lib/finance/audit'

/**
 * Maps one source key of an import (a Monarch account name, a statement's
 * account number, a generic CSV's file name) to one of the user's accounts,
 * by creating or moving its `account_aliases` row. Session-free: takes the
 * user and records an audit row in the same transaction.
 */

const AliasInput = z.strictObject({
  source: z.nativeEnum(ImportSource),
  // The key is matched exactly as the parser wrote it, so it is not trimmed.
  key: z.string().min(1).max(255),
  accountId: z.string().min(1).max(64),
})
export type AccountAliasInput = z.input<typeof AliasInput>

export type AccountAliasResult =
  | {
      ok: true
      alias: { source: ImportSource; key: string; accountId: string; accountName: string }
      auditId: string
    }
  | { ok: false; code: 'INVALID' | 'NOT_FOUND'; error: string }

/** The validated input, or null: what the client sends is not trusted. */
export function parseAccountAliasInput(input: unknown): z.output<typeof AliasInput> | null {
  const parsed = AliasInput.safeParse(input)
  return parsed.success ? parsed.data : null
}

export async function setAccountAlias(
  userId: string,
  input: unknown,
  actor: FinanceActor
): Promise<AccountAliasResult> {
  const data = parseAccountAliasInput(input)
  if (!data) return { ok: false, code: 'INVALID', error: 'Choose an account to map this file to' }

  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findFirst({
      where: { id: data.accountId, userId },
      select: { id: true, name: true },
    })
    if (!account)
      return { ok: false as const, code: 'NOT_FOUND' as const, error: 'Account not found' }

    const where = { userId_source_key: { userId, source: data.source, key: data.key } }
    const before = await tx.accountAlias.findUnique({ where, select: { accountId: true } })
    await tx.accountAlias.upsert({
      where,
      create: { userId, source: data.source, key: data.key, accountId: account.id },
      update: { accountId: account.id },
    })
    const auditId = await recordAudit(tx, {
      userId,
      actor,
      tool: 'map_import_account',
      entityType: 'account_alias',
      entityId: account.id,
      before: before ? { source: data.source, key: data.key, accountId: before.accountId } : null,
      after: { source: data.source, key: data.key, accountId: account.id },
    })
    return {
      ok: true as const,
      alias: {
        source: data.source,
        key: data.key,
        accountId: account.id,
        accountName: account.name,
      },
      auditId,
    }
  })
}

/**
 * Read-only export of net worth history to a CSV for confirmation.
 *
 * Wide layout: one row per account, one column per month (YYYY-MM, oldest
 * first). A cell is that account's month-end balance; blank means no snapshot.
 * Every active account is listed, even with no snapshots, so missing months are
 * easy to see. The last column is the account id, which matches a row back to
 * its account.
 *
 * The output must live outside the repository (real balances never enter git).
 *
 * Usage:
 *   bun run export:net-worth ~/finance-exports/net-worth-history.csv
 */

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { resolveOutputPath } from './output-path'

const repoRoot = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))

function resolveOutput(arg: string): string {
  try {
    return resolveOutputPath(arg, repoRoot)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    console.error('Write the export outside the repo, e.g. ~/finance-exports/')
    process.exit(1)
  }
}

function csvCell(value: string | null | undefined): string {
  const s = value ?? ''
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const TYPE_ORDER = ['CASH', 'INVESTMENT', 'CREDIT_CARD', 'DEBT', 'OTHER']

async function main() {
  const arg = process.argv[2]
  if (!arg) {
    console.error('Usage: bun run export:net-worth <output-path>')
    process.exit(1)
  }
  const output = resolveOutput(arg)

  const prisma = new PrismaClient()
  try {
    const accounts = await prisma.account.findMany({
      where: { OR: [{ isActive: true }, { snapshots: { some: {} } }] },
      select: {
        id: true,
        name: true,
        type: true,
        institution: true,
        currency: true,
        isActive: true,
        snapshots: { select: { month: true, balance: true } },
      },
    })

    const months = [...new Set(accounts.flatMap((a) => a.snapshots.map((s) => s.month)))].sort()

    accounts.sort(
      (a, b) =>
        TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
        (a.institution ?? '').localeCompare(b.institution ?? '') ||
        a.name.localeCompare(b.name)
    )

    const header = ['Account', 'Account type', 'Institution', 'Currency', ...months, 'Account id']
    const lines = [header.map(csvCell).join(',')]
    for (const a of accounts) {
      const byMonth = new Map(a.snapshots.map((s) => [s.month, s.balance.toFixed(2)]))
      lines.push(
        [
          a.isActive ? a.name : `${a.name} (inactive)`,
          a.type,
          a.institution,
          a.currency,
          ...months.map((m) => byMonth.get(m) ?? ''), // exact decimal string, never through Number
          a.id,
        ]
          .map(csvCell)
          .join(',')
      )
    }

    mkdirSync(path.dirname(output), { recursive: true })
    writeFileSync(output, lines.join('\n') + '\n')

    const range = months.length ? `${months[0]} to ${months[months.length - 1]}` : 'none'
    console.log(
      `Wrote ${accounts.length} accounts x ${months.length} months (${range}) to ${output}`
    )
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

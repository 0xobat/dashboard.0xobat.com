import { z } from 'zod'

import { ToolError } from '../errors'
import { apiPath } from '../finance-client'
import { type AnyTool, dayArg, defineTool, idArg, moneyArg, monthArg } from './kit'
import { transactionFilterShape } from './read'

/** Matches the finance API's DRY_RUN_THRESHOLD; the API enforces it, this only explains it. */
export const DRY_RUN_THRESHOLD = 25

const DRY_RUN_HINT = `A change touching more than ${DRY_RUN_THRESHOLD} rows needs a dry run first: call with dryRun true (answers { ok, dryRun: true, count, sample, dryRunId } and changes nothing), check the count and sample, then call again with the same arguments and the returned dryRunId (valid 15 minutes). Sample rows carry bank text, labelled.`

const WRITE_ANSWER = 'Answers { ok: true, result, auditId }.'

/** Sync can run for a while on a slow bank; the client default would give up first. */
export const SYNC_TIMEOUT_MS = 120_000

const dryRunShape = {
  dryRun: z.boolean().optional().describe('Count and sample the rows without changing anything'),
  dryRunId: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe('The id a dry run returned; needed above the row threshold'),
}

/** A non-negative CAD amount up to `max`. */
const amount = (max: number) => z.number().finite().min(0).max(max)

const categoryType = z.enum(['INCOME', 'FIXED', 'INVESTMENT', 'PERSONAL', 'TRANSFER'])
const variability = z.enum(['FIXED', 'FLEXIBLE', 'NON_MONTHLY'])
const bucket = z
  .enum(['FIXED', 'BUILD', 'GOALS', 'SPENDING'])
  .nullable()
  .optional()
  .describe('Budget screen bucket. null falls back to type and variability')
const goalCategory = idArg
  .nullable()
  .optional()
  .describe('Budget category that feeds the goal, such as Runway; null for none')
const goalKind = z.enum(['SAVINGS', 'NET_WORTH', 'REVENUE', 'CUSTOM'])
const patternType = z.enum(['keyword', 'regex'])
/** What counts as business revenue (docs/business-snapshot-job.md). */
const CUSTOMER_MONEY =
  'Inbound Transfer rows only, less owner deposits (shareholder loans) and own-account moves; rewards are not revenue'

const revenuePeriod = z
  .enum(['year', 'month'])
  .describe('REVENUE only: target is revenue for the year to date (default) or for each month')

/** Conditions a rule can carry beyond its pattern (the API's rule fields). */
const ruleConditionShape = {
  field: z
    .enum(['MERCHANT', 'STATEMENT'])
    .optional()
    .describe('Match the merchant name (default) or the statement line'),
  matchType: z.enum(['CONTAINS', 'EXACT']).optional().describe('Default CONTAINS'),
  patternType: patternType.optional().describe('Default keyword'),
  amountOp: z.enum(['EQ', 'GT', 'LT']).nullable().optional(),
  amountValue: moneyArg
    .nullable()
    .optional()
    .describe('Signed amount for amountOp; money out negative'),
  accountId: idArg.nullable().optional().describe('Only this account’s rows'),
}

/** Drops undefined keys and refuses an update that would change nothing. */
function changes<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const out = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
  if (Object.keys(out).length === 0) throw new ToolError('Pass at least one field to change.')
  return out as Partial<T>
}

function refuseBothDryRunFlags(args: { dryRun?: boolean; dryRunId?: string }) {
  if (args.dryRun && args.dryRunId) {
    throw new ToolError('Pass dryRun to preview, or dryRunId to apply a preview, not both.')
  }
}

export const WRITE_TOOLS: AnyTool[] = [
  defineTool({
    name: 'update_transaction',
    access: 'write',
    title: 'Update transaction',
    description: `Change one transaction: category, merchant name, notes or the excluded flag. A category set here is marked as chosen by hand, so rules leave it alone. ${WRITE_ANSWER}`,
    bankText: {},
    inputSchema: {
      id: idArg,
      categoryId: idArg.nullable().optional().describe('null clears the category'),
      merchantName: z.string().min(1).max(255).optional(),
      notes: z.string().max(2000).nullable().optional().describe('null clears the notes'),
      excluded: z.boolean().optional().describe('Leave the row out of totals'),
    },
    handler: ({ id, ...fields }, { client }) =>
      client.write('PATCH', apiPath('transactions', id), changes(fields)),
  }),
  defineTool({
    name: 'bulk_recategorize',
    access: 'write',
    title: 'Recategorise transactions',
    description: `Set the category on many transactions, chosen by an id list or by a filter (one of the two; the filter takes list_transactions' names). Rows already in the category are not counted. ${WRITE_ANSWER} ${DRY_RUN_HINT}`,
    bankText: {},
    inputSchema: {
      categoryId: idArg,
      ids: z.array(idArg).min(1).max(500).optional(),
      filter: z.object(transactionFilterShape).strict().optional(),
      ...dryRunShape,
    },
    handler: (args, { client }) => {
      if ((args.ids === undefined) === (args.filter === undefined)) {
        throw new ToolError('Pass either ids or filter, exactly one of them.')
      }
      if (args.filter && Object.keys(args.filter).length === 0) {
        throw new ToolError('filter needs at least one condition.')
      }
      refuseBothDryRunFlags(args)
      return client.write('POST', apiPath('transactions', 'bulk-category'), args)
    },
  }),
  defineTool({
    name: 'create_category',
    access: 'write',
    title: 'Create category',
    description: `Add a category, optionally inside a group. ${WRITE_ANSWER}`,
    inputSchema: {
      name: z.string().min(1).max(100),
      type: categoryType,
      groupId: idArg.nullable().optional(),
      variability: variability.optional(),
      bucket,
      rollover: z.boolean().optional(),
      excludeFromBudget: z.boolean().optional(),
    },
    handler: (args, { client }) => client.write('POST', apiPath('categories'), args),
  }),
  defineTool({
    name: 'update_category',
    access: 'write',
    title: 'Update category',
    description: `Rename a category or change its group or settings. Its type cannot change. ${WRITE_ANSWER}`,
    inputSchema: {
      id: idArg,
      name: z.string().min(1).max(100).optional(),
      groupId: idArg.nullable().optional().describe('null takes it out of its group'),
      variability: variability.nullable().optional(),
      bucket,
      rollover: z.boolean().optional(),
      excludeFromBudget: z.boolean().optional(),
      sortOrder: z.number().int().min(0).max(100_000).optional(),
    },
    handler: ({ id, ...fields }, { client }) =>
      client.write('PATCH', apiPath('categories', id), changes(fields)),
  }),
  defineTool({
    name: 'archive_category',
    access: 'write',
    title: 'Archive category',
    description: `Hide a category from pickers and budgets. Never deletes it; its transactions keep it. ${WRITE_ANSWER}`,
    inputSchema: { id: idArg },
    handler: ({ id }, { client }) => client.write('POST', apiPath('categories', id, 'archive')),
  }),
  defineTool({
    name: 'create_rule',
    access: 'write',
    title: 'Create rule',
    description: `Add a categorisation rule for future transactions. applyToPast also recategorises matching past rows (never hand-set ones, nor rows another rule goes first on). Answers { ok: true, result: { rule, applied }, auditId }; applied is null without applyToPast. The same pattern is allowed with different conditions; an exact copy is refused with the existing rule's id. ${DRY_RUN_HINT}`,
    bankText: { extraFields: ['pattern'] },
    inputSchema: {
      pattern: z.string().min(1).max(255),
      categoryId: idArg,
      ...ruleConditionShape,
      priority: z
        .number()
        .int()
        .min(-1000)
        .max(1000)
        .optional()
        .describe(
          'Higher is checked first; default is above every other rule. A narrower rule on the same pattern always goes first'
        ),
      applyToPast: z.boolean().optional(),
      ...dryRunShape,
    },
    handler: (args, { client }) => {
      refuseBothDryRunFlags(args)
      return client.write('POST', apiPath('rules'), args)
    },
  }),
  defineTool({
    name: 'update_rule',
    access: 'write',
    title: 'Update rule',
    description: `Change a rule's pattern, conditions, category, priority or active flag. applyToPast also recategorises matching past rows with the updated rule; it is refused for a rule that is or is being switched off. Answers { ok: true, result: { rule, applied }, auditId }. ${DRY_RUN_HINT}`,
    bankText: { extraFields: ['pattern'] },
    inputSchema: {
      id: idArg,
      pattern: z.string().min(1).max(255).optional(),
      categoryId: idArg.optional(),
      ...ruleConditionShape,
      priority: z.number().int().min(-1000).max(1000).optional(),
      isActive: z.boolean().optional(),
      applyToPast: z.boolean().optional(),
      ...dryRunShape,
    },
    handler: ({ id, ...fields }, { client }) => {
      refuseBothDryRunFlags(fields)
      if (fields.applyToPast && fields.isActive === false) {
        throw new ToolError(
          'A rule being switched off is not applied to past transactions; drop applyToPast or isActive.'
        )
      }
      return client.write('PATCH', apiPath('rules', id), changes(fields))
    },
  }),
  defineTool({
    name: 'delete_rule',
    access: 'write',
    title: 'Delete rule',
    description: `Remove a categorisation rule. Transactions it already categorised keep their category. ${WRITE_ANSWER}`,
    inputSchema: { id: idArg },
    destructive: true,
    handler: ({ id }, { client }) => client.write('DELETE', apiPath('rules', id)),
  }),
  defineTool({
    name: 'set_budget',
    access: 'write',
    title: 'Set budget',
    description: `Set the budget for one category or one group in a month. It applies to that month and every later month until another month is set. Amount in CAD; 0 stores a zero budget, null removes this month's line so it inherits the earlier one. ${WRITE_ANSWER}`,
    inputSchema: {
      month: monthArg,
      categoryId: idArg.optional(),
      groupId: idArg.optional(),
      amount: moneyArg.min(0).nullable(),
    },
    handler: (args, { client }) => {
      if ((args.categoryId === undefined) === (args.groupId === undefined)) {
        throw new ToolError('Pass either categoryId or groupId, exactly one of them.')
      }
      return client.write('PUT', apiPath('budget'), args)
    },
  }),
  defineTool({
    name: 'create_goal',
    access: 'write',
    title: 'Create goal',
    description: `Add a savings, net worth, revenue or custom goal. A savings goal with accountIds tracks those accounts' balances; a revenue goal tracks the latest business snapshot, per year (default) or per month. ${WRITE_ANSWER}`,
    inputSchema: {
      title: z.string().min(1).max(255),
      kind: goalKind,
      targetValue: moneyArg.positive().nullable().optional().describe('CAD'),
      targetDate: dayArg.nullable().optional(),
      accountIds: z.array(idArg).max(50).optional().describe('SAVINGS only'),
      revenuePeriod: revenuePeriod.optional(),
      categoryId: goalCategory,
    },
    handler: (args, { client }) => client.write('POST', apiPath('goals'), args),
  }),
  defineTool({
    name: 'update_goal',
    access: 'write',
    title: 'Update goal',
    description: `Change a goal’s title, kind, target, date, linked accounts or budget category. ${WRITE_ANSWER}`,
    inputSchema: {
      id: idArg,
      title: z.string().min(1).max(255).optional(),
      kind: goalKind.optional(),
      targetValue: moneyArg.positive().nullable().optional(),
      targetDate: dayArg.nullable().optional(),
      accountIds: z.array(idArg).max(50).optional(),
      revenuePeriod: revenuePeriod.optional(),
      categoryId: goalCategory,
    },
    handler: ({ id, ...fields }, { client }) =>
      client.write('PATCH', apiPath('goals', id), changes(fields)),
  }),
  defineTool({
    name: 'archive_goal',
    access: 'write',
    title: 'Archive goal',
    description: `Archive a goal. Never deletes it or its progress. ${WRITE_ANSWER}`,
    inputSchema: { id: idArg },
    handler: ({ id }, { client }) => client.write('POST', apiPath('goals', id, 'archive')),
  }),
  defineTool({
    name: 'save_review_notes',
    access: 'write',
    title: 'Save review notes',
    description: `Save the notes for a finished month’s review. Replaces the notes already saved. ${WRITE_ANSWER}`,
    inputSchema: { month: monthArg, notes: z.string().max(10_000) },
    handler: ({ month, notes }, { client }) =>
      client.write('PUT', apiPath('reviews', month, 'notes'), { notes }),
  }),
  defineTool({
    name: 'mark_month_reviewed',
    access: 'write',
    title: 'Mark month reviewed',
    description: `Mark a finished month reviewed: fills its month-end balances from Plaid, saves its figures and locks its balances. Only for a month that has ended. Refuses, naming what blocks it, while a connection needs reconnecting or has not synced since the month ended, or an account has no balance for the month. Figures saved by an earlier review are kept unless recalculate. ${WRITE_ANSWER}`,
    inputSchema: {
      month: monthArg,
      notes: z.string().max(10_000).optional().describe('Omitted keeps the saved notes'),
      recalculate: z.boolean().optional().describe('Recompute figures already saved'),
    },
    handler: ({ month, ...body }, { client }) =>
      client.write('POST', apiPath('reviews', month, 'reviewed'), body),
  }),
  defineTool({
    name: 'publish_import_batch',
    access: 'write',
    title: 'Publish import batch',
    description: `Publish a staged CSV import batch so its rows count in totals. Only a STAGED batch whose checks pass. ${WRITE_ANSWER} ${DRY_RUN_HINT}`,
    bankText: {},
    inputSchema: { id: idArg, ...dryRunShape },
    handler: ({ id, ...body }, { client }) => {
      refuseBothDryRunFlags(body)
      return client.write('POST', apiPath('import-batches', id, 'publish'), body)
    },
  }),
  defineTool({
    name: 'trigger_sync',
    access: 'write',
    title: 'Sync now',
    description: `Run the bank sync now (new transactions and balances together), the same as Sync in the app. Can take up to two minutes. ${WRITE_ANSWER}`,
    inputSchema: {},
    timeoutMs: SYNC_TIMEOUT_MS,
    handler: (_args, { client, timeoutMs }) =>
      client.write('POST', apiPath('sync'), undefined, { timeoutMs }),
  }),
  defineTool({
    name: 'record_business_snapshot',
    access: 'write',
    title: 'Record business snapshot',
    description: `Write one Venn business snapshot (the daily job). All amounts CAD; cash may be negative, every other amount is a positive magnitude. Revenue and each month's moneyIn are customer money only: Inbound Transfer rows, less owner deposits (shareholder loans) and own-account moves from the corporation's other accounts; rewards are never revenue. Put the excluded totals in raw (raw.ownerDeposits, raw.ownAccountMoves) so the figure can be checked. months must include the 3 complete months before takenAt's month (in the user's time zone) so business runway can be computed, and none after it. topSpend labels are Venn counterparty names, stored as data. Sending the same takenAt again changes nothing and answers the stored row with duplicate: true, so a retry is safe. ${WRITE_ANSWER}`,
    inputSchema: {
      takenAt: z
        .string()
        .datetime({ offset: true })
        .optional()
        .describe('When Venn was read, ISO 8601 with offset; default now. At most 31 days ago'),
      cash: moneyArg.describe('Cash across CAD sub-accounts'),
      spendMtd: amount(1e9).describe('Money out this month to date'),
      revenueMtd: amount(1e9).describe(`Customer revenue this month to date: ${CUSTOMER_MONEY}`),
      revenueYtd: amount(1e10).describe(
        `Customer revenue this calendar year to date, at least revenueMtd: ${CUSTOMER_MONEY}`
      ),
      unpaidInvoices: amount(1e9).describe('Total of invoices issued and not yet paid'),
      unpaidInvoiceCount: z.number().int().min(0).max(100_000).optional(),
      topSpend: z
        .array(z.object({ label: z.string().min(1).max(120), amount: amount(1e9) }).strict())
        .max(10)
        .describe('Largest money-out counterparties this month, at most 10, largest first'),
      months: z
        .array(
          z
            .object({
              month: monthArg,
              moneyIn: amount(1e10).describe(`Customer revenue that month: ${CUSTOMER_MONEY}`),
              moneyOut: amount(1e10).describe('Money out that month, internal movements left out'),
            })
            .strict()
        )
        .min(3)
        .max(24)
        .describe('Money in and out per complete month, at least the last 3 complete months'),
      raw: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'What the Venn tools returned, trimmed, with the excluded totals (ownerDeposits, ownAccountMoves) for audit; never read back by the app'
        ),
    },
    handler: (args, { client }) => client.write('POST', apiPath('business-snapshots'), args),
  }),
]

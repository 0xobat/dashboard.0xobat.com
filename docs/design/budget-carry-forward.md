# Budget carry-forward and yearly rollover

## Why

A budget is set once and should hold until it is changed, so the
weekly "left to spend" number is always real without re-entering every month.
Rollover exists to average yearly charges (subscriptions) over twelve months; a
carry that never resets lets one bad month haunt every month after it.

## What changes

1. **Carry forward.** A line's budget for a month is the stored row for that
   month, or else the latest stored row before it. Setting November also
   covers December, January and on until a later row; October is untouched.
2. **Zero is a value.** Setting $0 stores a zero row, which stops the carry
   from that month on. Removing the line (null, or an empty input on screen)
   deletes the row, so the month inherits again.
3. **Rollover per calendar year.** The rollover chain starts at January of the
   month's year (or at the line's first budgeted month, if later) and uses the
   carried budgets. January always starts with no carry.
4. **Copy last month goes.** Carry-forward does its job; remove the button and
   `copyBudgetFromMonth`.

## Approaches

- **Resolve at read time (picked).** `buildBudgetMonth` already receives every
  row up to the month; it resolves "latest row ≤ month" per line. No schema
  change, no data migration, and setting a past month never rewrites others.
- **Write rows forward on save.** Copy each save into later months. Rejected:
  the table fills with copies, and "doesn't change earlier months" becomes
  "overwrites later ones" unless every later row is tracked.
- **Effective-from / effective-to ranges.** A new schema. Rejected: more than
  this needs.

## Touches

- `lib/finance/budget.ts`: `budgetFor` → latest row ≤ month; `carryInto` chain
  starts at max(Jan of year, first budgeted month). Unit specs in
  `tests/unit/budget.spec.ts`.
- `lib/finance/mutations.ts` `setBudgetLine`: 0 stores a zero row; only null
  removes. Update the doc comments in `api-schemas.ts`, `app/api/finance/budget/route.ts`
  and the `set_budget` MCP description.
- Budget screen input: empty clears (null), "0" saves a zero.
- `hasBudgets` in `budget-month.ts`: true when any line resolves for the month,
  not only when the month has its own rows.
- Loaders (`budget-month.ts`, `review.ts`) can limit actuals to Jan of the
  month's year onward, since earlier months no longer affect rollover.
- Remove Copy last month (`components/budget/budget-screen.tsx`,
  `actions/finance/budget.ts`).

## Non-goals

- No schema change or data migration. Existing rows stay as they are.
- No per-category choice of rollover period.

## Example

With budgets set in November, December inherits them for every category that
has one. A line with rollover keeps its carry through December; January starts
clean.

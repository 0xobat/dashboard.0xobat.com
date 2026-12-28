# Budget page in four buckets

## Why

A pay cheque is usually planned as four allocations: fixed costs, building
wealth, goals and day-to-day spending. A budget page that shows only expenses
leaves transfers into savings and investing off entirely.

## What changes

1. The page shows Fixed, Build, Goals and Spending, in that order. Spending
   starts open. Income and transfers stay off it.
2. Build and Goals lines are transfers: a check and the amount once the month's
   target has landed, otherwise what is due. With no target they show what landed.
3. One summary line: Build as a percent of income, what is left in Spending with
   days left, and today’s runway against the user’s runway threshold.

## Approaches

- **Nullable `bucket` on categories (picked).** Null falls back to type and
  variability, so only the categories that differ from
  it need a value.
- **Match category group names.** No schema change, but a rename breaks it.
- **List the categories in code.** Changing the plan would need a deploy.

## Rules

- `bucketOf`: own bucket, else FIXED variability is Fixed, other expenses are
  Spending, and investments with no bucket stay off the page.
- Build and Goals count rows flagged `isTransfer` (Plaid flags many of them) and
  are net of money taken back out.
- Build percent divides by budgeted income until actual pay passes it. A month
  that has not started shows its planned percent.
- Runway is today's figure in every month.
- `sections` in the budget month is unchanged, so the weekly allowance, the
  Dashboard card and the monthly review read what they read before.

## Goals linked to budget lines

- `Goal.categoryId` (nullable, cleared if the category is deleted) names the
  category that feeds a goal. Several goals can share one. Transfers cannot link.
- The goal card reads the line's target and actual from the same budget month the
  Budget page loads, so both show one figure. Progress still comes from the
  goal's own source, such as its linked accounts.
- The budget line shows the goal's progress today, whichever month is open.
- Build and Goals targets are budget rows like any other and carry forward.
  Monthly review leaves these lines out of over and within
  budget: they are money set aside, not spending.

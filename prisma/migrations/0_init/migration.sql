-- Finance Hub: the whole schema in one migration.
--
-- Generated from prisma/schema.prisma, plus the constraints at the end that
-- the Prisma schema cannot express. `bun run db:setup` applies this, then
-- prisma/rls-policies.sql, which turns on row level security for every table.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('CASH', 'CREDIT_CARD', 'INVESTMENT', 'DEBT', 'OTHER');

-- CreateEnum
CREATE TYPE "AccountRole" AS ENUM ('SPENDING', 'SAVINGS', 'INVESTMENT');

-- CreateEnum
CREATE TYPE "CategoryType" AS ENUM ('INCOME', 'FIXED', 'INVESTMENT', 'PERSONAL', 'TRANSFER');

-- CreateEnum
CREATE TYPE "GoalHorizon" AS ENUM ('YEAR', 'QUARTER');

-- CreateEnum
CREATE TYPE "GoalStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "GoalScope" AS ENUM ('ALL_ACCOUNTS', 'LINKED');

-- CreateEnum
CREATE TYPE "GoalKind" AS ENUM ('SAVINGS', 'NET_WORTH', 'REVENUE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "RecurringFrequency" AS ENUM ('WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "RecurringStatus" AS ENUM ('SUGGESTED', 'ACTIVE', 'IGNORED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('OPEN', 'REVIEWED');

-- CreateEnum
CREATE TYPE "SyncRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BudgetLevel" AS ENUM ('CATEGORY', 'GROUP');

-- CreateEnum
CREATE TYPE "CategoryVariability" AS ENUM ('FIXED', 'FLEXIBLE', 'NON_MONTHLY');

-- CreateEnum
CREATE TYPE "BudgetBucket" AS ENUM ('FIXED', 'BUILD', 'GOALS', 'SPENDING');

-- CreateEnum
CREATE TYPE "TransactionSource" AS ENUM ('PLAID', 'CSV', 'MANUAL');

-- CreateEnum
CREATE TYPE "CategorySource" AS ENUM ('RULE', 'USER', 'IMPORT', 'AI');

-- CreateEnum
CREATE TYPE "ImportSource" AS ENUM ('monarch', 'cibc_visa', 'cibc_chequing', 'wealthsimple', 'wealthsimple_card', 'amex', 'generic_csv');

-- CreateEnum
CREATE TYPE "ImportBatchStatus" AS ENUM ('STAGED', 'PUBLISHED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "RuleField" AS ENUM ('MERCHANT', 'STATEMENT');

-- CreateEnum
CREATE TYPE "RuleMatchType" AS ENUM ('CONTAINS', 'EXACT', 'REGEX');

-- CreateEnum
CREATE TYPE "AmountOp" AS ENUM ('EQ', 'GT', 'LT');

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "AccountType" NOT NULL,
    "subtype" VARCHAR(50),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'CAD',
    "institution" VARCHAR(100),
    "tracks_cashflow" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "cutover_date" DATE,
    "counts_as_runway" BOOLEAN NOT NULL DEFAULT false,
    "closed_at" DATE,
    "role" "AccountRole" NOT NULL DEFAULT 'SPENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_aliases" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "source" "ImportSource" NOT NULL,
    "key" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category_groups" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "CategoryType" NOT NULL,
    "budget_level" "BudgetLevel" NOT NULL DEFAULT 'CATEGORY',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "category_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "CategoryType" NOT NULL,
    "parent_id" TEXT,
    "group_id" TEXT,
    "variability" "CategoryVariability",
    "bucket" "BudgetBucket",
    "rollover" BOOLEAN NOT NULL DEFAULT false,
    "exclude_from_budget" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categorization_rules" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "pattern" VARCHAR(255) NOT NULL,
    "field" "RuleField" NOT NULL DEFAULT 'MERCHANT',
    "match_type" "RuleMatchType" NOT NULL DEFAULT 'CONTAINS',
    "amount_op" "AmountOp",
    "amount_value" DECIMAL(12,2),
    "account_id" TEXT,
    "category_id" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categorization_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "original_description" VARCHAR(500),
    "description_edited" BOOLEAN NOT NULL DEFAULT false,
    "amount" DECIMAL(12,2) NOT NULL,
    "category_id" TEXT,
    "is_transfer" BOOLEAN NOT NULL DEFAULT false,
    "is_excluded" BOOLEAN NOT NULL DEFAULT false,
    "is_pending" BOOLEAN NOT NULL DEFAULT false,
    "plaid_transaction_id" TEXT,
    "notes" TEXT,
    "import_batch_id" TEXT,
    "source" "TransactionSource" NOT NULL DEFAULT 'PLAID',
    "fingerprint" VARCHAR(128),
    "external_id" VARCHAR(255),
    "category_source" "CategorySource",
    "review_flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT,
    "source" "ImportSource" NOT NULL,
    "status" "ImportBatchStatus" NOT NULL DEFAULT 'STAGED',
    "filename" VARCHAR(255),
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "stats" JSONB,
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nw_snapshots" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "month" CHAR(7) NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nw_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_balance_days" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_balance_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goals" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "horizon" "GoalHorizon" NOT NULL,
    "target_value" DECIMAL(12,2),
    "target_unit" VARCHAR(50),
    "target_date" DATE,
    "status" "GoalStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "scope" "GoalScope" NOT NULL DEFAULT 'LINKED',
    "kind" "GoalKind" NOT NULL DEFAULT 'SAVINGS',
    "category_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "period_key" VARCHAR(10),

    CONSTRAINT "goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_progress" (
    "id" TEXT NOT NULL,
    "goal_id" TEXT NOT NULL,
    "recorded_at" DATE NOT NULL,
    "value" DECIMAL(12,2),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goal_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_accounts" (
    "goal_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,

    CONSTRAINT "goal_accounts_pkey" PRIMARY KEY ("goal_id","account_id")
);

-- CreateTable
CREATE TABLE "budgets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "category_id" TEXT,
    "group_id" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_streams" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "merchant_key" VARCHAR(255) NOT NULL,
    "account_id" TEXT,
    "category_id" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "frequency" "RecurringFrequency" NOT NULL,
    "day_of_month" INTEGER,
    "last_date" DATE,
    "status" "RecurringStatus" NOT NULL DEFAULT 'SUGGESTED',
    "source" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_streams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_reviews" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "figures" JSONB,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "user_id" TEXT NOT NULL,
    "min_runway_months" DECIMAL(4,1) NOT NULL DEFAULT 6,
    "min_chequing_months" DECIMAL(4,1) NOT NULL DEFAULT 1,
    "require_zero_credit" BOOLEAN NOT NULL DEFAULT true,
    "chequing_account_id" TEXT,
    "stale_days" INTEGER NOT NULL DEFAULT 3,
    "notify_bills" BOOLEAN NOT NULL DEFAULT true,
    "notify_reconnect" BOOLEAN NOT NULL DEFAULT true,
    "notify_review" BOOLEAN NOT NULL DEFAULT true,
    "notify_month_review" BOOLEAN NOT NULL DEFAULT true,
    "business_enabled" BOOLEAN NOT NULL DEFAULT false,
    "display_name" TEXT,
    "time_zone" TEXT NOT NULL DEFAULT 'America/Toronto',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "plaid_items" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "plaid_item_id" TEXT NOT NULL,
    "access_token" TEXT NOT NULL,
    "institution_id" TEXT,
    "institution_name" TEXT,
    "sync_cursor" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plaid_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plaid_accounts" (
    "id" TEXT NOT NULL,
    "plaid_item_id" TEXT NOT NULL,
    "plaid_account_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "official_name" TEXT,
    "type" TEXT NOT NULL,
    "subtype" TEXT,
    "mask" TEXT,
    "iso_currency_code" VARCHAR(3),
    "account_id" TEXT,
    "balance_current" DECIMAL(12,2),
    "balance_available" DECIMAL(12,2),
    "balance_limit" DECIMAL(12,2),
    "balance_last_updated" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plaid_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "status" "SyncRunStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT NOT NULL DEFAULT 'cron',
    "items_synced" INTEGER NOT NULL DEFAULT 0,
    "items_failed" INTEGER NOT NULL DEFAULT 0,
    "txns_added" INTEGER NOT NULL DEFAULT 0,
    "txns_modified" INTEGER NOT NULL DEFAULT 0,
    "txns_removed" INTEGER NOT NULL DEFAULT 0,
    "balances_updated" INTEGER NOT NULL DEFAULT 0,
    "reauth_needed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "institution_logos" (
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "domain" VARCHAR(255) NOT NULL,
    "logo" TEXT NOT NULL,
    "source" VARCHAR(500) NOT NULL,
    "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institution_logos_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "fx_rates" (
    "currency" VARCHAR(3) NOT NULL,
    "month" CHAR(7) NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "rate_date" DATE NOT NULL,
    "fetched_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("currency","month")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "actor" VARCHAR(20) NOT NULL,
    "tool" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" VARCHAR(64),
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_snapshots" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "taken_at" TIMESTAMP(3) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'venn',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'CAD',
    "cash" DECIMAL(14,2) NOT NULL,
    "spend_mtd" DECIMAL(14,2) NOT NULL,
    "revenue_mtd" DECIMAL(14,2) NOT NULL,
    "revenue_ytd" DECIMAL(14,2) NOT NULL,
    "unpaid_invoices" DECIMAL(14,2) NOT NULL,
    "unpaid_invoice_count" INTEGER,
    "top_spend" JSONB NOT NULL,
    "months" JSONB NOT NULL,
    "raw" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "user_agent" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_success_at" TIMESTAMP(3),
    "failure_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accounts_user_id_type_idx" ON "accounts"("user_id", "type");

-- CreateIndex
CREATE INDEX "account_aliases_account_id_idx" ON "account_aliases"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_aliases_user_id_source_key_key" ON "account_aliases"("user_id", "source", "key");

-- CreateIndex
CREATE INDEX "category_groups_user_id_sort_order_idx" ON "category_groups"("user_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "category_groups_user_id_name_key" ON "category_groups"("user_id", "name");

-- CreateIndex
CREATE INDEX "categories_user_id_type_idx" ON "categories"("user_id", "type");

-- CreateIndex
CREATE INDEX "categories_group_id_idx" ON "categories"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_user_id_name_type_key" ON "categories"("user_id", "name", "type");

-- CreateIndex
CREATE INDEX "categorization_rules_user_id_priority_idx" ON "categorization_rules"("user_id", "priority" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "transactions_plaid_transaction_id_key" ON "transactions"("plaid_transaction_id");

-- CreateIndex
CREATE INDEX "transactions_user_id_date_idx" ON "transactions"("user_id", "date" DESC);

-- CreateIndex
CREATE INDEX "transactions_account_id_idx" ON "transactions"("account_id");

-- CreateIndex
CREATE INDEX "transactions_category_id_idx" ON "transactions"("category_id");

-- CreateIndex
CREATE INDEX "transactions_user_id_date_amount_description_idx" ON "transactions"("user_id", "date", "amount", "description");

-- CreateIndex
CREATE INDEX "transactions_account_id_fingerprint_idx" ON "transactions"("account_id", "fingerprint");

-- CreateIndex
CREATE INDEX "transactions_import_batch_id_idx" ON "transactions"("import_batch_id");

-- CreateIndex
CREATE INDEX "import_batches_user_id_status_idx" ON "import_batches"("user_id", "status");

-- CreateIndex
CREATE INDEX "nw_snapshots_user_id_month_idx" ON "nw_snapshots"("user_id", "month" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "nw_snapshots_account_id_month_key" ON "nw_snapshots"("account_id", "month");

-- CreateIndex
CREATE INDEX "account_balance_days_user_id_day_idx" ON "account_balance_days"("user_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "account_balance_days_account_id_day_key" ON "account_balance_days"("account_id", "day");

-- CreateIndex
CREATE INDEX "goals_user_id_horizon_idx" ON "goals"("user_id", "horizon");

-- CreateIndex
CREATE INDEX "goals_user_id_period_key_idx" ON "goals"("user_id", "period_key");

-- CreateIndex
CREATE INDEX "goals_category_id_idx" ON "goals"("category_id");

-- CreateIndex
CREATE INDEX "goal_progress_goal_id_recorded_at_idx" ON "goal_progress"("goal_id", "recorded_at" DESC);

-- CreateIndex
CREATE INDEX "goal_accounts_account_id_idx" ON "goal_accounts"("account_id");

-- CreateIndex
CREATE INDEX "budgets_user_id_month_idx" ON "budgets"("user_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_user_id_month_category_id_group_id_key" ON "budgets"("user_id", "month", "category_id", "group_id");

-- CreateIndex
CREATE INDEX "recurring_streams_user_id_status_idx" ON "recurring_streams"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_streams_user_id_merchant_key_account_id_key" ON "recurring_streams"("user_id", "merchant_key", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_reviews_user_id_month_key" ON "monthly_reviews"("user_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "plaid_items_plaid_item_id_key" ON "plaid_items"("plaid_item_id");

-- CreateIndex
CREATE INDEX "plaid_items_user_id_idx" ON "plaid_items"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "plaid_accounts_plaid_account_id_key" ON "plaid_accounts"("plaid_account_id");

-- CreateIndex
CREATE INDEX "plaid_accounts_plaid_item_id_idx" ON "plaid_accounts"("plaid_item_id");

-- CreateIndex
CREATE INDEX "sync_runs_started_at_idx" ON "sync_runs"("started_at" DESC);

-- CreateIndex
CREATE INDEX "audit_log_user_id_created_at_idx" ON "audit_log"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "business_snapshots_user_id_taken_at_idx" ON "business_snapshots"("user_id", "taken_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "business_snapshots_user_id_taken_at_key" ON "business_snapshots"("user_id", "taken_at");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE INDEX "notification_logs_user_id_kind_sent_at_idx" ON "notification_logs"("user_id", "kind", "sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_logs_user_id_key_key" ON "notification_logs"("user_id", "key");

-- AddForeignKey
ALTER TABLE "account_aliases" ADD CONSTRAINT "account_aliases_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "category_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categorization_rules" ADD CONSTRAINT "categorization_rules_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categorization_rules" ADD CONSTRAINT "categorization_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_fkey" FOREIGN KEY ("import_batch_id") REFERENCES "import_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nw_snapshots" ADD CONSTRAINT "nw_snapshots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_balance_days" ADD CONSTRAINT "account_balance_days_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals" ADD CONSTRAINT "goals_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_progress" ADD CONSTRAINT "goal_progress_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_accounts" ADD CONSTRAINT "goal_accounts_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_accounts" ADD CONSTRAINT "goal_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plaid_accounts" ADD CONSTRAINT "plaid_accounts_plaid_item_id_fkey" FOREIGN KEY ("plaid_item_id") REFERENCES "plaid_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plaid_accounts" ADD CONSTRAINT "plaid_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Not expressible in the Prisma schema
-- ---------------------------------------------------------------------------

-- A budget row is for a category or for a group, never both and never neither.
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_one_target_check"
  CHECK (("category_id" IS NULL) <> ("group_id" IS NULL));

-- One budget per month per category, and one per month per group. Postgres
-- treats NULLs as distinct, so the plain unique index cannot enforce either.
CREATE UNIQUE INDEX "budgets_user_month_category_key"
  ON "budgets" ("user_id", "month", "category_id") WHERE "group_id" IS NULL;
CREATE UNIQUE INDEX "budgets_user_month_group_key"
  ON "budgets" ("user_id", "month", "group_id") WHERE "category_id" IS NULL;

-- One recurring stream per merchant when no account is set, for the same reason.
CREATE UNIQUE INDEX "recurring_streams_user_merchant_no_account_key"
  ON "recurring_streams" ("user_id", "merchant_key") WHERE "account_id" IS NULL;


-- ---------------------------------------------------------------------------
-- Locked by default
-- ---------------------------------------------------------------------------

-- The app reads and writes only through Prisma, as the table owner, which row
-- level security does not restrict. On Supabase every new table is otherwise
-- open to the public anon key through the Data API, so the lock is part of the
-- migration: a plain `prisma migrate deploy` leaves nothing open.
-- prisma/rls-policies.sql (run by `bun run db:setup`) repeats this and adds
-- the per-user policies.
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "category_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "categorization_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "nw_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_balance_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "goal_progress" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "goal_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recurring_streams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monthly_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "plaid_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "plaid_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "institution_logos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fx_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "push_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_logs" ENABLE ROW LEVEL SECURITY;

-- Supabase's Data API roles get no table access, now or on later tables. A
-- plain Postgres has no such roles, so this runs only where both exist.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) = 2 THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  END IF;
END
$$;

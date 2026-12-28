-- Row level security for the finance hub
-- `bun run db:setup` runs this after the migrations. By hand:
--   psql $DATABASE_URL -f prisma/rls-policies.sql
-- or paste it into the Supabase SQL Editor.
--
-- The first migration already turns row level security on for every table and
-- takes table access from the Data API roles, so a database is locked even if
-- this file never runs. This file repeats both (harmless) and adds the
-- policies, which need Supabase's auth.uid().
--
-- This file is idempotent: every CREATE POLICY is preceded by DROP POLICY IF EXISTS,
-- so re-running after schema changes is safe.
--
-- Every new table must be added here (tests/unit/rls-policies.spec.ts checks),
-- and locked in the migration that creates it.

-- ============================================================================
-- NO TABLE ACCESS THROUGH THE DATA API
-- ============================================================================

-- The app reads and writes only through Prisma, as the table owner. Supabase
-- grants its Data API roles (anon, authenticated) every new table by default,
-- which would let the public anon key or an OAuth client's token go round the
-- finance API. Take that away on today's tables and on later ones (the default
-- applies to tables created by the role that runs this file, so run it as the
-- role that runs the migrations).
--
-- The policies below are the second layer: they only matter if a grant returns.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- ============================================================================
-- ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- ============================================================================

-- Finance
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categorization_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE nw_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_balance_days ENABLE ROW LEVEL SECURITY;

-- Goals
ALTER TABLE goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_accounts ENABLE ROW LEVEL SECURITY;

-- Plaid
ALTER TABLE plaid_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE plaid_accounts ENABLE ROW LEVEL SECURITY;
-- No policy on purpose: sync_runs has no user_id, so nobody reads it this way.
ALTER TABLE sync_runs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- FINANCE DOMAIN POLICIES
-- ============================================================================

DROP POLICY IF EXISTS "Users can manage own accounts" ON accounts;
CREATE POLICY "Users can manage own accounts" ON accounts
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own categories" ON categories;
CREATE POLICY "Users can manage own categories" ON categories
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own categorization_rules" ON categorization_rules;
CREATE POLICY "Users can manage own categorization_rules" ON categorization_rules
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own transactions" ON transactions;
CREATE POLICY "Users can manage own transactions" ON transactions
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own import_batches" ON import_batches;
CREATE POLICY "Users can manage own import_batches" ON import_batches
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own nw_snapshots" ON nw_snapshots;
CREATE POLICY "Users can manage own nw_snapshots" ON nw_snapshots
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own account_balance_days" ON account_balance_days;
CREATE POLICY "Users can manage own account_balance_days" ON account_balance_days
    FOR ALL USING (
        auth.uid()::text = user_id
        AND EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = account_balance_days.account_id
            AND accounts.user_id = auth.uid()::text
        )
    );

-- ============================================================================
-- GOALS DOMAIN POLICIES
-- ============================================================================

DROP POLICY IF EXISTS "Users can manage own goals" ON goals;
CREATE POLICY "Users can manage own goals" ON goals
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own goal_progress" ON goal_progress;
CREATE POLICY "Users can manage own goal_progress" ON goal_progress
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM goals
            WHERE goals.id = goal_progress.goal_id
            AND goals.user_id = auth.uid()::text
        )
    );

DROP POLICY IF EXISTS "Users can manage own goal_accounts" ON goal_accounts;
CREATE POLICY "Users can manage own goal_accounts" ON goal_accounts
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM goals
            WHERE goals.id = goal_accounts.goal_id
            AND goals.user_id = auth.uid()::text
        )
        AND EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = goal_accounts.account_id
            AND accounts.user_id = auth.uid()::text
        )
    );

-- ============================================================================
-- PLAID DOMAIN POLICIES
-- ============================================================================

DROP POLICY IF EXISTS "Users can manage own plaid_items" ON plaid_items;
CREATE POLICY "Users can manage own plaid_items" ON plaid_items
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own plaid_accounts" ON plaid_accounts;
CREATE POLICY "Users can manage own plaid_accounts" ON plaid_accounts
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM plaid_items
            WHERE plaid_items.id = plaid_accounts.plaid_item_id
            AND plaid_items.user_id = auth.uid()::text
        )
    );

-- ============================================================================
-- IMPORT DOMAIN POLICIES
-- ============================================================================

ALTER TABLE category_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_aliases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own category_groups" ON category_groups;
CREATE POLICY "Users can manage own category_groups" ON category_groups
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own account_aliases" ON account_aliases;
CREATE POLICY "Users can manage own account_aliases" ON account_aliases
    FOR ALL USING (
        auth.uid()::text = user_id
        AND EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = account_aliases.account_id
            AND accounts.user_id = auth.uid()::text
        )
    );

-- ============================================================================
-- PHASE 5 SCREEN POLICIES
-- ============================================================================

ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own budgets" ON budgets;
CREATE POLICY "Users can manage own budgets" ON budgets
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own recurring_streams" ON recurring_streams;
CREATE POLICY "Users can manage own recurring_streams" ON recurring_streams
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own monthly_reviews" ON monthly_reviews;
CREATE POLICY "Users can manage own monthly_reviews" ON monthly_reviews
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own settings" ON settings;
CREATE POLICY "Users can manage own settings" ON settings
    FOR ALL USING (auth.uid()::text = user_id);

-- ============================================================================
-- INSTITUTION LOGOS (global, no user data: read-only to signed-in users)
-- ============================================================================

ALTER TABLE institution_logos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in users can read institution_logos" ON institution_logos;
CREATE POLICY "Signed-in users can read institution_logos" ON institution_logos
    FOR SELECT TO authenticated USING (true);

-- ============================================================================
-- EXCHANGE RATES (global, no user data: read-only to signed-in users)
-- ============================================================================

ALTER TABLE fx_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in users can read fx_rates" ON fx_rates;
CREATE POLICY "Signed-in users can read fx_rates" ON fx_rates
    FOR SELECT TO authenticated USING (true);

-- ============================================================================
-- PHASE 5B WEB PUSH POLICIES
-- ============================================================================

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own push_subscriptions" ON push_subscriptions;
CREATE POLICY "Users can manage own push_subscriptions" ON push_subscriptions
    FOR ALL USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can manage own notification_logs" ON notification_logs;
CREATE POLICY "Users can manage own notification_logs" ON notification_logs
    FOR ALL USING (auth.uid()::text = user_id);

-- ============================================================================
-- PHASE 6 AUDIT LOG (read own rows; the app writes through the service role)
-- ============================================================================

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own audit_log" ON audit_log;
CREATE POLICY "Users can read own audit_log" ON audit_log
    FOR SELECT USING (auth.uid()::text = user_id);

-- ============================================================================
-- PHASE 7 BUSINESS SNAPSHOTS (own rows; written through the finance API)
-- ============================================================================

ALTER TABLE business_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own business_snapshots" ON business_snapshots;
CREATE POLICY "Users can manage own business_snapshots" ON business_snapshots
    FOR ALL USING (auth.uid()::text = user_id);

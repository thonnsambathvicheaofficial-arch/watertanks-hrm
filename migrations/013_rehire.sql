-- ============================================================================
-- Migration 013: rehire (keep a person's earlier employment periods)
-- ============================================================================
-- Run once in the Supabase SQL editor (project nwbmxdtwebhrqzccozoc), after 012.
--
-- ADDITIVE ONLY. One new column on employees. It starts empty for everyone, so no report, payslip or
-- leave figure changes until someone is rehired. The live site keeps working before, during and after
-- this runs. Safe to run twice.
--
-- joining_date / resigned_date stay what they are: the CURRENT period. When a resigned person comes
-- back, the finished period moves into past_employment, joining_date becomes the return date and
-- resigned_date is emptied. Same PIN, same scans, corrections, payslips and discipline records.
-- ============================================================================

alter table employees add column if not exists past_employment jsonb not null default '[]'::jsonb;

-- Check: the column exists and everyone starts with no past periods.
select
  (select count(*) from information_schema.columns where table_name = 'employees' and column_name = 'past_employment') as column_present,
  (select count(*) from employees where past_employment <> '[]'::jsonb) as people_with_history;

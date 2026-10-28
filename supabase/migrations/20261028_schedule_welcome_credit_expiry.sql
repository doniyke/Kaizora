-- Welcome credits: run the expiry sweep, now and every day
--
-- 20260915_welcome_credits_expiry.sql added expire_welcome_credits() but left
-- its schedule as a commented-out line, so it has never run. Spending was not
-- affected — lib/creditBuckets.ts reads an expired bonus as 0 — but the stored
-- bonus_credits and balance kept every expired grant. The superadmin screens
-- read that stored balance, so welcome credits still showed there weeks after
-- their date, and users' statements had no expiry line.
--
-- Run once, after 20260916_welcome_credits_lockdown_and_14_days.sql. Safe to
-- re-run.

-- ---------------------------------------------------------------------------
-- 1. Catch up
-- ---------------------------------------------------------------------------

-- Zeroes every grant already past its date and logs a 'welcome_credits_expiry'
-- transaction for each, the same as the daily run will from here on.
select public.expire_welcome_credits();

-- ---------------------------------------------------------------------------
-- 2. Every day at 00:10 UTC
-- ---------------------------------------------------------------------------

-- Supabase Cron (Integrations → Cron) runs on pg_cron, so it is already on
-- wherever run-library-worker is scheduled. Where it isn't, this says so and
-- carries on: enable pg_cron (Database → Extensions), then run the
-- cron.schedule call below by hand.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Scheduling under a name that already exists updates that job.
    perform cron.schedule(
      'expire-welcome-credits-daily',
      '10 0 * * *',
      'select public.expire_welcome_credits();'
    );
  else
    raise notice 'pg_cron is not enabled, so welcome credit expiry is not scheduled. Enable it, then run: select cron.schedule(''expire-welcome-credits-daily'', ''10 0 * * *'', ''select public.expire_welcome_credits();'');';
  end if;
end;
$$;

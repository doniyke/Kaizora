-- ROLLBACK for supabase/migrations/20261123_campaign_cancellations.sql. Revert the code first: the
-- code reads these columns and this table. Requests and their history are deleted with the table;
-- money already moved stays moved (refunds and payouts happened at Stripe). Safe to run twice.
drop table if exists public.campaign_cancellations;
alter table public.campaign_payments drop column if exists refunded_cents;
alter table public.campaign_payments drop column if exists payout_cents;
alter table public.campaign_submissions drop column if exists ready_at;
delete from public.platform_settings
  where key in ('campaign_cancel_response_hours', 'campaign_cancel_grace_hours', 'campaign_cancel_kill_fee_percent',
                'campaign_cancel_in_progress_percent', 'campaign_delivery_auto_approve_days');

select to_regclass('public.campaign_cancellations') is null as ok;

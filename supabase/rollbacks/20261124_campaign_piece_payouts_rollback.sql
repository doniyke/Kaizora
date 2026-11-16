-- Rollback of 20261124_campaign_piece_payouts.sql. Only before any piece was paid: the rows are the
-- record of which pieces were already transferred.
update public.campaign_cancellations set status = 'withdrawn' where status = 'declined';
alter table public.campaign_cancellations drop constraint if exists campaign_cancellations_status_check;
alter table public.campaign_cancellations add constraint campaign_cancellations_status_check
  check (status in ('open', 'accepted', 'auto_accepted', 'disputed', 'resolved', 'withdrawn'));
alter table public.campaign_cancellations drop column if exists escalation_note;
drop table if exists public.campaign_piece_payouts;

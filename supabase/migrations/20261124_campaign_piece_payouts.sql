-- Campaigns: pay per piece, and a declined cancellation (Charles 2026-11-16).
--
-- 1. campaign_piece_payouts: each piece the brand approves pays the creator its share at once, from
--    the payment KAIZORA holds (like a Fiverr milestone). One row per deliverable, so a piece is
--    never paid twice; the final release (or a cancellation) pays only what is left.
-- 2. campaign_cancellations.status gains 'declined': the other side declines and the campaign goes
--    on; the side that asked may then ask KAIZORA to decide (Fiverr's way), saying why
--    (escalation_note).
--
-- Depends on: 20261024_kaizora_campaigns.sql, 20261123_campaign_cancellations.sql.
-- Safe to run twice. Server only (service role); no policies.

create table if not exists public.campaign_piece_payouts (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  payment_id uuid not null references public.campaign_payments(id) on delete cascade,
  deliverable_id uuid not null references public.campaign_deliverables(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 0),
  status text not null default 'held'
    check (status in ('held', 'releasing', 'paid', 'waiting_for_account', 'failed')),
  stripe_transfer_id text,
  error text,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_piece_payouts_deliverable_key unique (deliverable_id)
);

create index if not exists campaign_piece_payouts_payment_idx
  on public.campaign_piece_payouts (payment_id);
create index if not exists campaign_piece_payouts_retry_idx
  on public.campaign_piece_payouts (updated_at) where status in ('waiting_for_account', 'failed');

alter table public.campaign_piece_payouts enable row level security;

alter table public.campaign_cancellations add column if not exists escalation_note text
  check (escalation_note is null or char_length(escalation_note) <= 1000);
alter table public.campaign_cancellations drop constraint if exists campaign_cancellations_status_check;
alter table public.campaign_cancellations add constraint campaign_cancellations_status_check
  check (status in ('open', 'accepted', 'auto_accepted', 'declined', 'disputed', 'resolved', 'withdrawn'));

-- Check: ok = true.
select (to_regclass('public.campaign_piece_payouts') is not null
        and exists (select 1 from pg_constraint where conname = 'campaign_cancellations_status_check'
                    and pg_get_constraintdef(oid) like '%declined%')) as ok;

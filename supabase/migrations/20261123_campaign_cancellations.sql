-- Fair cancellation once a creator is hired (Charles 2026-11-16: "when a creators is hired we have to
-- have a process for campaign cancelations that is fair to both parties"; "Check Fivrs cancelation
-- process I know it allows both parties to dispute the cancelation and has a dispute window").
--
-- Either side asks to cancel with a reason; the system proposes how the held payment is split (the
-- creator's share of the price, by what was delivered and approved); the other side has a window to
-- accept or dispute; no answer accepts it. A dispute goes to KAIZORA (Superadmin → Campaign disputes),
-- and the payment stays held until it's decided. Deliveries nobody reviews are approved after a few
-- days, so a creator's money can't be held forever. The numbers are superadmin settings
-- (platform_settings, below). lib/campaigns/cancellationRules.ts holds the rules.
-- Safe to run twice. Rollback: supabase/rollbacks/20261123_campaign_cancellations_rollback.sql.

create table if not exists public.campaign_cancellations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  requested_by text not null check (requested_by in ('brand', 'creator')),
  requester_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 1000),
  -- The creator's proposed share of the price, in basis points (10000 = all of it).
  creator_share_bps integer not null check (creator_share_bps between 0 and 10000),
  -- What the proposal was worked out from: the rule, deliverables approved / in progress / total.
  basis jsonb not null default '{}'::jsonb,
  status text not null default 'open'
    check (status in ('open', 'accepted', 'auto_accepted', 'disputed', 'resolved', 'withdrawn')),
  respond_by timestamptz not null,
  response_note text check (response_note is null or char_length(response_note) <= 1000),
  responded_at timestamptz,
  -- A dispute decided by KAIZORA.
  resolved_share_bps integer check (resolved_share_bps is null or resolved_share_bps between 0 and 10000),
  resolved_by uuid,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 2000),
  -- What actually moved, in cents.
  refund_cents integer,
  payout_cents integer,
  kaizora_cents integer,
  executed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One open (or disputed) request per campaign at a time.
create unique index if not exists campaign_cancellations_one_open
  on public.campaign_cancellations (campaign_id) where status in ('open', 'disputed');
create index if not exists campaign_cancellations_due
  on public.campaign_cancellations (respond_by) where status = 'open';

-- Server only (the service role): no policies, so nothing is readable or writable from a browser.
alter table public.campaign_cancellations enable row level security;

-- A split payment: part refunded to the brand, part paid to the creator.
alter table public.campaign_payments add column if not exists refunded_cents integer not null default 0;
alter table public.campaign_payments add column if not exists payout_cents integer;

-- When a delivery became ready to review (for approving it automatically after a few days).
alter table public.campaign_submissions add column if not exists ready_at timestamptz;

-- The settings, editable in Superadmin → Campaign disputes. Never overwrites a value already set.
insert into public.platform_settings (key, value_number)
values
  ('campaign_cancel_response_hours', 48),
  ('campaign_cancel_grace_hours', 24),
  ('campaign_cancel_kill_fee_percent', 25),
  ('campaign_cancel_in_progress_percent', 50),
  ('campaign_delivery_auto_approve_days', 3)
on conflict (key) do nothing;

-- Check
select to_regclass('public.campaign_cancellations') is not null as table_ok,
  (select count(*) from public.platform_settings where key like 'campaign_cancel_%' or key = 'campaign_delivery_auto_approve_days') as settings;

-- The paid one-month pilot (Charles 2026-12-04: "the User having access to the platform at scale for 1 month
-- ... based on the payment tier they choose for the pilot": Enterprise Budget $1,500, Standard $2,500,
-- Pro $5,000). Paid by card on /enterprise (lib/enterprise/pilot.ts, lib/enterprise/pilotRules.ts).
--
-- agency_accounts.pilot_*: the workspace a pilot switched on, its tier and when it ends. After the end the
-- workspace stays readable and refuses changes. An account switched on by sales has no pilot_tier and
-- none of these limits; granting it from superadmin clears them.
--
-- enterprise_pilots: one row per paid pilot. stripe_session_id is unique, so the webhook and the buyer's
-- return to the site can both try to switch it on and only one does. Server only (no policies).

alter table public.agency_accounts
  add column if not exists pilot_tier text,
  add column if not exists pilot_started_at timestamptz,
  add column if not exists pilot_ends_at timestamptz;

alter table public.agency_accounts drop constraint if exists agency_accounts_pilot_tier_check;
alter table public.agency_accounts add constraint agency_accounts_pilot_tier_check
  check (pilot_tier is null or pilot_tier in ('budget', 'standard', 'pro'));

create table if not exists public.enterprise_pilots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tier text not null check (tier in ('budget', 'standard', 'pro')),
  amount_cents integer not null check (amount_cents > 0),
  credits integer not null check (credits >= 0),
  seats integer not null check (seats > 0),
  organization_name text,
  stripe_session_id text not null unique,
  stripe_payment_intent_id text,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists enterprise_pilots_user_idx on public.enterprise_pilots (user_id, created_at desc);

alter table public.enterprise_pilots enable row level security;

-- Check: the columns and the table are there.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agency_accounts' and column_name = 'pilot_ends_at')
  and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'enterprise_pilots')
  as ok;

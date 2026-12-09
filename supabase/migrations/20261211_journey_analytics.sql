-- User journeys (Charles 2026-12-09: "What pages the users visit, how long they are there, what actions they take,
-- where they go first, where they go next. average time users spend on each page"). First-party, no third-party
-- script: lib/analytics/journeyRules.ts says what is kept. Never what anyone types; ids in addresses are masked.
--
-- journey_views: one row per page opened. active_ms is the time the page was on screen (up to 30 minutes),
-- filled when the person leaves it. journey_events: what was clicked (by its label) and the funnel steps
-- (signup, credits_bought, pilot_checkout, campaign_created…). Server only (no policies): written by
-- /api/journey, read by superadmin's User journeys page.

create table if not exists public.journey_views (
  id uuid primary key,
  visitor_id uuid not null,
  session_id uuid not null,
  user_id uuid references public.profiles(id) on delete set null,
  path text not null,
  from_path text,
  seq integer not null default 1,
  active_ms integer,
  entered_at timestamptz not null default now(),
  left_at timestamptz,
  referrer_host text,
  utm jsonb,
  device text
);

create index if not exists journey_views_entered_idx on public.journey_views (entered_at desc);
create index if not exists journey_views_session_idx on public.journey_views (session_id, seq);

create table if not exists public.journey_events (
  id bigint generated always as identity primary key,
  visitor_id uuid not null,
  session_id uuid not null,
  user_id uuid references public.profiles(id) on delete set null,
  path text not null,
  name text not null,
  label text,
  target text,
  at timestamptz not null default now()
);

create index if not exists journey_events_at_idx on public.journey_events (at desc);
create index if not exists journey_events_name_idx on public.journey_events (name, at desc);

alter table public.journey_views enable row level security;
alter table public.journey_events enable row level security;

-- Check: both tables are there.
select
  exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'journey_views')
  and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'journey_events')
  as ok;

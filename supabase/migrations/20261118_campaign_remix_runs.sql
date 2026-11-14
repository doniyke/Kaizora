-- KAIZORA Campaigns ↔ Remix Studio: work the Remix Studio agent makes for a
-- campaign deliverable, through the studio's automated intake
-- (lib/remix/intake.ts, POST /api/remix/intake).
--
-- Two ways a campaign uses it (Charles, 2026-11-08):
--   * a hired creator has their agent make a deliverable from their own
--     assets, and it is sent to the brand for review;
--   * a brand runs the campaign with no creator: the agent makes every
--     deliverable from the brand's own assets and the brand approves the cut.
--
-- Run after 20261024_kaizora_campaigns.sql and 20261029_remix_projects.sql.
-- Additive only. Safe to run twice.

do $$
begin
  if to_regclass('public.campaigns') is null then raise exception 'Run 20261024_kaizora_campaigns.sql first'; end if;
  if to_regclass('public.remix_projects') is null then raise exception 'Run the Remix Studio migrations first'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Who makes the campaign's work
-- ---------------------------------------------------------------------------
--
-- 'creator': a hired creator (every existing campaign).
-- 'agent':   no creator; the Remix Studio agent makes it from the brand's own
--            assets, on the brand's Remix credits. creator_id stays null.

alter table public.campaigns
  add column if not exists production text not null default 'creator';

alter table public.campaigns drop constraint if exists campaigns_production_check;
alter table public.campaigns add constraint campaigns_production_check
  check (production in ('creator', 'agent'));

-- ---------------------------------------------------------------------------
-- 2. One row per request sent to the Remix Studio for a deliverable
-- ---------------------------------------------------------------------------
--
-- user_id is whose studio project and credits it is: the hired creator, or
-- the brand on an agent-made campaign. The studio owns the project, the job
-- and the version; this row only follows them and remembers what came back.

create table if not exists public.campaign_remix_runs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  deliverable_id uuid not null references public.campaign_deliverables(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  made_for text not null check (made_for in ('creator', 'brand')),
  remix_project_id uuid not null references public.remix_projects(id) on delete cascade,
  remix_job_id uuid references public.remix_jobs(id) on delete set null,
  remix_version_id uuid references public.remix_versions(id) on delete set null,
  status text not null default 'working'
    check (status in (
      'working',         -- a studio job is running
      'needs_approval',  -- the price is above the spend limit (or the balance): approve it in the studio
      'needs_input',     -- the agent answered without starting anything
      'ready',           -- a result is waiting to be sent to the brief
      'submitted',       -- sent: submission_id is the version the brand reviews
      'failed'           -- the studio job failed (its credits are refunded by the studio)
    )),
  -- What the person reads next to the status: the agent's answer, the price, or why it failed.
  detail text,
  instruction text not null check (char_length(instruction) between 1 and 2000),
  asset_ids uuid[] not null check (cardinality(asset_ids) between 1 and 6),
  spend_limit integer not null check (spend_limit between 0 and 1000),
  auto_submit boolean not null default true,
  -- The brand's change request this run answers (agent-made campaigns).
  revises_submission_id uuid references public.campaign_submissions(id) on delete set null,
  submission_id uuid references public.campaign_submissions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_remix_runs_campaign_idx
  on public.campaign_remix_runs (campaign_id, created_at desc);
create index if not exists campaign_remix_runs_open_idx
  on public.campaign_remix_runs (updated_at)
  where status in ('working', 'needs_approval', 'needs_input');

drop trigger if exists campaign_remix_runs_touch on public.campaign_remix_runs;
create trigger campaign_remix_runs_touch
before update on public.campaign_remix_runs
for each row execute function public.agency_touch_updated_at();

-- Server routes only (service role), like the other campaign tables.
alter table public.campaign_remix_runs enable row level security;

-- Check: the column and the table exist.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'production')
  and to_regclass('public.campaign_remix_runs') is not null
  as ok;

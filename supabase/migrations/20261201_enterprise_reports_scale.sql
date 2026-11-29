-- Enterprise reporting and production at scale (build order steps 3 and 4).
--
-- Depends on: 20261130_enterprise_teams_control.sql, 20261118_campaign_remix_runs.sql. Safe to run twice.
-- Rollback: supabase/rollbacks/20261201_enterprise_reports_scale_rollback.sql.
--
--   1. enterprise_report(owner, from, to): output, spend and turnaround per client and campaign.
--      enterprise_credits_spent(owner, from, to): every credit the account spent in the period.
--   2. campaign_posts.metrics: views and engagement read back from the platforms.
--   3. enterprise_localizations (+ items): a whole campaign dubbed into several languages in one go.
--   4. enterprise_creative_tests (+ variants): versions of a creative, and which one wins.

-- ---------------------------------------------------------------------------
-- 1. Reports
-- ---------------------------------------------------------------------------

create or replace function public.enterprise_report(p_owner uuid, p_from timestamptz, p_to timestamptz)
returns table (
  client_name text,
  campaign_name text,
  files_added bigint,
  files_scored bigint,
  avg_score integer,
  ready bigint,
  projects bigint,
  results bigint,
  studio_credits bigint,
  decisions bigint,
  decision_credits bigint,
  campaigns bigint,
  campaign_spend_cents bigint,
  deliveries_approved bigint,
  avg_turnaround_days numeric,
  approvals_approved bigint,
  avg_approval_hours numeric,
  client_feedback bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with
  f as (
    select a.client_name, a.campaign_name,
      count(*) as files_added,
      count(a.score) as files_scored,
      round(avg(a.score))::integer as avg_score,
      count(*) filter (where a.score >= 80) as ready
    from public.library_assets a
    where a.owner_id = p_owner and a.created_at >= p_from and a.created_at < p_to
    group by a.client_name, a.campaign_name
  ),
  v as (
    select p.client_name, p.campaign_name, count(distinct p.id) as projects, count(v.id) as results
    from public.remix_versions v
    join public.remix_projects p on p.id = v.project_id
    where v.owner_id = p_owner and v.created_at >= p_from and v.created_at < p_to
    group by p.client_name, p.campaign_name
  ),
  j as (
    select p.client_name, p.campaign_name, coalesce(sum(j.charged_credits), 0)::bigint as studio_credits
    from public.remix_jobs j
    join public.remix_projects p on p.id = j.project_id
    where j.owner_id = p_owner and j.created_at >= p_from and j.created_at < p_to
    group by p.client_name, p.campaign_name
  ),
  d as (
    select e.client_name, null::text as campaign_name, count(*) as decisions, coalesce(sum(e.credit_cost), 0)::bigint as decision_credits
    from public.decision_layer_evaluations e
    where e.user_id = p_owner and e.created_at >= p_from and e.created_at < p_to
    group by e.client_name
  ),
  pay as (
    select b.name as client_name, c.name as campaign_name, coalesce(sum(pm.total_cents), 0)::bigint as spend
    from public.campaign_payments pm
    join public.campaigns c on c.id = pm.campaign_id
    left join public.campaign_brands b on b.id = c.brand_id
    where c.owner_id = p_owner and pm.status = 'paid' and pm.paid_at >= p_from and pm.paid_at < p_to
    group by b.name, c.name
  ),
  del as (
    select b.name as client_name, c.name as campaign_name, count(*) as approved
    from public.campaign_deliverables dl
    join public.campaigns c on c.id = dl.campaign_id
    left join public.campaign_brands b on b.id = c.brand_id
    where c.owner_id = p_owner and dl.approved_at >= p_from and dl.approved_at < p_to
    group by b.name, c.name
  ),
  camp as (
    select b.name as client_name, c.name as campaign_name,
      count(*) as campaigns,
      round(avg(extract(epoch from (c.delivered_at - c.hired_at)) / 86400.0) filter (where c.delivered_at is not null and c.hired_at is not null), 1) as turnaround
    from public.campaigns c
    left join public.campaign_brands b on b.id = c.brand_id
    where c.owner_id = p_owner and c.created_at < p_to and (c.completed_at is null or c.completed_at >= p_from)
    group by b.name, c.name
  ),
  ap as (
    select ea.client_name, ea.campaign_name,
      count(*) as approved,
      round(avg(extract(epoch from (ea.decided_at - ea.created_at)) / 3600.0), 1) as hours
    from public.enterprise_approvals ea
    where ea.owner_id = p_owner and ea.status = 'approved' and ea.decided_at >= p_from and ea.decided_at < p_to
    group by ea.client_name, ea.campaign_name
  ),
  fb as (
    select lc.client_name, null::text as campaign_name, count(*) as feedback
    from public.library_share_feedback sf
    join public.library_share_links sl on sl.id = sf.link_id
    join public.library_collections lc on lc.id = sl.collection_id
    where sf.owner_id = p_owner and sf.created_at >= p_from and sf.created_at < p_to
    group by lc.client_name
  ),
  keys as (
    select f.client_name, f.campaign_name from f
    union select v.client_name, v.campaign_name from v
    union select j.client_name, j.campaign_name from j
    union select d.client_name, d.campaign_name from d
    union select pay.client_name, pay.campaign_name from pay
    union select del.client_name, del.campaign_name from del
    union select camp.client_name, camp.campaign_name from camp
    union select ap.client_name, ap.campaign_name from ap
    union select fb.client_name, fb.campaign_name from fb
  )
  select k.client_name, k.campaign_name,
    coalesce(f.files_added, 0), coalesce(f.files_scored, 0), f.avg_score, coalesce(f.ready, 0),
    coalesce(v.projects, 0), coalesce(v.results, 0), coalesce(j.studio_credits, 0),
    coalesce(d.decisions, 0), coalesce(d.decision_credits, 0),
    coalesce(camp.campaigns, 0), coalesce(pay.spend, 0), coalesce(del.approved, 0), camp.turnaround,
    coalesce(ap.approved, 0), ap.hours,
    coalesce(fb.feedback, 0)
  from keys k
  left join f on f.client_name is not distinct from k.client_name and f.campaign_name is not distinct from k.campaign_name
  left join v on v.client_name is not distinct from k.client_name and v.campaign_name is not distinct from k.campaign_name
  left join j on j.client_name is not distinct from k.client_name and j.campaign_name is not distinct from k.campaign_name
  left join d on d.client_name is not distinct from k.client_name and d.campaign_name is not distinct from k.campaign_name
  left join pay on pay.client_name is not distinct from k.client_name and pay.campaign_name is not distinct from k.campaign_name
  left join del on del.client_name is not distinct from k.client_name and del.campaign_name is not distinct from k.campaign_name
  left join camp on camp.client_name is not distinct from k.client_name and camp.campaign_name is not distinct from k.campaign_name
  left join ap on ap.client_name is not distinct from k.client_name and ap.campaign_name is not distinct from k.campaign_name
  left join fb on fb.client_name is not distinct from k.client_name and fb.campaign_name is not distinct from k.campaign_name
  order by k.client_name nulls last, k.campaign_name nulls first;
$$;

create or replace function public.enterprise_credits_spent(p_owner uuid, p_from timestamptz, p_to timestamptz)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(amount), 0)::bigint
  from public.remix_credit_reservations
  where user_id = p_owner and status = 'settled' and created_at >= p_from and created_at < p_to;
$$;

revoke execute on function public.enterprise_report(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.enterprise_credits_spent(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.enterprise_report(uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.enterprise_credits_spent(uuid, timestamptz, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Post performance, read back from the platforms
-- ---------------------------------------------------------------------------

alter table public.campaign_posts
  -- {"views": 1200, "likes": 80, "comments": 12, "shares": 9, "saves": 4}
  add column if not exists metrics jsonb,
  add column if not exists metrics_at timestamptz,
  add column if not exists metrics_error text;

create index if not exists campaign_posts_metrics_due_idx
  on public.campaign_posts (metrics_at nulls first)
  where status = 'posted' and external_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Whole-campaign localization
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_localizations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  client_name text not null check (char_length(client_name) between 1 and 80),
  campaign_name text check (campaign_name is null or char_length(campaign_name) between 1 and 80),
  languages text[] not null check (cardinality(languages) between 1 and 18),
  status text not null default 'running' check (status in ('running', 'done', 'done_with_errors', 'cancelled')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists enterprise_localizations_owner_idx on public.enterprise_localizations (owner_id, created_at desc);

create table if not exists public.enterprise_localization_items (
  id uuid primary key default gen_random_uuid(),
  localization_id uuid not null references public.enterprise_localizations(id) on delete cascade,
  project_id uuid not null references public.remix_projects(id) on delete cascade,
  version_id uuid not null references public.remix_versions(id) on delete cascade,
  language text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped')),
  error text,
  credits integer,
  updated_at timestamptz not null default now(),
  constraint enterprise_localization_items_key unique (localization_id, version_id, language)
);

create index if not exists enterprise_localization_items_status_idx on public.enterprise_localization_items (localization_id, status);

alter table public.enterprise_localizations enable row level security;
alter table public.enterprise_localization_items enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Creative tests: versions of a creative, and which one wins
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_creative_tests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  client_name text check (client_name is null or char_length(client_name) between 1 and 80),
  campaign_name text check (campaign_name is null or char_length(campaign_name) between 1 and 80),
  name text not null check (char_length(name) between 1 and 120),
  -- decision_layer: the predicted score; views / engagement: how the posts did.
  metric text not null default 'decision_layer' check (metric in ('decision_layer', 'views', 'engagement')),
  status text not null default 'running' check (status in ('running', 'decided')),
  winner_variant_id uuid,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table if not exists public.enterprise_creative_variants (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.enterprise_creative_tests(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  -- What the variant is: a library file, a Studio result, or both; and the post it went out as.
  library_asset_id uuid references public.library_assets(id) on delete set null,
  version_id uuid references public.remix_versions(id) on delete set null,
  post_id uuid references public.campaign_posts(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists enterprise_creative_tests_owner_idx on public.enterprise_creative_tests (owner_id, created_at desc);
create index if not exists enterprise_creative_variants_test_idx on public.enterprise_creative_variants (test_id);

alter table public.enterprise_creative_tests enable row level security;
alter table public.enterprise_creative_variants enable row level security;

-- ---------------------------------------------------------------------------
-- 5. Figma as a library source (frames exported as PNG)
-- ---------------------------------------------------------------------------

alter table public.library_connectors drop constraint if exists library_connectors_provider_check;
alter table public.library_connectors
  add constraint library_connectors_provider_check check (provider in ('google_drive', 'dropbox', 's3', 'figma'));
alter table public.library_imports drop constraint if exists library_imports_source_check;
alter table public.library_imports
  add constraint library_imports_source_check check (source in ('upload', 'google_drive', 'dropbox', 's3', 'figma'));
alter table public.library_assets drop constraint if exists library_assets_source_check;
alter table public.library_assets
  add constraint library_assets_source_check check (source in ('upload', 'archive', 'google_drive', 'dropbox', 's3', 'figma'));

-- Check.
select
  exists (select 1 from pg_proc where proname = 'enterprise_report')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaign_posts' and column_name = 'metrics')
  and to_regclass('public.enterprise_localizations') is not null
  and to_regclass('public.enterprise_creative_tests') is not null
  as ok;

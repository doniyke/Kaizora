-- Agency library: Private Vault mode, private files, the Agents view, and
-- private client links.
--
-- Run after 20261002_enterprise_agency_library.sql and
-- 20261015_enterprise_grant_profile_fix.sql. Safe to re-run.
--
-- Studios doing NDA-bound client work need the Decision Layer without any
-- chance of that work reaching the public marketplace, and a private way to
-- show curated sets to specific clients:
--   * Vault mode (per account): nothing is ever listed; turning it on pulls
--     anything already listed.
--   * Private files (per asset, or for a whole import): never listed, even
--     when Vault mode is off.
--   * Unlisted: a listing the owner pulled back. Auto-list leaves it alone.
--   * Collections + share links: unlisted, optionally password-protected,
--     expiring links to a curated set, with a view/download log.

-- ---------------------------------------------------------------------------
-- 1. Vault mode, private files, unlisting
-- ---------------------------------------------------------------------------

alter table public.agency_accounts
  add column if not exists vault_mode boolean not null default false;

alter table public.library_imports
  add column if not exists keep_private boolean not null default false;

alter table public.library_assets
  add column if not exists is_private boolean not null default false;

create index if not exists library_assets_owner_private_idx
  on public.library_assets (owner_id, is_private);

-- 'unlisted' joins the listing states: listed once, pulled back by the owner.
alter table public.library_assets
  drop constraint if exists library_assets_listing_status_check;
alter table public.library_assets
  add constraint library_assets_listing_status_check
  check (listing_status in ('not_listed', 'listed', 'unlisted', 'blocked', 'failed'));

-- The overview numbers, now with private and unlisted counts.
create or replace function public.agency_library_stats(p_owner uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total', count(*),
    'bytes', coalesce(sum(size_bytes), 0),
    'queued', count(*) filter (where status in ('queued', 'processing')),
    'ready', count(*) filter (where status = 'ready'),
    'failed', count(*) filter (where status = 'failed'),
    'image', count(*) filter (where modality = 'image'),
    'video', count(*) filter (where modality = 'video'),
    'audio', count(*) filter (where modality = 'audio'),
    'text', count(*) filter (where modality in ('text', 'document')),
    'other', count(*) filter (where modality = 'other'),
    'health_ok', count(*) filter (where health = 'ok'),
    'health_repaired', count(*) filter (where health = 'repaired'),
    'health_flagged', count(*) filter (where health = 'flagged'),
    'health_unchecked', count(*) filter (where health = 'unchecked'),
    'scored', count(*) filter (where score is not null),
    'score_80_plus', count(*) filter (where score >= 80),
    'avg_score', round(avg(score)),
    'rights_flagged', count(*) filter (where cardinality(usage_rights_flags) > 0),
    'listed', count(*) filter (where listing_status = 'listed'),
    'listing_blocked', count(*) filter (where listing_status = 'blocked'),
    'unlisted', count(*) filter (where listing_status = 'unlisted'),
    'private', count(*) filter (where is_private)
  )
  from public.library_assets
  where owner_id = p_owner;
$$;

-- ---------------------------------------------------------------------------
-- 2. The Agents view
-- ---------------------------------------------------------------------------

-- One row, touched every time the worker wakes up, so the Agents view can
-- tell "idle" apart from "nobody is waking the agents up".
create table if not exists public.library_worker_heartbeat (
  id smallint primary key default 1 check (id = 1),
  last_run_at timestamptz not null default now(),
  last_summary jsonb not null default '{}'::jsonb
);

alter table public.library_worker_heartbeat enable row level security;
-- No policies: read by the API with the service role.

-- Per job kind for one owner: what is running and queued now, and what
-- finished in the last 24 hours.
create or replace function public.agency_agent_stats(p_owner uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(kind, counts), '{}'::jsonb)
  from (
    select kind, jsonb_build_object(
      'running', count(*) filter (where status = 'running'),
      'queued', count(*) filter (where status = 'queued'),
      'done_24h', count(*) filter (where status = 'done' and finished_at > now() - interval '24 hours'),
      'failed_24h', count(*) filter (where status = 'failed' and finished_at > now() - interval '24 hours'),
      'last_finished_at', max(finished_at)
    ) as counts
    from public.library_jobs
    where owner_id = p_owner
      and (status in ('queued', 'running') or finished_at > now() - interval '24 hours')
    group by kind
  ) by_kind;
$$;

-- How far each import's files have got after ingest: analyzed, audited.
create or replace function public.library_import_asset_counts(
  p_owner uuid,
  p_import_ids uuid[]
)
returns table (
  import_id uuid,
  total bigint,
  ready bigint,
  in_progress bigint,
  failed bigint,
  audited bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.import_id,
    count(*),
    count(*) filter (where a.status = 'ready'),
    count(*) filter (where a.status in ('queued', 'processing')),
    count(*) filter (where a.status = 'failed'),
    count(*) filter (where a.last_audited_at is not null)
  from public.library_assets a
  where a.owner_id = p_owner
    and a.import_id = any(p_import_ids)
  group by a.import_id;
$$;

-- ---------------------------------------------------------------------------
-- 3. Collections and private client links
-- ---------------------------------------------------------------------------

create table if not exists public.library_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists library_collections_owner_idx
  on public.library_collections (owner_id, created_at desc);

drop trigger if exists library_collections_touch on public.library_collections;
create trigger library_collections_touch
before update on public.library_collections
for each row execute function public.agency_touch_updated_at();

alter table public.library_collections enable row level security;

drop policy if exists "Owners read their collections" on public.library_collections;
create policy "Owners read their collections"
on public.library_collections
for select
to authenticated
using (owner_id = auth.uid());

create table if not exists public.library_collection_items (
  collection_id uuid not null references public.library_collections(id) on delete cascade,
  library_asset_id uuid not null references public.library_assets(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  position integer not null default 0,
  added_at timestamptz not null default now(),
  primary key (collection_id, library_asset_id)
);

create index if not exists library_collection_items_asset_idx
  on public.library_collection_items (library_asset_id);

alter table public.library_collection_items enable row level security;

drop policy if exists "Owners read their collection items" on public.library_collection_items;
create policy "Owners read their collection items"
on public.library_collection_items
for select
to authenticated
using (owner_id = auth.uid());

-- The link's token is never stored in the clear: a SHA-256 finds the link
-- from the URL, and an encrypted copy (KAIZORA_SECRETS_KEY) lets the owner
-- copy the link again later. No client policy: the API serves these.
create table if not exists public.library_share_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  collection_id uuid not null references public.library_collections(id) on delete cascade,
  -- Who it's for, e.g. "Acme brand team".
  label text not null,
  token_hash text not null unique,
  token_encrypted text not null,
  -- scrypt; null means no password.
  password_hash text,
  allow_download boolean not null default false,
  expires_at timestamptz,
  revoked_at timestamptz,
  view_count integer not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists library_share_links_collection_idx
  on public.library_share_links (collection_id, created_at desc);
create index if not exists library_share_links_owner_idx
  on public.library_share_links (owner_id, created_at desc);

alter table public.library_share_links enable row level security;

create table if not exists public.library_share_events (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.library_share_links(id) on delete cascade,
  event text not null check (event in ('view', 'download', 'password_failed')),
  library_asset_id uuid references public.library_assets(id) on delete set null,
  -- A keyed hash, so repeat visits can be told apart without storing IPs.
  ip_hash text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists library_share_events_link_idx
  on public.library_share_events (link_id, created_at desc);

alter table public.library_share_events enable row level security;

create or replace function public.bump_share_link_views(p_link_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.library_share_links
  set view_count = view_count + 1,
      last_viewed_at = now()
  where id = p_link_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. Lock the new functions down (service role only)
-- ---------------------------------------------------------------------------

revoke execute on function public.agency_library_stats(uuid)
  from public, anon, authenticated;
revoke execute on function public.agency_agent_stats(uuid)
  from public, anon, authenticated;
revoke execute on function public.library_import_asset_counts(uuid, uuid[])
  from public, anon, authenticated;
revoke execute on function public.bump_share_link_views(uuid)
  from public, anon, authenticated;

grant execute on function public.agency_library_stats(uuid) to service_role;
grant execute on function public.agency_agent_stats(uuid) to service_role;
grant execute on function public.library_import_asset_counts(uuid, uuid[]) to service_role;
grant execute on function public.bump_share_link_views(uuid) to service_role;

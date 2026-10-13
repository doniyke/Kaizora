-- Enterprise & Agency: leads, accounts, the agency library, its job queue,
-- the audit trail, and the integrations enterprises plug in (storage
-- connectors, their own frontier model, API keys for MCP).
--
-- Run once. Every statement is idempotent, so re-running it on a project that
-- already has it is harmless.
--
-- After running it:
--   * Raise the project's global upload size limit (Storage → Settings) above
--     the largest archive an agency will send. The `agency-library` bucket sets
--     no limit of its own, so the project limit is the one that applies.
--   * Schedule the `run-library-worker` edge function every minute.
--
-- Everything here is written by the API with the service role. Clients get
-- read access to their own rows where the UI needs it, and nothing else.

-- ---------------------------------------------------------------------------
-- 0. Shared trigger: keep updated_at honest
-- ---------------------------------------------------------------------------

create or replace function public.agency_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Enterprise leads — what the /enterprise contact form writes
-- ---------------------------------------------------------------------------
--
-- Kept in the database as well as emailed, so a lead survives a mail outage
-- and superadmin can see the pipeline in one place.

create table if not exists public.enterprise_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  company text not null,
  job_title text,
  company_size text,
  library_size text,
  interests text[] not null default '{}',
  message text,
  -- The signed-in account that sent it, when there was one. Lets superadmin
  -- grant access straight from the lead without hunting for the account.
  user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'new'
    check (status in ('new', 'contacted', 'qualified', 'won', 'lost')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists enterprise_leads_created_idx
  on public.enterprise_leads (created_at desc);

drop trigger if exists enterprise_leads_touch on public.enterprise_leads;
create trigger enterprise_leads_touch
before update on public.enterprise_leads
for each row execute function public.agency_touch_updated_at();

alter table public.enterprise_leads enable row level security;
-- No policies: only the API (service role) reads or writes leads.

-- ---------------------------------------------------------------------------
-- 2. Agency accounts — who has the agency tier, and their library settings
-- ---------------------------------------------------------------------------
--
-- Enterprise is sales-led: a lead comes in, superadmin grants the account.
-- There is no self-serve checkout for this tier, so access is a row here
-- rather than a Stripe plan.

create table if not exists public.agency_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  tier text not null default 'agency'
    check (tier in ('agency', 'enterprise')),
  status text not null default 'active'
    check (status in ('active', 'suspended')),
  organization_name text,

  -- Phase 4: assets at or above the threshold are listed without a person in
  -- the loop. Off until the account turns it on — a brand's library going
  -- public by default would be a nasty surprise.
  auto_list_enabled boolean not null default false,
  auto_list_threshold smallint not null default 80
    check (auto_list_threshold between 0 and 100),

  -- Phase 3: how often the audit agent re-checks each asset.
  audit_interval_hours integer not null default 24
    check (audit_interval_hours between 1 and 720),

  lead_id uuid references public.enterprise_leads(id) on delete set null,
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists agency_accounts_touch on public.agency_accounts;
create trigger agency_accounts_touch
before update on public.agency_accounts
for each row execute function public.agency_touch_updated_at();

alter table public.agency_accounts enable row level security;

drop policy if exists "Agency accounts read their own row"
  on public.agency_accounts;
create policy "Agency accounts read their own row"
on public.agency_accounts
for select
to authenticated
using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 3. Storage connectors — Google Drive, Dropbox, S3
-- ---------------------------------------------------------------------------
--
-- Credentials are encrypted by the app (AES-256-GCM, KAIZORA_SECRETS_KEY)
-- before they reach this table, and no policy lets a client read the row:
-- the API returns the non-secret fields only.

create table if not exists public.library_connectors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null
    check (provider in ('google_drive', 'dropbox', 's3')),
  -- What the owner recognises it by: the Google/Dropbox account email, or
  -- the S3 bucket name.
  label text not null,
  credentials_encrypted text not null,
  -- Non-secret settings: S3 region/bucket/endpoint, account ids.
  config jsonb not null default '{}'::jsonb,
  status text not null default 'active'
    check (status in ('active', 'error', 'revoked')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists library_connectors_owner_idx
  on public.library_connectors (owner_id, created_at desc);

drop trigger if exists library_connectors_touch on public.library_connectors;
create trigger library_connectors_touch
before update on public.library_connectors
for each row execute function public.agency_touch_updated_at();

alter table public.library_connectors enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Imports — one bulk ingest, from an upload or a connector
-- ---------------------------------------------------------------------------

create table if not exists public.library_imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  source text not null
    check (source in ('upload', 'google_drive', 'dropbox', 's3')),
  connector_id uuid references public.library_connectors(id) on delete set null,
  label text,
  -- Where to read from for connector imports: folder id, path, prefix.
  source_config jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in (
      'pending',      -- created, nothing queued yet (uploads still running)
      'processing',   -- ingest jobs queued or running
      'completed',
      'completed_with_errors',
      'failed',
      'cancelled'
    )),
  files_discovered integer not null default 0,
  files_ingested integer not null default 0,
  files_duplicate integer not null default 0,
  files_skipped integer not null default 0,
  files_failed integer not null default 0,
  bytes_ingested bigint not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists library_imports_owner_idx
  on public.library_imports (owner_id, created_at desc);

drop trigger if exists library_imports_touch on public.library_imports;
create trigger library_imports_touch
before update on public.library_imports
for each row execute function public.agency_touch_updated_at();

alter table public.library_imports enable row level security;

drop policy if exists "Owners read their imports" on public.library_imports;
create policy "Owners read their imports"
on public.library_imports
for select
to authenticated
using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 5. Library assets — every file an agency has brought in
-- ---------------------------------------------------------------------------
--
-- Folders become metadata: `source_path` keeps the folder the file came from
-- and `folder_tags` splits it into searchable segments, so "Client A/2025/
-- Summer" is a filter, not a tree to click through.
--
-- One row per distinct file per owner — `(owner_id, sha256)` is unique, so the
-- same file arriving twice (in two archives, or from Drive and an upload) is
-- counted as a duplicate instead of stored again.

create table if not exists public.library_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  import_id uuid references public.library_imports(id) on delete set null,

  storage_bucket text not null default 'agency-library',
  storage_path text not null,
  -- Set when the audit agent repaired the file: the untouched original stays
  -- here and `storage_path` points at the repaired copy. Repairs never destroy
  -- what the agency gave us.
  original_storage_path text,
  thumbnail_path text,

  source text not null
    check (source in ('upload', 'archive', 'google_drive', 'dropbox', 's3')),
  -- The remote file id / object key / archive entry this came from.
  source_ref text,
  source_path text not null default '',
  file_name text not null,
  file_ext text,
  mime_type text,
  size_bytes bigint not null default 0,
  sha256 text not null,

  modality text not null default 'other'
    check (modality in ('image', 'video', 'audio', 'text', 'document', 'other')),
  width integer,
  height integer,
  duration_seconds numeric(10, 3),
  -- What ffprobe/sharp saw: container, codecs, bitrate, pixel format.
  media_info jsonb not null default '{}'::jsonb,
  -- 64-bit difference hash (hex) for spotting near-duplicate images.
  perceptual_hash text,

  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'failed')),
  status_detail text,

  -- Phase 2: classification (Gemini Flash, or the owner's own model)
  title text,
  description text,
  content_type text,
  style_tags text[] not null default '{}',
  subject_tags text[] not null default '{}',
  folder_tags text[] not null default '{}',
  usage_rights_flags text[] not null default '{}',
  classification jsonb,
  classified_at timestamptz,
  classified_by_model text,

  -- Phase 2: the existing Decision Layer scoring engine
  score smallint check (score is null or score between 0 and 100),
  score_verdict text,
  score_details jsonb,
  scored_at timestamptz,
  scored_by_model text,

  -- Phase 3: audit
  health text not null default 'unchecked'
    check (health in ('unchecked', 'ok', 'repaired', 'flagged')),
  audit_issues jsonb not null default '[]'::jsonb,
  last_audited_at timestamptz,
  -- The owner looked at the flags and accepted them; the sweep stops raising
  -- the same ones again.
  audit_acknowledged_at timestamptz,
  duplicate_of uuid references public.library_assets(id) on delete set null,

  -- Phase 4: listing
  listing_status text not null default 'not_listed'
    check (listing_status in ('not_listed', 'listed', 'blocked', 'failed')),
  listing_note text,
  listed_asset_id uuid references public.assets(id) on delete set null,
  listed_at timestamptz,

  search tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint library_assets_owner_sha256_key unique (owner_id, sha256)
);

-- Search covers what people type: the generated title, tags, content type,
-- description, and where the file came from. Weighted so a title hit ranks
-- above a folder-name hit. Built in a trigger rather than a generated column
-- because array_to_string is not immutable.
create or replace function public.library_assets_refresh_search()
returns trigger
language plpgsql
as $$
begin
  new.search :=
    setweight(to_tsvector('simple', coalesce(new.title, '')), 'A') ||
    setweight(to_tsvector('simple',
      coalesce(new.content_type, '') || ' ' ||
      array_to_string(new.style_tags, ' ') || ' ' ||
      array_to_string(new.subject_tags, ' ')), 'B') ||
    setweight(to_tsvector('simple', coalesce(new.description, '')), 'C') ||
    setweight(to_tsvector('simple',
      regexp_replace(
        coalesce(new.file_name, '') || ' ' ||
        coalesce(new.source_path, '') || ' ' ||
        array_to_string(new.folder_tags, ' '),
        '[_./\\-]+', ' ', 'g')), 'D');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists library_assets_search on public.library_assets;
create trigger library_assets_search
before insert or update on public.library_assets
for each row execute function public.library_assets_refresh_search();

create index if not exists library_assets_owner_created_idx
  on public.library_assets (owner_id, created_at desc);
create index if not exists library_assets_search_idx
  on public.library_assets using gin (search);
create index if not exists library_assets_style_tags_idx
  on public.library_assets using gin (style_tags);
create index if not exists library_assets_rights_flags_idx
  on public.library_assets using gin (usage_rights_flags);
create index if not exists library_assets_folder_tags_idx
  on public.library_assets using gin (folder_tags);
create index if not exists library_assets_owner_modality_idx
  on public.library_assets (owner_id, modality);
create index if not exists library_assets_owner_health_idx
  on public.library_assets (owner_id, health);
create index if not exists library_assets_owner_score_idx
  on public.library_assets (owner_id, score desc nulls last);
-- The audit sweep picks the assets that have gone longest without a check.
create index if not exists library_assets_audit_due_idx
  on public.library_assets (last_audited_at nulls first)
  where status = 'ready';
create index if not exists library_assets_import_idx
  on public.library_assets (import_id);

alter table public.library_assets enable row level security;

drop policy if exists "Owners read their library" on public.library_assets;
create policy "Owners read their library"
on public.library_assets
for select
to authenticated
using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 6. The job queue
-- ---------------------------------------------------------------------------
--
-- Postgres is the queue: workers claim rows with FOR UPDATE SKIP LOCKED, so
-- any number of worker runs can overlap without two of them taking the same
-- job. A running job heartbeats; one whose worker died (no heartbeat for ten
-- minutes) goes back in the queue on the next claim.

create table if not exists public.library_jobs (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  -- Set on ingest jobs only, so "is this import finished?" is one lookup.
  import_id uuid references public.library_imports(id) on delete cascade,
  library_asset_id uuid references public.library_assets(id) on delete cascade,
  kind text not null
    check (kind in (
      'ingest_upload',   -- a file uploaded straight into the bucket
      'unpack_archive',  -- a zip: one ingest per entry
      'connector_sync',  -- list a Drive folder / Dropbox path / S3 prefix
      'ingest_remote',   -- copy one remote file in
      'analyze',         -- probe, classify, score
      'audit',           -- check health, repair what is fixable
      'auto_list'        -- create the marketplace listing
    )),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  -- Lower runs first. Ingest outranks analysis outranks the audit sweep, so a
  -- fresh upload never waits behind a 50,000-asset re-audit.
  priority smallint not null default 100,
  attempts smallint not null default 0,
  max_attempts smallint not null default 3,
  run_after timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  heartbeat_at timestamptz,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists library_jobs_ready_idx
  on public.library_jobs (priority, run_after, id)
  where status = 'queued';
create index if not exists library_jobs_running_idx
  on public.library_jobs (heartbeat_at)
  where status = 'running';
create index if not exists library_jobs_import_pending_idx
  on public.library_jobs (import_id)
  where status in ('queued', 'running');
create index if not exists library_jobs_owner_idx
  on public.library_jobs (owner_id, created_at desc);
-- One pending job of each kind per asset: re-queueing an analysis that is
-- already waiting is a no-op instead of double work.
create unique index if not exists library_jobs_one_pending_per_asset
  on public.library_jobs (kind, library_asset_id)
  where status in ('queued', 'running') and library_asset_id is not null;

alter table public.library_jobs enable row level security;
-- No policies: the queue is internal.

create or replace function public.enqueue_library_jobs(p_jobs jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer;
begin
  insert into public.library_jobs
    (owner_id, import_id, library_asset_id, kind, payload, priority,
     run_after, max_attempts)
  select
    (j ->> 'owner_id')::uuid,
    nullif(j ->> 'import_id', '')::uuid,
    nullif(j ->> 'library_asset_id', '')::uuid,
    j ->> 'kind',
    coalesce(j -> 'payload', '{}'::jsonb),
    coalesce((j ->> 'priority')::smallint, 100),
    coalesce((j ->> 'run_after')::timestamptz, now()),
    coalesce((j ->> 'max_attempts')::smallint, 3)
  from jsonb_array_elements(p_jobs) as j
  on conflict (kind, library_asset_id)
    where status in ('queued', 'running') and library_asset_id is not null
  do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

create or replace function public.claim_library_jobs(
  p_worker text,
  p_limit integer default 1
)
returns setof public.library_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Jobs whose worker stopped heartbeating go back in the queue, or fail for
  -- good once they have used their attempts.
  update public.library_jobs
  set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
      last_error = 'Worker stopped responding mid-job',
      finished_at = case when attempts >= max_attempts then now() else null end,
      locked_by = null,
      locked_at = null,
      heartbeat_at = null
  where status = 'running'
    and heartbeat_at < now() - interval '10 minutes';

  return query
  update public.library_jobs j
  set status = 'running',
      locked_by = p_worker,
      locked_at = now(),
      heartbeat_at = now(),
      attempts = j.attempts + 1
  where j.id in (
    select q.id
    from public.library_jobs q
    where q.status = 'queued'
      and q.run_after <= now()
    order by q.priority, q.run_after, q.id
    limit greatest(p_limit, 1)
    for update skip locked
  )
  returning j.*;
end;
$$;

-- Counters move from many workers at once, so they are bumped in place rather
-- than read-modify-written by the app.
create or replace function public.bump_library_import(
  p_import_id uuid,
  p_discovered integer default 0,
  p_ingested integer default 0,
  p_duplicate integer default 0,
  p_skipped integer default 0,
  p_failed integer default 0,
  p_bytes bigint default 0
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.library_imports
  set files_discovered = files_discovered + p_discovered,
      files_ingested = files_ingested + p_ingested,
      files_duplicate = files_duplicate + p_duplicate,
      files_skipped = files_skipped + p_skipped,
      files_failed = files_failed + p_failed,
      bytes_ingested = bytes_ingested + p_bytes
  where id = p_import_id;
$$;

-- Called after every ingest job: once nothing for the import is queued or
-- running, the import is done.
create or replace function public.finalize_library_import(p_import_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  pending integer;
  result_status text;
begin
  select count(*) into pending
  from public.library_jobs
  where import_id = p_import_id
    and status in ('queued', 'running');

  if pending > 0 then
    return 'processing';
  end if;

  update public.library_imports
  set status = case
        when files_failed > 0 and files_ingested + files_duplicate = 0 then 'failed'
        when files_failed > 0 then 'completed_with_errors'
        else 'completed'
      end,
      completed_at = now()
  where id = p_import_id
    and status = 'processing'
  returning status into result_status;

  return coalesce(result_status, 'unchanged');
end;
$$;

-- The overview numbers for one owner in a single pass.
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
    'listing_blocked', count(*) filter (where listing_status = 'blocked')
  )
  from public.library_assets
  where owner_id = p_owner;
$$;

-- Near-duplicate images: the oldest other image of this owner whose 64-bit
-- difference hash is within `p_max_distance` bits. Done in SQL so a 100,000
-- image library is compared where the hashes live, not shipped to a worker.
create or replace function public.find_near_duplicate_image(
  p_owner uuid,
  p_asset uuid,
  p_hash text,
  p_max_distance integer default 4
)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
  from public.library_assets a
  where a.owner_id = p_owner
    and a.id <> p_asset
    and a.modality = 'image'
    and a.perceptual_hash ~ '^[0-9a-f]{16}$'
    and p_hash ~ '^[0-9a-f]{16}$'
    and bit_count(('x' || a.perceptual_hash)::bit(64) # ('x' || p_hash)::bit(64)) <= p_max_distance
    and a.created_at <= (select created_at from public.library_assets where id = p_asset)
  order by a.created_at, a.id
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 7. Audit trail
-- ---------------------------------------------------------------------------
--
-- Every problem the audit agent finds, and what it did about it. The audit
-- report dashboard reads this; library_assets.health is the current state.

create table if not exists public.library_audit_events (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  library_asset_id uuid references public.library_assets(id) on delete cascade,
  issue text not null
    check (issue in (
      'unreadable',
      'corrupt',
      'truncated',
      'bad_codec',
      'not_streamable',
      'missing_metadata',
      'missing_thumbnail',
      'duplicate'
    )),
  severity text not null check (severity in ('critical', 'moderate', 'minor')),
  action text not null check (action in ('repaired', 'flagged')),
  detail text,
  repair jsonb,
  created_at timestamptz not null default now()
);

create index if not exists library_audit_events_owner_idx
  on public.library_audit_events (owner_id, created_at desc);
create index if not exists library_audit_events_asset_idx
  on public.library_audit_events (library_asset_id, created_at desc);

alter table public.library_audit_events enable row level security;

drop policy if exists "Owners read their audit trail"
  on public.library_audit_events;
create policy "Owners read their audit trail"
on public.library_audit_events
for select
to authenticated
using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 8. Bring-your-own frontier model
-- ---------------------------------------------------------------------------
--
-- Gemini is the default. An enterprise that connects its own model has the
-- library's classification and scoring run through it instead, on its own
-- key and under its own provider agreement.

create table if not exists public.enterprise_model_connections (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  provider text not null
    check (provider in ('gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible')),
  model text not null,
  -- Azure deployments and OpenAI-compatible gateways only.
  base_url text,
  api_key_encrypted text not null,
  enabled boolean not null default true,
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists enterprise_model_connections_touch
  on public.enterprise_model_connections;
create trigger enterprise_model_connections_touch
before update on public.enterprise_model_connections
for each row execute function public.agency_touch_updated_at();

alter table public.enterprise_model_connections enable row level security;
-- No policies: the encrypted key never leaves the server.

-- ---------------------------------------------------------------------------
-- 9. API keys — how an enterprise's agents reach Kaizora over MCP
-- ---------------------------------------------------------------------------
--
-- Only a SHA-256 of the key is stored. The full key is shown once, when it
-- is created.

create table if not exists public.enterprise_api_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{library:read}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists enterprise_api_keys_owner_idx
  on public.enterprise_api_keys (owner_id, created_at desc);

alter table public.enterprise_api_keys enable row level security;

-- ---------------------------------------------------------------------------
-- 10. Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('agency-library', 'agency-library', false)
on conflict (id) do nothing;

-- Browsers upload straight into the bucket over TUS (resumable), each into
-- their own top-level folder, and only while their agency account is active.
-- Reads go through short-lived signed URLs made by the API, so there is no
-- client select policy.
drop policy if exists "Agency accounts upload into their own library folder"
  on storage.objects;
create policy "Agency accounts upload into their own library folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'agency-library'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (
    select 1
    from public.agency_accounts a
    where a.user_id = auth.uid()
      and a.status = 'active'
  )
);

-- ---------------------------------------------------------------------------
-- 11. Lock the functions down
-- ---------------------------------------------------------------------------
--
-- Supabase grants EXECUTE on new public functions to anon and authenticated,
-- and PostgREST exposes them. These run as the owner and take an owner id as
-- a parameter, so only the service role may call them.

revoke execute on function public.enqueue_library_jobs(jsonb)
  from public, anon, authenticated;
revoke execute on function public.claim_library_jobs(text, integer)
  from public, anon, authenticated;
revoke execute on function public.bump_library_import(uuid, integer, integer, integer, integer, integer, bigint)
  from public, anon, authenticated;
revoke execute on function public.finalize_library_import(uuid)
  from public, anon, authenticated;
revoke execute on function public.agency_library_stats(uuid)
  from public, anon, authenticated;
revoke execute on function public.find_near_duplicate_image(uuid, uuid, text, integer)
  from public, anon, authenticated;

grant execute on function public.enqueue_library_jobs(jsonb) to service_role;
grant execute on function public.claim_library_jobs(text, integer) to service_role;
grant execute on function public.bump_library_import(uuid, integer, integer, integer, integer, integer, bigint) to service_role;
grant execute on function public.finalize_library_import(uuid) to service_role;
grant execute on function public.agency_library_stats(uuid) to service_role;
grant execute on function public.find_near_duplicate_image(uuid, uuid, text, integer) to service_role;

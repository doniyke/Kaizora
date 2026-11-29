-- Enterprise teams and control (build order step 2, Charles 2026-11-27: "Security should be right at
-- the top"): team seats with roles, one activity log of who did what, sign-in policies (two-step
-- sign-in, company SSO), approvals in several steps, and client comments and approvals on review links.
--
-- Depends on: 20261129_enterprise_workspace.sql. Safe to run twice.
-- Rollback: supabase/rollbacks/20261130_enterprise_teams_control_rollback.sql.
--
-- A workspace is an agency account (agency_accounts.user_id, "the owner"). Its people are rows in
-- enterprise_members; the app acts on the owner's data for them, by role. Everything here is read
-- and written by the server only, except that a person may read their own membership rows.

-- ---------------------------------------------------------------------------
-- 1. Workspace policies
-- ---------------------------------------------------------------------------

alter table public.agency_accounts
  add column if not exists seat_limit integer not null default 10,
  add column if not exists require_mfa boolean not null default false,
  add column if not exists sso_required boolean not null default false,
  add column if not exists invite_domains text[] not null default '{}',
  -- The default approval chain; a client can have its own (campaign_brands.approval_steps).
  add column if not exists approval_steps jsonb not null
    default '[{"name": "Internal review", "kind": "team", "roles": ["admin", "reviewer"]}]'::jsonb;

alter table public.agency_accounts drop constraint if exists agency_accounts_seat_limit_check;
alter table public.agency_accounts
  add constraint agency_accounts_seat_limit_check check (seat_limit between 1 and 1000);

alter table public.campaign_brands
  add column if not exists approval_steps jsonb;

-- ---------------------------------------------------------------------------
-- 2. Team seats
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  -- Set when the invite is accepted.
  user_id uuid references public.profiles(id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  role text not null check (role in ('admin', 'producer', 'reviewer', 'viewer')),
  -- null: every client; otherwise only these clients' work (exact names, like API key limits).
  client_names text[] check (client_names is null or cardinality(client_names) between 1 and 20),
  status text not null default 'invited' check (status in ('invited', 'active', 'removed')),
  -- Only a SHA-256 of the invite token is kept.
  invite_token_hash text unique,
  invite_expires_at timestamptz,
  invited_by uuid references public.profiles(id) on delete set null,
  -- 'invite' or 'sso' (joined through the company's SSO).
  joined_via text not null default 'invite' check (joined_via in ('invite', 'sso')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  removed_at timestamptz,
  last_seen_at timestamptz,
  constraint enterprise_members_owner_email_key unique (owner_id, email),
  constraint enterprise_members_not_owner check (user_id is null or user_id <> owner_id)
);

create index if not exists enterprise_members_user_idx
  on public.enterprise_members (user_id)
  where status = 'active';
create index if not exists enterprise_members_owner_idx
  on public.enterprise_members (owner_id, status);

alter table public.enterprise_members enable row level security;

drop policy if exists "People read their own memberships" on public.enterprise_members;
create policy "People read their own memberships"
on public.enterprise_members
for select
to authenticated
using (user_id = auth.uid() and status = 'active');

-- ---------------------------------------------------------------------------
-- 3. The activity log: append only
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_audit_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  -- The person, when there is one; the label says who it was either way
  -- ("ana@studio.com", "API key: Claude desktop", "Client link: Acme brand team", "KAIZORA").
  actor_id uuid,
  actor_label text not null,
  action text not null,
  target_type text,
  target_id text,
  client_name text,
  detail jsonb not null default '{}'::jsonb,
  -- A keyed hash of the address, never the address itself.
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists enterprise_audit_log_owner_idx
  on public.enterprise_audit_log (owner_id, created_at desc);
create index if not exists enterprise_audit_log_owner_actor_idx
  on public.enterprise_audit_log (owner_id, actor_id, created_at desc);
create index if not exists enterprise_audit_log_owner_action_idx
  on public.enterprise_audit_log (owner_id, action, created_at desc);

alter table public.enterprise_audit_log enable row level security;

-- Nobody edits or deletes history, the server included.
create or replace function public.enterprise_audit_log_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'The activity log is append-only.' using errcode = '42501';
end;
$$;

drop trigger if exists enterprise_audit_log_no_update on public.enterprise_audit_log;
create trigger enterprise_audit_log_no_update
before update or delete on public.enterprise_audit_log
for each row execute function public.enterprise_audit_log_append_only();

-- ---------------------------------------------------------------------------
-- 4. Company sign-in (SSO)
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_sso (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  metadata_url text check (metadata_url is null or metadata_url ~ '^https://'),
  -- Supabase Auth's SSO provider id, once it is set up.
  provider_id text,
  status text not null default 'requested' check (status in ('requested', 'active', 'disabled')),
  -- People from the company's domains who sign in with SSO join with this role (null: invite only).
  jit_role text check (jit_role is null or jit_role in ('producer', 'reviewer', 'viewer')),
  requested_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  activated_at timestamptz
);

-- A domain belongs to one workspace.
create table if not exists public.enterprise_sso_domains (
  domain text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  owner_id uuid not null references public.enterprise_sso(owner_id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists enterprise_sso_domains_owner_idx on public.enterprise_sso_domains (owner_id);

alter table public.enterprise_sso enable row level security;
alter table public.enterprise_sso_domains enable row level security;

drop trigger if exists enterprise_sso_touch on public.enterprise_sso;
create trigger enterprise_sso_touch
before update on public.enterprise_sso
for each row execute function public.agency_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Approvals in several steps
-- ---------------------------------------------------------------------------

alter table public.library_assets
  add column if not exists review_status text not null default 'none';
alter table public.library_assets drop constraint if exists library_assets_review_status_check;
alter table public.library_assets
  add constraint library_assets_review_status_check
  check (review_status in ('none', 'in_review', 'changes_requested', 'approved'));
create index if not exists library_assets_owner_review_idx
  on public.library_assets (owner_id, review_status)
  where review_status <> 'none';

create table if not exists public.enterprise_approvals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  client_name text check (client_name is null or char_length(client_name) between 1 and 80),
  campaign_name text check (campaign_name is null or char_length(campaign_name) between 1 and 80),
  title text not null check (char_length(title) between 1 and 160),
  note text check (note is null or char_length(note) <= 2000),
  status text not null default 'in_review'
    check (status in ('in_review', 'changes_requested', 'approved', 'cancelled')),
  -- The chain as it was when the request was made: [{"name","kind":"team"|"client","roles":[...]}]
  steps jsonb not null,
  current_step integer not null default 0 check (current_step >= 0),
  -- The review link the client decides through, made when a client step is reached.
  collection_id uuid references public.library_collections(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_by_label text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_at timestamptz
);

create index if not exists enterprise_approvals_owner_idx
  on public.enterprise_approvals (owner_id, status, updated_at desc);
create index if not exists enterprise_approvals_owner_client_idx
  on public.enterprise_approvals (owner_id, client_name);

drop trigger if exists enterprise_approvals_touch on public.enterprise_approvals;
create trigger enterprise_approvals_touch
before update on public.enterprise_approvals
for each row execute function public.agency_touch_updated_at();

create table if not exists public.enterprise_approval_items (
  approval_id uuid not null references public.enterprise_approvals(id) on delete cascade,
  library_asset_id uuid not null references public.library_assets(id) on delete cascade,
  owner_id uuid not null,
  primary key (approval_id, library_asset_id)
);

create index if not exists enterprise_approval_items_asset_idx
  on public.enterprise_approval_items (library_asset_id);

create table if not exists public.enterprise_approval_events (
  id bigint generated always as identity primary key,
  approval_id uuid not null references public.enterprise_approvals(id) on delete cascade,
  step integer not null,
  decision text not null
    check (decision in ('submitted', 'approved', 'changes_requested', 'comment', 'resubmitted', 'cancelled')),
  actor_id uuid,
  actor_label text not null,
  note text check (note is null or char_length(note) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists enterprise_approval_events_approval_idx
  on public.enterprise_approval_events (approval_id, created_at);

alter table public.enterprise_approvals enable row level security;
alter table public.enterprise_approval_items enable row level security;
alter table public.enterprise_approval_events enable row level security;

-- ---------------------------------------------------------------------------
-- 6. Client comments and approvals on review links
-- ---------------------------------------------------------------------------

alter table public.library_share_links
  add column if not exists allow_feedback boolean not null default false,
  add column if not exists approval_id uuid references public.enterprise_approvals(id) on delete set null;

create table if not exists public.library_share_feedback (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.library_share_links(id) on delete cascade,
  owner_id uuid not null,
  -- null: about the whole set.
  library_asset_id uuid references public.library_assets(id) on delete cascade,
  kind text not null check (kind in ('comment', 'approved', 'changes_requested')),
  name text not null check (char_length(name) between 1 and 80),
  email text check (email is null or char_length(email) <= 254),
  body text check (body is null or char_length(body) <= 2000),
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists library_share_feedback_link_idx
  on public.library_share_feedback (link_id, created_at desc);
create index if not exists library_share_feedback_owner_idx
  on public.library_share_feedback (owner_id, created_at desc);

alter table public.library_share_feedback enable row level security;

-- ---------------------------------------------------------------------------
-- 7. Training progress
-- ---------------------------------------------------------------------------

create table if not exists public.enterprise_training_progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  lesson_key text not null check (char_length(lesson_key) between 1 and 80),
  quiz_score smallint check (quiz_score is null or quiz_score between 0 and 100),
  completed_at timestamptz not null default now(),
  primary key (user_id, owner_id, lesson_key)
);

create index if not exists enterprise_training_progress_owner_idx
  on public.enterprise_training_progress (owner_id, completed_at desc);

alter table public.enterprise_training_progress enable row level security;

-- ---------------------------------------------------------------------------
-- 8. Uploads by the team: into the workspace's folder
-- ---------------------------------------------------------------------------
--
-- Library uploads (agency-library) and Studio references (remix-references) go straight from the
-- browser into the owner's folder. Admins and producers of an active workspace may upload there,
-- the way the owner always could; reads still go through the API's short-lived signed URLs.

drop policy if exists "Workspace editors upload into the workspace library folder" on storage.objects;
create policy "Workspace editors upload into the workspace library folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'agency-library'
  and exists (
    select 1
    from public.enterprise_members m
    join public.agency_accounts a on a.user_id = m.owner_id and a.status = 'active'
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('admin', 'producer')
      and m.client_names is null
      and m.owner_id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists "Workspace editors upload Studio references" on storage.objects;
create policy "Workspace editors upload Studio references"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'remix-references'
  and exists (
    select 1
    from public.enterprise_members m
    join public.agency_accounts a on a.user_id = m.owner_id and a.status = 'active'
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('admin', 'producer')
      and m.client_names is null
      and m.owner_id::text = (storage.foldername(name))[1]
  )
);

-- Check: every table and column exists.
select
  to_regclass('public.enterprise_members') is not null
  and to_regclass('public.enterprise_audit_log') is not null
  and to_regclass('public.enterprise_sso_domains') is not null
  and to_regclass('public.enterprise_approvals') is not null
  and to_regclass('public.library_share_feedback') is not null
  and to_regclass('public.enterprise_training_progress') is not null
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agency_accounts' and column_name = 'require_mfa')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'library_assets' and column_name = 'review_status')
  as ok;

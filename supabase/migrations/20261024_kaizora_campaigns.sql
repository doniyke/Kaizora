-- KAIZORA Campaigns: a brand's campaign from brief to posted content.
--
--   brief agent drafts → brand approves → matching agent shortlists three
--   creators → the brand's and each creator's agents agree a price → brand
--   hires and pays → creator delivers (watermarked previews, format checks)
--   → brand approves the final cut → payment released, originals unlocked,
--   rights recorded, files land in the brand's library → posting agent posts.
--
-- Run once, after 20261020_library_formats_clients.sql. Every statement is
-- idempotent. Everything is written by the API with the service role; no
-- table here has a client policy, because every page reads through the API.

-- ---------------------------------------------------------------------------
-- 1. Brands — whose product a campaign is for
-- ---------------------------------------------------------------------------
--
-- A brand has one (itself); an agency has one per client. The brief agent
-- writes in the brand's voice, and an agency's deliveries are filed in its
-- library under the brand's name as the client.

create table if not exists public.campaign_brands (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  website text,
  industry text,
  -- What they sell and who they are.
  description text,
  -- Who the campaign is trying to reach.
  audience text,
  -- Tone of voice, words to use and avoid.
  voice text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_brands_owner_idx
  on public.campaign_brands (owner_id, name);

drop trigger if exists campaign_brands_touch on public.campaign_brands;
create trigger campaign_brands_touch
before update on public.campaign_brands
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_brands enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Creator campaign profiles — what the matching agent and quotes read
-- ---------------------------------------------------------------------------
--
-- Extra fields on a creator's existing account, not a new account. Rates are
-- per deliverable type, in cents; the creator's agent never quotes below
-- (rate × rights multipliers) × (1 − flexibility).

create table if not exists public.creator_campaign_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  open_to_briefs boolean not null default false,
  kind text not null default 'individual' check (kind in ('individual', 'studio')),
  headline text,
  niches text[] not null default '{}',
  platforms text[] not null default '{}',
  formats text[] not null default '{}',
  -- {"short_video": 30000, "long_video": 90000, "photo": 15000, "audio": 20000}
  rates jsonb not null default '{}'::jsonb,
  minimum_cents integer not null default 0 check (minimum_cents >= 0),
  -- How far below the full price the creator's agent may agree.
  flexibility_percent smallint not null default 10 check (flexibility_percent between 0 and 50),
  -- The creator lets their agent say yes on their behalf, within the rules above.
  agent_can_accept boolean not null default false,
  turnaround_days smallint not null default 7 check (turnaround_days between 1 and 90),
  languages text[] not null default '{}',
  location text,
  -- Marketplace assets the creator pins to their card.
  portfolio_asset_ids uuid[] not null default '{}',
  -- {"instagram": "@name", "tiktok": "@name", "youtube": "@name"}
  social_handles jsonb not null default '{}'::jsonb,
  completed_campaigns integer not null default 0,
  on_time_campaigns integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists creator_campaign_profiles_open_idx
  on public.creator_campaign_profiles (open_to_briefs)
  where open_to_briefs;

drop trigger if exists creator_campaign_profiles_touch on public.creator_campaign_profiles;
create trigger creator_campaign_profiles_touch
before update on public.creator_campaign_profiles
for each row execute function public.agency_touch_updated_at();

alter table public.creator_campaign_profiles enable row level security;

-- ---------------------------------------------------------------------------
-- 3. Campaigns
-- ---------------------------------------------------------------------------

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  brand_id uuid references public.campaign_brands(id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  goal text not null default 'awareness'
    check (goal in ('awareness', 'launch', 'sales', 'engagement', 'evergreen')),
  -- What is being promoted, and anything else the brand told us.
  product text,
  notes text,
  niches text[] not null default '{}',
  platforms text[] not null default '{}',
  -- The plan as entered: [{"format": "instagram_reel", "quantity": 2}]
  deliverable_plan jsonb not null default '[]'::jsonb,
  -- What the brand will spend, KAIZORA's fee included.
  budget_cents integer not null check (budget_cents > 0),
  currency text not null default 'usd',
  due_date date,
  revisions_included smallint not null default 2 check (revisions_included between 0 and 10),
  -- {"usage": "organic|paid|all_media", "term_months": 12 (0 = perpetual),
  --  "territory": "worldwide|us|eu|uk", "exclusivity": "none|exclusive"}
  rights jsonb not null default '{}'::jsonb,
  autopilot boolean not null default false,
  -- {"start_date": "2026-11-10", "time": "17:00", "timezone": "America/New_York", "spacing_hours": 24}
  posting jsonb not null default '{}'::jsonb,
  status text not null default 'drafting_brief'
    check (status in (
      'drafting_brief',    -- the brief agent is writing
      'brief_review',      -- waiting for the brand to approve the brief
      'matching',          -- the matching and quote agents are working
      'choosing',          -- shortlist ready; the brand picks a creator
      'awaiting_creator',  -- the brand picked; the creator has to confirm
      'awaiting_payment',  -- agreed; the brand pays to start production
      'in_production',     -- paid; the creator delivers, the brand reviews
      'delivering',        -- every deliverable approved; payment and files being released
      'delivered',         -- paid out, originals unlocked, rights recorded
      'completed',         -- everything posted, or the brand closed it
      'cancelled'
    )),
  status_detail text,
  -- The brief as drafted by the brief agent and edited by the brand.
  brief jsonb,
  brief_approved_at timestamptz,
  brief_model text,
  creator_id uuid references public.profiles(id) on delete set null,
  quote_id uuid,
  hired_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  -- The library import the deliveries were filed under (agency accounts).
  library_import_id uuid references public.library_imports(id) on delete set null,
  -- Sweep bookkeeping: when the last reminder went out.
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaigns_owner_idx
  on public.campaigns (owner_id, created_at desc);
create index if not exists campaigns_creator_idx
  on public.campaigns (creator_id, created_at desc)
  where creator_id is not null;
create index if not exists campaigns_open_status_idx
  on public.campaigns (status)
  where status not in ('completed', 'cancelled');

drop trigger if exists campaigns_touch on public.campaigns;
create trigger campaigns_touch
before update on public.campaigns
for each row execute function public.agency_touch_updated_at();

alter table public.campaigns enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Quotes — one per shortlisted creator
-- ---------------------------------------------------------------------------
--
-- The prices are worked out in code from the creator's rate card and the
-- brand's budget; the agents only write the messages. `transcript` is the
-- negotiation both sides can read.

create table if not exists public.campaign_quotes (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  rank smallint not null,
  match_score smallint not null check (match_score between 0 and 100),
  match_reasons jsonb not null default '[]'::jsonb,
  match_facts jsonb not null default '{}'::jsonb,
  status text not null default 'negotiating'
    check (status in (
      'negotiating',   -- the agents are working
      'ready',         -- agreed, and the creator lets their agent accept: hire now
      'needs_creator', -- agreed by the agents; the creator has to confirm
      'over_budget',   -- the creator's lowest price is above the budget
      'requested',     -- the brand picked this creator; waiting for them
      'confirmed',     -- the creator said yes; waiting for the brand to pay
      'hired',         -- paid
      'declined',      -- the creator said no
      'expired',       -- the creator didn't answer in time
      'not_chosen',    -- the brand hired someone else
      'withdrawn',     -- the creator stepped back after being hired (refunded)
      'cancelled'      -- the campaign was cancelled
    )),
  -- Creator's full price for this job, the least their agent may agree, and
  -- the most the brand's agent may offer (budget less KAIZORA's fee).
  ask_cents integer not null default 0,
  floor_cents integer not null default 0,
  ceiling_cents integer not null default 0,
  -- What was agreed: the creator's price, KAIZORA's fee, what the brand pays.
  price_cents integer,
  fee_cents integer,
  total_cents integer,
  price_breakdown jsonb not null default '{}'::jsonb,
  -- [{"from": "brand_agent|creator_agent|brand|creator", "text": "...", "amount_cents": 120000, "at": "..."}]
  transcript jsonb not null default '[]'::jsonb,
  negotiated_by_model text,
  requested_at timestamptz,
  responded_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_quotes_campaign_creator_key unique (campaign_id, creator_id)
);

create index if not exists campaign_quotes_creator_idx
  on public.campaign_quotes (creator_id, created_at desc);
create index if not exists campaign_quotes_waiting_idx
  on public.campaign_quotes (expires_at)
  where status = 'requested';

drop trigger if exists campaign_quotes_touch on public.campaign_quotes;
create trigger campaign_quotes_touch
before update on public.campaign_quotes
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_quotes enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'campaigns_quote_id_fkey'
  ) then
    alter table public.campaigns
      add constraint campaigns_quote_id_fkey
      foreign key (quote_id) references public.campaign_quotes(id) on delete set null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Deliverables and the versions the creator submits
-- ---------------------------------------------------------------------------

create table if not exists public.campaign_deliverables (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  position smallint not null,
  title text not null,
  -- A key from lib/campaigns/catalog.ts (instagram_reel, tiktok_video, …).
  format text not null,
  modality text not null check (modality in ('video', 'image', 'audio')),
  platform text,
  aspect text,
  min_seconds integer,
  max_seconds integer,
  notes text,
  status text not null default 'todo'
    check (status in ('todo', 'checking', 'in_review', 'changes_requested', 'approved')),
  revision_count smallint not null default 0,
  approved_submission_id uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_deliverables_position_key unique (campaign_id, position)
);

drop trigger if exists campaign_deliverables_touch on public.campaign_deliverables;
create trigger campaign_deliverables_touch
before update on public.campaign_deliverables
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_deliverables enable row level security;

create table if not exists public.campaign_submissions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  deliverable_id uuid not null references public.campaign_deliverables(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  version smallint not null,
  source text not null check (source in ('upload', 'kaizora_asset')),
  source_asset_id uuid references public.assets(id) on delete set null,
  file_name text not null,
  mime_type text,
  size_bytes bigint not null default 0,
  sha256 text,
  -- The untouched original, in the private campaign-deliveries bucket. The
  -- brand only ever sees the watermarked preview until the payment is released.
  storage_path text not null,
  preview_path text,
  thumbnail_path text,
  width integer,
  height integer,
  duration_seconds numeric(10, 3),
  -- [{"issue": "wrong_aspect", "severity": "minor", "blocking": true, "detail": "…"}]
  checks jsonb not null default '[]'::jsonb,
  status text not null default 'processing'
    check (status in ('processing', 'ready', 'failed', 'superseded')),
  status_detail text,
  -- What the creator said with this version.
  note text,
  review text check (review in ('approved', 'changes_requested', 'agent_changes_requested')),
  review_notes text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_submissions_version_key unique (deliverable_id, version)
);

create index if not exists campaign_submissions_campaign_idx
  on public.campaign_submissions (campaign_id, created_at desc);

drop trigger if exists campaign_submissions_touch on public.campaign_submissions;
create trigger campaign_submissions_touch
before update on public.campaign_submissions
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_submissions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'campaign_deliverables_approved_submission_fkey'
  ) then
    alter table public.campaign_deliverables
      add constraint campaign_deliverables_approved_submission_fkey
      foreign key (approved_submission_id) references public.campaign_submissions(id) on delete set null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Payments — the brand pays KAIZORA; the creator is paid on final approval
-- ---------------------------------------------------------------------------

create table if not exists public.campaign_payments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  quote_id uuid not null references public.campaign_quotes(id) on delete cascade,
  brand_user_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  price_cents integer not null check (price_cents > 0),
  fee_cents integer not null default 0 check (fee_cents >= 0),
  total_cents integer not null check (total_cents > 0),
  currency text not null default 'usd',
  stripe_payment_intent_id text unique,
  stripe_charge_id text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'refunded', 'failed', 'cancelled')),
  paid_at timestamptz,
  -- Held until the brand approves the final cut.
  payout_status text not null default 'held'
    check (payout_status in ('held', 'releasing', 'paid', 'waiting_for_account', 'failed', 'refunded')),
  stripe_transfer_id text,
  payout_error text,
  released_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_payments_campaign_idx
  on public.campaign_payments (campaign_id, created_at desc);
create index if not exists campaign_payments_creator_idx
  on public.campaign_payments (creator_id, created_at desc);
create index if not exists campaign_payments_waiting_idx
  on public.campaign_payments (payout_status)
  where payout_status in ('waiting_for_account', 'failed');

drop trigger if exists campaign_payments_touch on public.campaign_payments;
create trigger campaign_payments_touch
before update on public.campaign_payments
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_payments enable row level security;

-- ---------------------------------------------------------------------------
-- 7. Rights — what the brand may do with each delivered file
-- ---------------------------------------------------------------------------

create table if not exists public.campaign_rights (
  id uuid primary key default gen_random_uuid(),
  record_number text not null unique,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  deliverable_id uuid not null references public.campaign_deliverables(id) on delete cascade,
  submission_id uuid not null unique references public.campaign_submissions(id) on delete cascade,
  brand_user_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  brand_name text,
  usage text not null,
  territory text not null,
  exclusivity text not null,
  -- Null means perpetual.
  term_months smallint,
  starts_at timestamptz not null,
  ends_at timestamptz,
  file_sha256 text,
  -- Where the file was filed in the brand's agency library, if it has one.
  library_asset_id uuid references public.library_assets(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists campaign_rights_campaign_idx
  on public.campaign_rights (campaign_id);
create index if not exists campaign_rights_creator_idx
  on public.campaign_rights (creator_id, created_at desc);

alter table public.campaign_rights enable row level security;

-- ---------------------------------------------------------------------------
-- 8. Storefront agent — campaign work the creator may also sell
-- ---------------------------------------------------------------------------
--
-- Only when the brand's rights are non-exclusive, and only once the agent
-- has checked the file shows no brand marks. Nothing is listed until the
-- creator says so.

create table if not exists public.campaign_storefront_drafts (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  submission_id uuid not null unique references public.campaign_submissions(id) on delete cascade,
  status text not null default 'drafted'
    check (status in ('drafted', 'blocked', 'listed', 'dismissed', 'failed')),
  reason text,
  title text,
  description text,
  tags text[] not null default '{}',
  category text,
  price_cents integer,
  license_slugs text[] not null default '{}',
  intake jsonb,
  listed_asset_id uuid references public.assets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_storefront_drafts_creator_idx
  on public.campaign_storefront_drafts (creator_id, created_at desc);

drop trigger if exists campaign_storefront_drafts_touch on public.campaign_storefront_drafts;
create trigger campaign_storefront_drafts_touch
before update on public.campaign_storefront_drafts
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_storefront_drafts enable row level security;

-- ---------------------------------------------------------------------------
-- 9. Social accounts and posts
-- ---------------------------------------------------------------------------
--
-- Tokens are encrypted by the app (AES-256-GCM, KAIZORA_SECRETS_KEY) before
-- they reach this table, like the storage connectors.

create table if not exists public.social_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube')),
  external_id text not null,
  account_name text not null,
  avatar_url text,
  credentials_encrypted text not null,
  token_expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'error', 'revoked')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_connections_account_key unique (owner_id, platform, external_id)
);

drop trigger if exists social_connections_touch on public.social_connections;
create trigger social_connections_touch
before update on public.social_connections
for each row execute function public.agency_touch_updated_at();

alter table public.social_connections enable row level security;

create table if not exists public.campaign_posts (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  deliverable_id uuid not null references public.campaign_deliverables(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube')),
  -- auto: the posting agent publishes through a connected account.
  -- manual: the brand downloads and posts it; we remind them when it's due.
  method text not null default 'auto' check (method in ('auto', 'manual')),
  connection_id uuid references public.social_connections(id) on delete set null,
  caption text not null default '',
  -- YouTube only.
  title text,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'posting', 'posted', 'failed', 'cancelled')),
  external_id text,
  permalink text,
  -- Set when the platform only allowed a private post (an app still in review).
  visibility_note text,
  error text,
  posted_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_posts_campaign_idx
  on public.campaign_posts (campaign_id, scheduled_for);
create index if not exists campaign_posts_due_idx
  on public.campaign_posts (scheduled_for)
  where status = 'scheduled';

drop trigger if exists campaign_posts_touch on public.campaign_posts;
create trigger campaign_posts_touch
before update on public.campaign_posts
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_posts enable row level security;

-- ---------------------------------------------------------------------------
-- 10. Activity — what both sides see happen, agents included
-- ---------------------------------------------------------------------------

create table if not exists public.campaign_events (
  id bigint generated always as identity primary key,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  actor text not null check (actor in ('brand', 'creator', 'agent', 'system')),
  -- "Brief agent", "Matching agent", the creator's name…
  actor_label text,
  kind text not null,
  message text not null,
  visible_to text not null default 'both' check (visible_to in ('brand', 'creator', 'both')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists campaign_events_campaign_idx
  on public.campaign_events (campaign_id, created_at desc);

alter table public.campaign_events enable row level security;

-- ---------------------------------------------------------------------------
-- 11. The agents run on the library job queue
-- ---------------------------------------------------------------------------
--
-- Same queue, same worker, same every-minute scheduler. Campaign jobs carry
-- the campaign, and a dedupe key so "one pending preview per submission"
-- holds the way "one pending analysis per asset" does.

alter table public.library_jobs
  add column if not exists campaign_id uuid references public.campaigns(id) on delete cascade;
alter table public.library_jobs
  add column if not exists dedupe_key text;

alter table public.library_jobs drop constraint if exists library_jobs_kind_check;
alter table public.library_jobs add constraint library_jobs_kind_check
  check (kind in (
    'ingest_upload',
    'unpack_archive',
    'connector_sync',
    'ingest_remote',
    'analyze',
    'audit',
    'auto_list',
    'campaign_brief',      -- draft the brief
    'campaign_match',      -- shortlist creators, then negotiate with each
    'campaign_preview',    -- watermarked preview and format checks of a submission
    'campaign_release',    -- pay the creator, unlock files, record rights, file in the library
    'campaign_storefront', -- storefront agent: draft a listing the creator may publish
    'campaign_post'        -- publish to a connected social account
  ));

create unique index if not exists library_jobs_one_pending_per_key
  on public.library_jobs (kind, dedupe_key)
  where status in ('queued', 'running') and dedupe_key is not null;
create index if not exists library_jobs_campaign_idx
  on public.library_jobs (campaign_id, created_at desc)
  where campaign_id is not null;

-- Now with campaign_id and dedupe_key, and skipping a duplicate on either
-- unique index instead of naming one.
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
    (owner_id, import_id, library_asset_id, campaign_id, dedupe_key, kind,
     payload, priority, run_after, max_attempts)
  select
    (j ->> 'owner_id')::uuid,
    nullif(j ->> 'import_id', '')::uuid,
    nullif(j ->> 'library_asset_id', '')::uuid,
    nullif(j ->> 'campaign_id', '')::uuid,
    nullif(j ->> 'dedupe_key', ''),
    j ->> 'kind',
    coalesce(j -> 'payload', '{}'::jsonb),
    coalesce((j ->> 'priority')::smallint, 100),
    coalesce((j ->> 'run_after')::timestamptz, now()),
    coalesce((j ->> 'max_attempts')::smallint, 3)
  from jsonb_array_elements(p_jobs) as j
  on conflict do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

revoke execute on function public.enqueue_library_jobs(jsonb)
  from public, anon, authenticated;
grant execute on function public.enqueue_library_jobs(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 12. Storage — originals and watermarked previews
-- ---------------------------------------------------------------------------
--
-- Private. Creators upload through signed upload URLs the API makes; every
-- read is a short-lived signed URL. So no client policies.

insert into storage.buckets (id, name, public)
values ('campaign-deliveries', 'campaign-deliveries', false)
on conflict (id) do nothing;

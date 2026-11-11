-- Kaizora v1.0: brand-to-creator production marketplace (Charles's Feature Update
-- Requirements, §6–19, §39–49). Additive only: new tables, one new private
-- bucket, and two non-destructive changes to remix_projects (a new source
-- value and a link column). Existing data is untouched.
--
-- All writes go through server routes with the service role; RLS lets
-- participants read their own records and blocks everything else.
--
-- Run once on staging first. Safe to re-run.

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. Pre-flight
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.profiles') is null then raise exception 'public.profiles is missing'; end if;
  if to_regclass('public.assets') is null then raise exception 'public.assets is missing'; end if;
  if to_regclass('public.remix_projects') is null then raise exception 'Run the Remix Studio migrations first'; end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Creator and brand profiles (§46, §48)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.creator_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  headline text,
  description text,
  website_url text,
  social_links jsonb not null default '{}'::jsonb,
  categories text[] not null default '{}',        -- e.g. ai_ugc, product_video, fashion
  content_types text[] not null default '{}',     -- image, video, audio, …
  tools text[] not null default '{}',
  capabilities text[] not null default '{}',
  base_price_cents integer check (base_price_cents is null or base_price_cents >= 0),
  min_project_cents integer check (min_project_cents is null or min_project_cents >= 0),
  turnaround_days integer check (turnaround_days is null or turnaround_days > 0),
  licensing_preferences text,
  available boolean not null default true,
  -- Fields the creator confirmed by hand; website imports never overwrite them.
  verified_fields text[] not null default '{}',
  website_imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.brand_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  brand_name text,
  industry text,
  product_categories text[] not null default '{}',
  guidelines text,
  budget_notes text,
  licensing_preferences text,
  social_channels jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Website import (§13): extracted data waits for the creator's review.
create table if not exists public.creator_website_imports (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  url text not null,
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'failed', 'approved', 'rejected')),
  extracted jsonb,
  error text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists creator_website_imports_creator_idx on public.creator_website_imports (creator_id, created_at desc);

-- Portfolio examples used for matching and shown to brands (§12, §46).
create table if not exists public.creator_portfolio_items (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('website', 'asset', 'project', 'manual')),
  title text not null,
  description text,
  category text,
  content_type text,
  external_url text,
  media_url text,
  asset_id uuid references public.assets(id) on delete set null,
  import_id uuid references public.creator_website_imports(id) on delete set null,
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists creator_portfolio_items_creator_idx on public.creator_portfolio_items (creator_id, approved);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Projects and status history (§17, §49)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_projects (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid references public.profiles(id) on delete set null,
  title text not null,
  status text not null default 'brief_submitted'
    check (status in (
      'brief_submitted', 'brief_generated', 'brief_approved', 'matching', 'creators_contacted',
      'creator_selected', 'quote_requested', 'quote_submitted', 'quote_approved', 'production',
      'creator_review', 'brand_review', 'watermarked_approval', 'final_approval',
      'payment_processing', 'completed', 'distributed', 'cancelled')),
  -- What the brand typed and attached (§6).
  intake jsonb not null default '{}'::jsonb,
  budget_min_cents integer check (budget_min_cents is null or budget_min_cents >= 0),
  budget_max_cents integer check (budget_max_cents is null or budget_max_cents >= 0),
  due_date date,
  approved_brief_id uuid,
  accepted_quote_id uuid,
  remix_project_id uuid references public.remix_projects(id) on delete set null,
  payment_status text not null default 'none'
    check (payment_status in ('none', 'pending', 'processing', 'paid', 'failed', 'refunded')),
  rights_status text not null default 'none'
    check (rights_status in ('none', 'pending', 'exclusive_active', 'revoked')),
  distribution_status text not null default 'none'
    check (distribution_status in ('none', 'planned', 'needs_connection', 'published', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists mp_projects_brand_idx on public.mp_projects (brand_id, updated_at desc);
create index if not exists mp_projects_creator_idx on public.mp_projects (creator_id, updated_at desc);

create table if not exists public.mp_status_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists mp_status_events_project_idx on public.mp_status_events (project_id, created_at);

-- Brand files (product images, guidelines, references) — private bucket.
create table if not exists public.mp_project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  uploaded_by uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('reference', 'product', 'brand_guideline', 'logo', 'other')),
  storage_path text not null,
  media_type text,
  name text,
  created_at timestamptz not null default now()
);
create index if not exists mp_project_files_project_idx on public.mp_project_files (project_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Briefs (§7–8): generated options, edits as new versions, one locked brief
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_briefs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  version integer not null default 1,
  option_label text,
  status text not null default 'draft'
    check (status in ('draft', 'approved', 'rejected', 'superseded')),
  content jsonb not null,
  created_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mp_briefs_project_idx on public.mp_briefs (project_id, created_at);
-- Only one approved (locked) brief per project.
create unique index if not exists mp_briefs_one_approved on public.mp_briefs (project_id) where status = 'approved';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Matching (§9–12, §14): ranked candidates with explanations
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_matches (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  rank integer not null,
  score numeric(6, 2) not null,
  breakdown jsonb not null default '{}'::jsonb,
  explanation text not null,
  portfolio jsonb not null default '[]'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed', 'contacted', 'declined', 'selected', 'released')),
  created_at timestamptz not null default now(),
  unique (project_id, creator_id)
);
create index if not exists mp_matches_creator_idx on public.mp_matches (creator_id, status);

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Quotes (§15–16): versioned, never overwritten
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_quotes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  version integer not null default 1,
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'usd',
  delivery_date date,
  revisions integer not null default 1 check (revisions >= 0),
  requirements text,
  notes text,
  licensing_terms text,
  status text not null default 'submitted'
    check (status in ('submitted', 'modification_requested', 'approved', 'rejected', 'superseded', 'expired')),
  response_note text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
create index if not exists mp_quotes_project_idx on public.mp_quotes (project_id, version);

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Project communication (§18)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  sender_role text not null
    check (sender_role in ('brand', 'creator', 'brand_agent', 'creator_agent', 'system')),
  body text not null,
  is_decision boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists mp_messages_project_idx on public.mp_messages (project_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Deliverables, reviews and approvals (§39–42)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_deliverables (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  remix_version_id uuid references public.remix_versions(id) on delete set null,
  media_type text not null check (media_type in ('image', 'video', 'audio')),
  -- Master stays private until payment; brands see the watermarked preview.
  master_path text not null,
  preview_path text,
  label text,
  status text not null default 'submitted'
    check (status in ('submitted', 'changes_requested', 'rejected', 'approved', 'released')),
  created_at timestamptz not null default now()
);
create index if not exists mp_deliverables_project_idx on public.mp_deliverables (project_id, created_at);

create table if not exists public.mp_reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  deliverable_id uuid references public.mp_deliverables(id) on delete set null,
  stage text not null check (stage in ('creator', 'brand', 'final')),
  reviewer_id uuid references public.profiles(id) on delete set null,
  decision text not null check (decision in ('approved', 'changes_requested', 'rejected')),
  note text,
  -- The brand's 1–5 rating at final approval; feeds matching "satisfaction" (§9).
  rating smallint check (rating is null or rating between 1 and 5),
  created_at timestamptz not null default now()
);
create index if not exists mp_reviews_project_idx on public.mp_reviews (project_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Payment state, rights and distribution (§43–45)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.mp_payments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  quote_id uuid references public.mp_quotes(id) on delete set null,
  amount_cents integer not null check (amount_cents > 0),
  platform_fee_cents integer,
  creator_amount_cents integer,
  currency text not null default 'usd',
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'paid', 'failed', 'refunded')),
  stripe_payment_intent_id text unique,
  stripe_transfer_id text,
  error text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists mp_payments_project_idx on public.mp_payments (project_id);

create table if not exists public.mp_rights (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.mp_projects(id) on delete cascade,
  rights_holder_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  deliverable_id uuid references public.mp_deliverables(id) on delete set null,
  license_type text not null default 'exclusive',
  restrictions text,
  usage_rights text,
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  effective_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.mp_distributions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.mp_projects(id) on delete cascade,
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube', 'facebook', 'linkedin', 'x')),
  format text,
  caption text,
  hashtags text[] not null default '{}',
  scheduled_at timestamptz,
  status text not null default 'planned'
    check (status in ('planned', 'needs_connection', 'published', 'failed')),
  external_id text,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists mp_distributions_project_idx on public.mp_distributions (project_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Creator performance (§47), derived from completed work
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.mp_creator_performance
with (security_invoker = true) as
select
  c.user_id as creator_id,
  (select count(*) from public.mp_projects p where p.creator_id = c.user_id and p.status in ('completed', 'distributed')) as completed_projects,
  (select count(*) from public.mp_quotes q where q.creator_id = c.user_id) as quotes_sent,
  (select count(*) from public.mp_quotes q where q.creator_id = c.user_id and q.status = 'approved') as quotes_approved,
  (select count(*) from public.mp_reviews r join public.mp_projects p on p.id = r.project_id
     where p.creator_id = c.user_id and r.stage = 'brand' and r.decision = 'changes_requested') as brand_change_requests,
  (select count(*) from public.mp_reviews r join public.mp_projects p on p.id = r.project_id
     where p.creator_id = c.user_id and r.stage = 'final' and r.decision = 'approved') as final_approvals,
  (select avg(q.amount_cents)::integer from public.mp_quotes q where q.creator_id = c.user_id and q.status = 'approved') as avg_project_cents,
  (select round(avg(r.rating)::numeric, 2) from public.mp_reviews r join public.mp_projects p on p.id = r.project_id
     where p.creator_id = c.user_id and r.rating is not null) as avg_rating,
  (select count(r.rating) from public.mp_reviews r join public.mp_projects p on p.id = r.project_id
     where p.creator_id = c.user_id and r.rating is not null) as rating_count
from public.creator_profiles c;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. Remix Studio link (§19): a remix project can belong to a marketplace project
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.remix_projects drop constraint if exists remix_projects_source_check;
alter table public.remix_projects
  add constraint remix_projects_source_check check (source in ('library', 'decision_layer', 'upload', 'marketplace'));
alter table public.remix_projects
  add column if not exists mp_project_id uuid references public.mp_projects(id) on delete set null;
create index if not exists remix_projects_mp_project_idx on public.remix_projects (mp_project_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 11. Private bucket for brand files, previews and delivered masters
-- ─────────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public)
values ('mp-project-files', 'mp-project-files', false)
on conflict (id) do nothing;

-- ─────────────────────────────────────────────────────────────────────────────
-- 12. Row level security: participants may read; all writes via the server
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.mp_is_participant(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.mp_projects p
    where p.id = p_project
      and (p.brand_id = auth.uid() or p.creator_id = auth.uid()
           or exists (select 1 from public.mp_matches m
                      where m.project_id = p.id and m.creator_id = auth.uid()
                        and m.status in ('contacted', 'selected')))
  );
$$;
revoke execute on function public.mp_is_participant(uuid) from public;
grant execute on function public.mp_is_participant(uuid) to authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['creator_profiles', 'brand_profiles', 'creator_website_imports', 'creator_portfolio_items',
                           'mp_projects', 'mp_status_events', 'mp_project_files', 'mp_briefs', 'mp_matches', 'mp_quotes',
                           'mp_messages', 'mp_deliverables', 'mp_reviews', 'mp_payments', 'mp_rights', 'mp_distributions']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists creator_profiles_read on public.creator_profiles;
create policy creator_profiles_read on public.creator_profiles for select to authenticated using (true);
drop policy if exists brand_profiles_own on public.brand_profiles;
create policy brand_profiles_own on public.brand_profiles for select to authenticated using (user_id = auth.uid());
drop policy if exists creator_imports_own on public.creator_website_imports;
create policy creator_imports_own on public.creator_website_imports for select to authenticated using (creator_id = auth.uid());
drop policy if exists portfolio_read on public.creator_portfolio_items;
create policy portfolio_read on public.creator_portfolio_items for select to authenticated using (approved or creator_id = auth.uid());

drop policy if exists mp_projects_participant on public.mp_projects;
create policy mp_projects_participant on public.mp_projects for select to authenticated using (public.mp_is_participant(id));

do $$
declare t text;
begin
  foreach t in array array['mp_status_events', 'mp_project_files', 'mp_briefs', 'mp_matches', 'mp_quotes',
                           'mp_messages', 'mp_deliverables', 'mp_reviews', 'mp_payments', 'mp_rights', 'mp_distributions']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_participant', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.mp_is_participant(project_id))', t || '_participant', t);
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Verify: one row, ok = true
-- ─────────────────────────────────────────────────────────────────────────────
select (
  to_regclass('public.mp_projects') is not null
  and to_regclass('public.mp_briefs') is not null
  and to_regclass('public.mp_quotes') is not null
  and to_regclass('public.mp_deliverables') is not null
  and to_regclass('public.creator_profiles') is not null
  and to_regclass('public.mp_creator_performance') is not null
  and exists (select 1 from storage.buckets where id = 'mp-project-files')
  and exists (select 1 from information_schema.columns where table_name = 'remix_projects' and column_name = 'mp_project_id')
) as ok;

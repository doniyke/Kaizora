-- ============================================================================
-- KAIZORA REMIX STUDIO — complete Supabase setup (run once, in this order)
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Every statement is idempotent: safe to re-run if something stops halfway.
-- Contains, in order:
--   1. 20261027_remix_credit_reservations.sql
--   2. 20261028_remix_outputs_bucket.sql
--   3. 20261029_remix_projects.sql
-- ============================================================================


-- ############################################################################
-- ## 0. PRE-FLIGHT — stops here (nothing changed) if something required is missing
-- ############################################################################
do $$
declare
  missing text := '';
  t text;
begin
  foreach t in array array['profiles','assets','user_credits','credit_transactions',
                           'credit_action_costs','platform_settings','license_types','remix_relations']
  loop
    if to_regclass('public.' || t) is null then
      missing := missing || ' ' || t;
    end if;
  end loop;
  if missing <> '' then
    raise exception 'Remix setup stopped: missing table(s):%. Run the earlier app migrations first.', missing;
  end if;

  if to_regprocedure('public.kaizora_signup_welcome_credits_expiry_days()') is null then
    raise notice 'Note: welcome-credits migrations not found. Refunds of bonus credits will fail until they are applied.';
  end if;

  -- credit_transactions.type must accept 'deduction' and 'refund'.
  if exists (
    select 1 from pg_constraint c
    join pg_class r on r.oid = c.conrelid
    where r.relname = 'credit_transactions' and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%type%'
      and pg_get_constraintdef(c.oid) not ilike '%refund%'
  ) then
    raise exception 'Remix setup stopped: credit_transactions has a CHECK on "type" that does not allow ''refund''. Add ''refund'' to it first.';
  end if;
end;
$$;

-- ############################################################################
-- ## 20261027_remix_credit_reservations.sql
-- ############################################################################

-- Remix credit reservations: atomic reserve → settle | refund
--
-- Remix generation used to check the balance, run the (slow, paid) provider
-- call, then deduct with a separate read-then-write. Two concurrent requests
-- could both pass the check, and a failed deduction was ignored, so the
-- generation was free.
--
-- Now credits are taken up front in one locked transaction (reserve), then
-- either kept (settle) when a result is delivered or returned to the exact
-- buckets they came from (refund) when the generation fails.
--
-- Bucket order matches lib/creditBuckets.ts applyCreditSpend(): bonus first
-- (expires), then subscription (refills), then purchased (keeps). Expired
-- bonus credits are treated as 0, as getCreditBuckets() does.
--
-- Run once. Safe to re-run: every statement is idempotent.

create table if not exists public.remix_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  amount integer not null check (amount > 0),
  bonus_debit integer not null default 0 check (bonus_debit >= 0),
  subscription_debit integer not null default 0 check (subscription_debit >= 0),
  purchased_debit integer not null default 0 check (purchased_debit >= 0),
  status text not null default 'reserved'
    check (status in ('reserved', 'settled', 'refunded')),
  description text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint remix_credit_reservations_debits_add_up
    check (bonus_debit + subscription_debit + purchased_debit = amount)
);

create index if not exists remix_credit_reservations_user_idx
  on public.remix_credit_reservations (user_id, created_at desc);

-- Reservations still open after a crash are easy to find and refund.
create index if not exists remix_credit_reservations_open_idx
  on public.remix_credit_reservations (created_at)
  where status = 'reserved';

-- Server-only table: RLS on, no policies, so only the service role reads it.
alter table public.remix_credit_reservations enable row level security;

-- ---------------------------------------------------------------------------
-- reserve
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_reserve_remix_credits(
  p_user_id uuid,
  p_amount integer,
  p_action text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.user_credits%rowtype;
  v_bonus integer;
  v_subscription integer;
  v_purchased integer;
  v_total integer;
  v_bonus_debit integer;
  v_subscription_debit integer;
  v_purchased_debit integer;
  v_reservation_id uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Reservation amount must be positive';
  end if;

  -- Row lock: concurrent reservations for the same user queue here, so the
  -- balance check and the debit cannot interleave.
  select * into v_row
  from public.user_credits
  where user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'balance', 0, 'required', p_amount);
  end if;

  v_bonus := case
    when coalesce(v_row.bonus_credits, 0) > 0
      and (v_row.bonus_expires_at is null or v_row.bonus_expires_at >= now())
    then v_row.bonus_credits
    else 0
  end;
  v_subscription := greatest(0, coalesce(v_row.subscription_credits, 0));
  v_purchased := greatest(0, coalesce(v_row.purchased_credits, 0));
  v_total := v_bonus + v_subscription + v_purchased;

  if v_total < p_amount then
    return jsonb_build_object('ok', false, 'balance', v_total, 'required', p_amount);
  end if;

  v_bonus_debit := least(v_bonus, p_amount);
  v_subscription_debit := least(v_subscription, p_amount - v_bonus_debit);
  v_purchased_debit := p_amount - v_bonus_debit - v_subscription_debit;

  -- `balance` is recomputed from the buckets by the user_credits_sync_balance
  -- trigger. bonus_expires_at is cleared with the last bonus credit, as
  -- buildCreditUpdate() does.
  update public.user_credits
  set bonus_credits = v_bonus - v_bonus_debit,
      bonus_expires_at = case
        when v_bonus - v_bonus_debit > 0 then v_row.bonus_expires_at
        else null
      end,
      subscription_credits = v_subscription - v_subscription_debit,
      purchased_credits = v_purchased - v_purchased_debit,
      total_spent = coalesce(v_row.total_spent, 0) + p_amount,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.remix_credit_reservations (
    user_id, action, amount, bonus_debit, subscription_debit, purchased_debit, description
  )
  values (
    p_user_id, p_action, p_amount, v_bonus_debit, v_subscription_debit, v_purchased_debit, p_description
  )
  returning id into v_reservation_id;

  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (p_user_id, p_amount, 'deduction', p_action, coalesce(p_description, 'Used ' || p_action));

  return jsonb_build_object(
    'ok', true,
    'reservation_id', v_reservation_id,
    'remaining', v_total - p_amount
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- settle (keep the credits)
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_settle_remix_credits(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.remix_credit_reservations
  set status = 'settled', resolved_at = now()
  where id = p_reservation_id and status = 'reserved';
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated = 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- refund (return credits to the buckets they came from)
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_refund_remix_credits(
  p_reservation_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.remix_credit_reservations%rowtype;
begin
  -- Only an open reservation can be refunded, and only once.
  select * into v_res
  from public.remix_credit_reservations
  where id = p_reservation_id and status = 'reserved'
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  update public.user_credits
  set bonus_credits = coalesce(bonus_credits, 0) + v_res.bonus_debit,
      subscription_credits = coalesce(subscription_credits, 0) + v_res.subscription_debit,
      purchased_credits = coalesce(purchased_credits, 0) + v_res.purchased_debit,
      total_spent = greatest(0, coalesce(total_spent, 0) - v_res.amount),
      updated_at = now()
  where user_id = v_res.user_id;

  -- A refunded bonus keeps its original deadline. If it was cleared when the
  -- last bonus credit was spent, put back the deadline of the user's welcome
  -- grant so the returned credits still expire.
  if v_res.bonus_debit > 0 then
    update public.user_credits uc
    set bonus_expires_at = coalesce(
      uc.bonus_expires_at,
      (
        select t.created_at
          + make_interval(days => public.kaizora_signup_welcome_credits_expiry_days())
        from public.credit_transactions t
        where t.user_id = v_res.user_id and t.action = 'signup_bonus'
        order by t.created_at desc
        limit 1
      )
    )
    where uc.user_id = v_res.user_id;
  end if;

  update public.remix_credit_reservations
  set status = 'refunded', resolved_at = now()
  where id = p_reservation_id;

  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (
    v_res.user_id,
    v_res.amount,
    'refund',
    v_res.action,
    'Refund: ' || coalesce(p_reason, 'generation failed')
  );

  return jsonb_build_object('ok', true, 'refunded', v_res.amount);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lock down: server (service_role) only, never callable from the browser.
-- Supabase grants EXECUTE on new public functions to anon/authenticated by
-- default and exposes them over /rest/v1/rpc — see the welcome-credits
-- lockdown migration for the same reasoning.
-- ---------------------------------------------------------------------------
revoke execute on function public.kaizora_reserve_remix_credits(uuid, integer, text, text)
  from public, anon, authenticated;
revoke execute on function public.kaizora_settle_remix_credits(uuid)
  from public, anon, authenticated;
revoke execute on function public.kaizora_refund_remix_credits(uuid, text)
  from public, anon, authenticated;

grant execute on function public.kaizora_reserve_remix_credits(uuid, integer, text, text)
  to service_role;
grant execute on function public.kaizora_settle_remix_credits(uuid) to service_role;
grant execute on function public.kaizora_refund_remix_credits(uuid, text) to service_role;


-- ############################################################################
-- ## 20261028_remix_outputs_bucket.sql
-- ############################################################################

-- Remix outputs bucket
--
-- Generated remix results are stored here (one folder per user) instead of
-- being passed around as provider URLs or base64 blobs. Provider links expire
-- and base64 bloated sessionStorage and assets.remix_data.
--
-- Private: the server uploads with the service role and hands the browser
-- short-lived signed URLs, so no client policies are needed. Saving a remix
-- copies the file into the `assets` bucket.
--
-- Run once. Safe to re-run.

insert into storage.buckets (id, name, public)
values ('remix-outputs', 'remix-outputs', false)
on conflict (id) do nothing;


-- ############################################################################
-- ## 20261029_remix_projects.sql
-- ############################################################################

-- Remix Studio: projects, references, blueprints, jobs, versions
--
-- The reference-driven remix engine (Phase 2). A project holds references
-- (with analysed "DNA"), each generation is a job created from a validated
-- blueprint, and every result becomes a version that can be compared,
-- refined (child version) or saved to the library.
--
-- Access: owners can READ their own rows (the studio and live job progress
-- use this); every WRITE goes through server routes with the service role.
-- Job steps (providers, models, costs) are internal and have no policy.
--
-- Depends on: 20261027_remix_credit_reservations.sql (reservations).
-- Run once. Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.remix_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'Untitled remix',
  source text not null default 'upload'
    check (source in ('library', 'decision_layer', 'upload')),
  source_asset_id uuid references public.assets(id) on delete set null,
  -- Pre-fill from a Decision Layer hand-off (its first prompt and remix plan).
  initial_instruction text,
  initial_plan text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.remix_references (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.remix_projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  -- Where the file lives. Library assets point at the `assets` bucket; new
  -- uploads live in the private `remix-references` bucket.
  storage_bucket text not null,
  storage_path text not null,
  source_asset_id uuid references public.assets(id) on delete set null,
  media_type text not null check (media_type in ('image', 'video', 'audio')),
  role text not null default 'other'
    check (role in ('character', 'product', 'clothing', 'environment', 'style',
                    'motion', 'music', 'voice', 'other')),
  -- owned: the creator's own asset · licensed: bought with remix rights ·
  -- external: uploaded from elsewhere (needs a rights confirmation).
  ownership text not null check (ownership in ('owned', 'licensed', 'external')),
  rights_confirmed boolean not null default false,
  rights_confirmed_at timestamptz,
  dna jsonb,
  dna_status text not null default 'pending'
    check (dna_status in ('pending', 'analyzing', 'ready', 'failed')),
  dna_error text,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint remix_references_external_needs_confirmation
    check (ownership <> 'external' or rights_confirmed)
);

create table if not exists public.remix_blueprints (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.remix_projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  parent_blueprint_id uuid references public.remix_blueprints(id) on delete set null,
  -- Validated against the blueprint schema on the server before insert.
  blueprint jsonb not null,
  estimated_credits integer not null default 0 check (estimated_credits >= 0),
  -- The retry/billing rules in force when the estimate was made.
  billing_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.remix_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.remix_projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  blueprint_id uuid not null references public.remix_blueprints(id) on delete restrict,
  parent_version_id uuid,
  -- Same request twice (double click, retry after a network error) maps to
  -- the same job instead of a second charge.
  idempotency_key text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'checking', 'correcting',
                      'done', 'failed', 'cancelled')),
  -- What the creator sees; never a fake percentage.
  status_detail text,
  attempts smallint not null default 0,
  max_attempts smallint not null default 3,
  auto_retries_used smallint not null default 0,
  credit_reservation_id uuid references public.remix_credit_reservations(id) on delete set null,
  reserved_credits integer not null default 0,
  charged_credits integer not null default 0,
  run_after timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  heartbeat_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint remix_jobs_idempotency unique (owner_id, idempotency_key)
);

create table if not exists public.remix_job_steps (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.remix_jobs(id) on delete cascade,
  kind text not null
    check (kind in ('generate', 'store', 'validate', 'correct')),
  attempt smallint not null default 1,
  provider text,
  model text,
  input jsonb,
  output jsonb,
  cost_usd numeric(10, 4),
  status text not null default 'running'
    check (status in ('running', 'done', 'failed', 'skipped')),
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.remix_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.remix_projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  parent_version_id uuid references public.remix_versions(id) on delete set null,
  job_id uuid references public.remix_jobs(id) on delete set null,
  blueprint_id uuid references public.remix_blueprints(id) on delete set null,
  media_type text not null check (media_type in ('image', 'video', 'audio')),
  -- File in the private `remix-outputs` bucket.
  output_path text not null,
  -- Per locked element: method used and result, or "not evaluated".
  validation jsonb not null default '{}'::jsonb,
  label text,
  saved_asset_id uuid references public.assets(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.remix_jobs
  drop constraint if exists remix_jobs_parent_version_fk;
alter table public.remix_jobs
  add constraint remix_jobs_parent_version_fk
  foreign key (parent_version_id) references public.remix_versions(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

create index if not exists remix_projects_owner_idx
  on public.remix_projects (owner_id, updated_at desc);
create index if not exists remix_references_project_idx
  on public.remix_references (project_id, position);
create index if not exists remix_blueprints_project_idx
  on public.remix_blueprints (project_id, created_at desc);
create index if not exists remix_jobs_project_idx
  on public.remix_jobs (project_id, created_at desc);
create index if not exists remix_jobs_ready_idx
  on public.remix_jobs (run_after, created_at)
  where status = 'queued';
create index if not exists remix_jobs_running_idx
  on public.remix_jobs (heartbeat_at)
  where status in ('running', 'checking', 'correcting');
create index if not exists remix_job_steps_job_idx
  on public.remix_job_steps (job_id, started_at);
create index if not exists remix_versions_project_idx
  on public.remix_versions (project_id, created_at desc);

create or replace function public.remix_touch_project()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists remix_projects_touch on public.remix_projects;
create trigger remix_projects_touch
  before update on public.remix_projects
  for each row execute function public.remix_touch_project();

-- ---------------------------------------------------------------------------
-- 3. Row level security: owners read their own rows; writes are server-only
-- ---------------------------------------------------------------------------

alter table public.remix_projects enable row level security;
alter table public.remix_references enable row level security;
alter table public.remix_blueprints enable row level security;
alter table public.remix_jobs enable row level security;
alter table public.remix_job_steps enable row level security;
alter table public.remix_versions enable row level security;

drop policy if exists "Owners read their remix projects" on public.remix_projects;
create policy "Owners read their remix projects" on public.remix_projects
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists "Owners read their remix references" on public.remix_references;
create policy "Owners read their remix references" on public.remix_references
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists "Owners read their remix blueprints" on public.remix_blueprints;
create policy "Owners read their remix blueprints" on public.remix_blueprints
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists "Owners read their remix jobs" on public.remix_jobs;
create policy "Owners read their remix jobs" on public.remix_jobs
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists "Owners read their remix versions" on public.remix_versions;
create policy "Owners read their remix versions" on public.remix_versions
  for select to authenticated using (owner_id = auth.uid());

-- remix_job_steps: no policy (internal: providers, models, costs).

-- ---------------------------------------------------------------------------
-- 4. Job queue (same design as claim_library_jobs)
-- ---------------------------------------------------------------------------

create or replace function public.claim_remix_jobs(
  p_worker text,
  p_limit integer default 1
)
returns setof public.remix_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Jobs whose worker stopped heartbeating go back in the queue, or fail for
  -- good once they have used their attempts.
  update public.remix_jobs
  set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
      status_detail = case when attempts >= max_attempts
        then 'Generation stopped responding' else 'Retrying' end,
      error = 'Worker stopped responding mid-job',
      finished_at = case when attempts >= max_attempts then now() else null end,
      locked_by = null,
      locked_at = null,
      heartbeat_at = null
  where status in ('running', 'checking', 'correcting')
    and heartbeat_at < now() - interval '10 minutes';

  return query
  update public.remix_jobs j
  set status = 'running',
      status_detail = 'Starting',
      locked_by = p_worker,
      locked_at = now(),
      heartbeat_at = now(),
      attempts = j.attempts + 1
  where j.id in (
    select q.id
    from public.remix_jobs q
    where q.status = 'queued'
      and q.run_after <= now()
    order by q.run_after, q.created_at
    limit greatest(p_limit, 1)
    for update skip locked
  )
  returning j.*;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Partial settle: keep part of a reservation, refund the rest
-- ---------------------------------------------------------------------------
-- Used when a job reserved for automatic retries it did not need. The unused
-- part goes back in reverse spend order (purchased, then subscription, then
-- bonus), so what is kept is what was spent first.

create or replace function public.kaizora_settle_remix_credits_partial(
  p_reservation_id uuid,
  p_keep integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.remix_credit_reservations%rowtype;
  v_return integer;
  v_purchased_back integer;
  v_subscription_back integer;
  v_bonus_back integer;
begin
  select * into v_res
  from public.remix_credit_reservations
  where id = p_reservation_id and status = 'reserved'
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if p_keep is null or p_keep < 0 or p_keep > v_res.amount then
    raise exception 'Keep amount must be between 0 and the reserved amount';
  end if;

  v_return := v_res.amount - p_keep;
  v_purchased_back := least(v_res.purchased_debit, v_return);
  v_subscription_back := least(v_res.subscription_debit, v_return - v_purchased_back);
  v_bonus_back := v_return - v_purchased_back - v_subscription_back;

  if v_return > 0 then
    update public.user_credits
    set purchased_credits = coalesce(purchased_credits, 0) + v_purchased_back,
        subscription_credits = coalesce(subscription_credits, 0) + v_subscription_back,
        bonus_credits = coalesce(bonus_credits, 0) + v_bonus_back,
        total_spent = greatest(0, coalesce(total_spent, 0) - v_return),
        updated_at = now()
    where user_id = v_res.user_id;

    insert into public.credit_transactions (user_id, amount, type, action, description)
    values (v_res.user_id, v_return, 'refund', v_res.action,
            'Refund: unused automatic-retry credits');
  end if;

  update public.remix_credit_reservations
  set status = 'settled',
      amount = p_keep,
      purchased_debit = purchased_debit - v_purchased_back,
      subscription_debit = subscription_debit - v_subscription_back,
      bonus_debit = bonus_debit - v_bonus_back,
      resolved_at = now()
  where id = p_reservation_id;

  return jsonb_build_object('ok', true, 'kept', p_keep, 'refunded', v_return);
end;
$$;

-- A fully refunded "keep 0" leaves amount 0, which the original check forbids.
alter table public.remix_credit_reservations
  drop constraint if exists remix_credit_reservations_amount_check;
alter table public.remix_credit_reservations
  add constraint remix_credit_reservations_amount_check check (amount >= 0);

-- ---------------------------------------------------------------------------
-- 6. Reference uploads: private bucket, users write only their own folder
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('remix-references', 'remix-references', false)
on conflict (id) do nothing;

drop policy if exists "Users upload remix references into their own folder"
  on storage.objects;
create policy "Users upload remix references into their own folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'remix-references'
  and (storage.foldername(name))[1] = auth.uid()::text
);
-- Reads go through short-lived signed URLs from the API: no select policy.

-- ---------------------------------------------------------------------------
-- 7. Automatic-retry billing: superadmin-editable defaults
-- ---------------------------------------------------------------------------
-- remix_retry_billing_mode:
--   reserve_refund — reserve base × (1 + max retries), refund what is unused
--   free           — charge base once; retries cost the creator nothing
--   per_attempt    — charge each retry at remix_retry_cost_percent of base
-- remix_max_auto_retries: 0–5. remix_retry_cost_percent: 0–100.

insert into public.platform_settings (key, value_text)
values ('remix_retry_billing_mode', 'reserve_refund')
on conflict (key) do nothing;
insert into public.platform_settings (key, value_number)
values ('remix_max_auto_retries', 2)
on conflict (key) do nothing;
insert into public.platform_settings (key, value_number)
values ('remix_retry_cost_percent', 100)
on conflict (key) do nothing;

-- Project remix prices per output resolution. Superadmin edits these rows on
-- Credits & Usage like every other action cost. 4K starts at double (the
-- provider charges double); 2K starts equal to 1K (no separate provider price).
insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_image_2k', 'remix_image_2k', 20, 'Remix Project — Image (2K)', 'Image', 9),
  ('remix_image_4k', 'remix_image_4k', 40, 'Remix Project — Image (4K)', 'Image', 10)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 8. Live job progress over Supabase Realtime (RLS still applies)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'remix_jobs'
     ) then
    alter publication supabase_realtime add table public.remix_jobs;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Lock the functions down: service role only
-- ---------------------------------------------------------------------------

revoke execute on function public.claim_remix_jobs(text, integer)
  from public, anon, authenticated;
revoke execute on function public.kaizora_settle_remix_credits_partial(uuid, integer)
  from public, anon, authenticated;

grant execute on function public.claim_remix_jobs(text, integer) to service_role;
grant execute on function public.kaizora_settle_remix_credits_partial(uuid, integer)
  to service_role;


-- ############################################################################
-- ## 4. VERIFY — the result grid should show ok = true on every row
-- ############################################################################
select item, ok from (
  select 'table remix_credit_reservations' as item, to_regclass('public.remix_credit_reservations') is not null as ok
  union all select 'table remix_projects',   to_regclass('public.remix_projects') is not null
  union all select 'table remix_references', to_regclass('public.remix_references') is not null
  union all select 'table remix_blueprints', to_regclass('public.remix_blueprints') is not null
  union all select 'table remix_jobs',       to_regclass('public.remix_jobs') is not null
  union all select 'table remix_job_steps',  to_regclass('public.remix_job_steps') is not null
  union all select 'table remix_versions',   to_regclass('public.remix_versions') is not null
  union all select 'fn reserve credits',  to_regprocedure('public.kaizora_reserve_remix_credits(uuid,integer,text,text)') is not null
  union all select 'fn settle credits',   to_regprocedure('public.kaizora_settle_remix_credits(uuid)') is not null
  union all select 'fn partial settle',   to_regprocedure('public.kaizora_settle_remix_credits_partial(uuid,integer)') is not null
  union all select 'fn refund credits',   to_regprocedure('public.kaizora_refund_remix_credits(uuid,text)') is not null
  union all select 'fn claim jobs',       to_regprocedure('public.claim_remix_jobs(text,integer)') is not null
  union all select 'bucket remix-outputs',    exists (select 1 from storage.buckets where id = 'remix-outputs')
  union all select 'bucket remix-references', exists (select 1 from storage.buckets where id = 'remix-references')
  union all select 'price remix_image_2k', exists (select 1 from public.credit_action_costs where id = 'remix_image_2k')
  union all select 'price remix_image_4k', exists (select 1 from public.credit_action_costs where id = 'remix_image_4k')
  union all select 'retry billing settings', (select count(*) = 3 from public.platform_settings
      where key in ('remix_retry_billing_mode','remix_max_auto_retries','remix_retry_cost_percent'))
  union all select 'realtime on remix_jobs', exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and tablename = 'remix_jobs')
) checks;

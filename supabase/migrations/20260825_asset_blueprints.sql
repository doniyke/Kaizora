-- Asset Blueprints
--
-- A blueprint is the "how it was made" companion to a marketplace listing:
-- the ordered steps a creator followed, and/or a project file they can hand
-- over. It hangs off exactly one asset or one bundle.
--
-- Creators choose how it is sold:
--   access_mode = 'included'  the blueprint unlocks with the asset/bundle
--   access_mode = 'paid'      the blueprint is its own line item at price_cents
--
-- Step bodies are the paid part, so `blueprint_steps` is deliberately readable
-- only by its creator under RLS. Buyers reach steps through
-- `/api/blueprints/[id]`, which resolves entitlement with the service role.

create table if not exists public.blueprints (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  asset_id uuid references public.assets(id) on delete cascade,
  bundle_id uuid references public.bundles(id) on delete cascade,

  title text not null,
  summary text,

  access_mode text not null default 'included'
    check (access_mode in ('included', 'paid')),
  price_cents integer not null default 0 check (price_cents >= 0),

  difficulty text check (difficulty in ('beginner', 'intermediate', 'advanced')),
  estimated_minutes integer check (estimated_minutes is null or estimated_minutes > 0),
  tools text[],

  -- Optional whole-blueprint file (project files, a PDF walkthrough, a .zip).
  -- A blueprint may be steps only, file only, or both — see the
  -- blueprints_has_content trigger below.
  file_path text,
  file_name text,
  file_size bigint,

  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Exactly one parent.
  constraint blueprints_single_parent check (
    (asset_id is not null and bundle_id is null)
    or (asset_id is null and bundle_id is not null)
  ),
  -- A paid blueprint needs a price; an included one must not carry one.
  constraint blueprints_price_matches_mode check (
    (access_mode = 'paid' and price_cents > 0)
    or (access_mode = 'included' and price_cents = 0)
  )
);

-- One blueprint per listing, so a card never has to pick between two.
create unique index if not exists blueprints_asset_id_key
  on public.blueprints (asset_id) where asset_id is not null;

create unique index if not exists blueprints_bundle_id_key
  on public.blueprints (bundle_id) where bundle_id is not null;

create index if not exists blueprints_creator_id_idx
  on public.blueprints (creator_id);

create table if not exists public.blueprint_steps (
  id uuid primary key default gen_random_uuid(),
  blueprint_id uuid not null references public.blueprints(id) on delete cascade,
  position integer not null default 0,

  title text not null,
  body text,
  -- The prompt is the step's most valuable line for AI-made work, so it gets
  -- its own column instead of being buried in the body.
  prompt_text text,
  tool_name text,

  attachment_path text,
  attachment_name text,
  attachment_type text,

  created_at timestamptz not null default now()
);

create index if not exists blueprint_steps_blueprint_id_position_idx
  on public.blueprint_steps (blueprint_id, position);

create table if not exists public.blueprint_purchases (
  id uuid primary key default gen_random_uuid(),
  blueprint_id uuid not null references public.blueprints(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid references public.profiles(id) on delete set null,
  price_cents integer not null default 0 check (price_cents >= 0),
  stripe_payment_intent_id text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed')),
  purchased_at timestamptz,
  created_at timestamptz not null default now(),

  unique (blueprint_id, buyer_id)
);

create index if not exists blueprint_purchases_buyer_id_idx
  on public.blueprint_purchases (buyer_id);

create index if not exists blueprint_purchases_payment_intent_idx
  on public.blueprint_purchases (stripe_payment_intent_id);

-- ── An empty blueprint is not a blueprint ──────────────────────────────────
-- Publishing requires at least one step or an attached file. Enforced as a
-- trigger rather than a check constraint because the step count lives in
-- another table.
create or replace function public.blueprints_require_content()
returns trigger
language plpgsql
as $$
begin
  if new.is_published
     and new.file_path is null
     and not exists (
       select 1 from public.blueprint_steps s where s.blueprint_id = new.id
     )
  then
    raise exception 'A published blueprint needs at least one step or an attached file';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists blueprints_require_content_trigger on public.blueprints;
create trigger blueprints_require_content_trigger
before insert or update on public.blueprints
for each row execute function public.blueprints_require_content();

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.blueprints enable row level security;
alter table public.blueprint_steps enable row level security;
alter table public.blueprint_purchases enable row level security;

-- Blueprint headers are public for published rows: the marketplace card badge
-- and the locked teaser both read them straight from the client. They carry no
-- step content.
drop policy if exists "Published blueprints are readable" on public.blueprints;
create policy "Published blueprints are readable"
on public.blueprints
for select
to anon, authenticated
using (is_published or creator_id = auth.uid());

drop policy if exists "Creators manage their own blueprints" on public.blueprints;
create policy "Creators manage their own blueprints"
on public.blueprints
for all
to authenticated
using (creator_id = auth.uid())
with check (creator_id = auth.uid());

-- Steps are the product. Only the creator sees them through the anon key;
-- buyers get them from the API after an entitlement check.
drop policy if exists "Creators manage their own blueprint steps" on public.blueprint_steps;
create policy "Creators manage their own blueprint steps"
on public.blueprint_steps
for all
to authenticated
using (
  exists (
    select 1 from public.blueprints b
    where b.id = blueprint_steps.blueprint_id and b.creator_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.blueprints b
    where b.id = blueprint_steps.blueprint_id and b.creator_id = auth.uid()
  )
);

drop policy if exists "Buyers read their own blueprint purchases" on public.blueprint_purchases;
create policy "Buyers read their own blueprint purchases"
on public.blueprint_purchases
for select
to authenticated
using (buyer_id = auth.uid() or seller_id = auth.uid());

-- ── A published blueprint can't be emptied out from under its badge ─────────
-- The publish check above only runs on `blueprints`, so deleting every step
-- directly would leave a listing advertising a blueprint with nothing in it.
-- Unpublishing is the honest outcome: the creator can republish once there's
-- content again.
create or replace function public.blueprint_steps_keep_parent_honest()
returns trigger
language plpgsql
as $$
begin
  update public.blueprints b
  set is_published = false
  where b.id = old.blueprint_id
    and b.is_published
    and b.file_path is null
    and not exists (
      select 1 from public.blueprint_steps s where s.blueprint_id = b.id
    );

  return null;
end;
$$;

drop trigger if exists blueprint_steps_keep_parent_honest_trigger on public.blueprint_steps;
create trigger blueprint_steps_keep_parent_honest_trigger
after delete on public.blueprint_steps
for each row execute function public.blueprint_steps_keep_parent_honest();

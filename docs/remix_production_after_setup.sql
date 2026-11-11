-- Remix Studio: PRODUCTION changes made after supabase/remix_studio_setup.sql.
-- Run AFTER remix_studio_setup.sql (all 18 rows ok = true), in one go, in the
-- Supabase SQL Editor of the production project. Every part is safe to run twice.
-- Each part ends with its own check; every check must show ok = true.
-- Already applied on staging (2026-10-28) except part 5 (stems price).
-- NOT included on purpose: 20261103_marketplace_projects.sql (marketplace is parked).

-- ============================================================================
-- Part: 20261030_remix_output_retention.sql
-- ============================================================================
-- Remix output retention
--
-- Generated results live in the private `remix-outputs` bucket. Files that
-- are not a SAVED version (unsaved versions, discarded retry attempts, old
-- classic-studio results) are removed after the retention window
-- (platform_settings.remix_output_retention_days, default 30, minimum 7).
-- The worker deletes the files through the Storage API and the unsaved
-- version rows; this function only finds them.
--
-- Depends on: remix_studio_setup.sql. Run once. Safe to re-run.

create index if not exists remix_versions_output_path_idx
  on public.remix_versions (output_path);

insert into public.platform_settings (key, value_number)
values ('remix_output_retention_days', 30)
on conflict (key) do nothing;

create or replace function public.remix_expired_outputs(
  p_retention_days integer,
  p_limit integer default 200
)
returns table (path text, version_id uuid)
language sql
stable
security definer
set search_path = public, storage
as $$
  select o.name as path, v.id as version_id
  from storage.objects o
  left join public.remix_versions v on v.output_path = o.name
  where o.bucket_id = 'remix-outputs'
    and o.created_at < now() - make_interval(days => greatest(7, p_retention_days))
    and (v.id is null or v.saved_asset_id is null)
  order by o.created_at
  limit greatest(1, least(p_limit, 1000));
$$;

revoke execute on function public.remix_expired_outputs(integer, integer)
  from public, anon, authenticated;
grant execute on function public.remix_expired_outputs(integer, integer) to service_role;

-- Verify: should return one row with ok = true.
select (to_regprocedure('public.remix_expired_outputs(integer,integer)') is not null
        and exists (select 1 from public.platform_settings where key = 'remix_output_retention_days')) as ok;

-- ============================================================================
-- Part: 20261031_remix_video.sql
-- ============================================================================
-- Remix Studio: video remixes
--
-- 1. Video references store their measured length (the video model needs
--    reference videos to add up to 2–15 seconds).
-- 2. Prices for project video remixes: fixed tiers of 5 / 10 / 15 seconds for
--    each resolution. Superadmin edits them on Credits & Usage like every
--    other action cost.
--
-- Depends on: remix_studio_setup.sql. Run once. Safe to re-run.

alter table public.remix_references
  add column if not exists duration_seconds numeric(6, 2)
    check (duration_seconds is null or duration_seconds > 0);

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_5s',   'remix_project_video_480p_5s',   20,  'Remix Project — Video 480p (5s)',   'Video', 11),
  ('remix_project_video_480p_10s',  'remix_project_video_480p_10s',  35,  'Remix Project — Video 480p (10s)',  'Video', 12),
  ('remix_project_video_480p_15s',  'remix_project_video_480p_15s',  50,  'Remix Project — Video 480p (15s)',  'Video', 13),
  ('remix_project_video_720p_5s',   'remix_project_video_720p_5s',   30,  'Remix Project — Video 720p (5s)',   'Video', 14),
  ('remix_project_video_720p_10s',  'remix_project_video_720p_10s',  50,  'Remix Project — Video 720p (10s)',  'Video', 15),
  ('remix_project_video_720p_15s',  'remix_project_video_720p_15s',  70,  'Remix Project — Video 720p (15s)',  'Video', 16),
  ('remix_project_video_1080p_5s',  'remix_project_video_1080p_5s',  60,  'Remix Project — Video 1080p (5s)',  'Video', 17),
  ('remix_project_video_1080p_10s', 'remix_project_video_1080p_10s', 100, 'Remix Project — Video 1080p (10s)', 'Video', 18),
  ('remix_project_video_1080p_15s', 'remix_project_video_1080p_15s', 140, 'Remix Project — Video 1080p (15s)', 'Video', 19)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'remix_references' and column_name = 'duration_seconds')
  and (select count(*) = 9 from public.credit_action_costs where id like 'remix_project_video_%')
) as ok;

-- ============================================================================
-- Part: 20261101_remix_audio.sql
-- ============================================================================
-- Remix Studio: audio remixes
--
-- 1. Voice references record who consented: the uploader's own voice
--    ('self') or the speaker's written consent ('written_consent').
--    A reference can only have the "voice" role with one of these.
-- 2. Price for project audio remixes: one flat rate that superadmin edits on
--    Credits & Usage (default 10 credits).
--
-- Depends on: remix_studio_setup.sql and 20261031_remix_video.sql (length column).
-- Run once. Safe to re-run.

alter table public.remix_references
  add column if not exists voice_consent text
    check (voice_consent is null or voice_consent in ('self', 'written_consent'));

alter table public.remix_references
  drop constraint if exists remix_references_voice_needs_consent;
alter table public.remix_references
  add constraint remix_references_voice_needs_consent
  check (role <> 'voice' or (media_type = 'audio' and voice_consent is not null));

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_audio', 'remix_project_audio', 10, 'Remix Project — Audio', 'Music', 20)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'remix_references' and column_name = 'voice_consent')
  and exists (select 1 from public.credit_action_costs where id = 'remix_project_audio')
) as ok;

-- ============================================================================
-- Part: 20261102_remix_listing_block.sql
-- ============================================================================
-- Remix Studio: a saved remix marked "not listable" can never go public.
--
-- Remix Canvas saves a version as a private asset with
-- remix_data.listingBlocked = true when its references don't allow resale
-- (2+ Commercial obligations, or external / Decision Layer uploads). The API
-- routes already refuse to publish such assets; this rule closes every other
-- path (direct updates, admin tools, future code):
--   1. an asset with listingBlocked = true cannot be made public;
--   2. once set, only the service role can clear listingBlocked.
--
-- Depends on: public.assets (is_public boolean, remix_data jsonb).
-- Run once. Safe to re-run.

create or replace function public.enforce_remix_listing_block()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  was_blocked boolean := tg_op = 'UPDATE' and coalesce(old.remix_data -> 'listingBlocked' = 'true'::jsonb, false);
  is_blocked boolean := coalesce(new.remix_data -> 'listingBlocked' = 'true'::jsonb, false);
begin
  -- Only the service role (server code) may lift a block; anyone else keeps it.
  if was_blocked and not is_blocked and coalesce(auth.role(), '') <> 'service_role' then
    new.remix_data := jsonb_set(coalesce(new.remix_data, '{}'::jsonb), '{listingBlocked}', 'true'::jsonb)
      || jsonb_build_object('listingBlockReasons', old.remix_data -> 'listingBlockReasons');
    is_blocked := true;
  end if;

  if is_blocked and coalesce(new.is_public, false) then
    raise exception 'listing_blocked: this remix can''t be listed on the marketplace'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists assets_enforce_remix_listing_block on public.assets;
create trigger assets_enforce_remix_listing_block
  before insert or update of is_public, remix_data on public.assets
  for each row execute function public.enforce_remix_listing_block();

-- Verify: ok = true, and blocked_but_public should be 0
-- (any row counted there was made public before this rule existed).
select
  exists (select 1 from pg_trigger where tgname = 'assets_enforce_remix_listing_block') as ok,
  (select count(*) from public.assets
    where remix_data -> 'listingBlocked' = 'true'::jsonb and is_public) as blocked_but_public;

-- ============================================================================
-- Part 5: stems price (Remix → Split into stems), superadmin-editable
-- ============================================================================
insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_stems', 'remix_project_stems', 0, 'Remix Project — Stems', 'Music', 21)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_stems') as ok;

-- ============================================================================
-- Part 6: Decision Layer suggested listing price on remix projects (20261105)
-- ============================================================================
-- Remix Studio: keep the Decision Layer's suggested listing price on a remix
-- project (Master Prompt §2C: preserve the hand-off's pricing context without
-- changing its meaning). Additive and safe to run twice. Not a credit charge.
-- The app works without it; the price is then just not kept.

alter table public.remix_projects
  add column if not exists decision_layer_pricing jsonb;

comment on column public.remix_projects.decision_layer_pricing is
  'Decision Layer hand-off pricing context: {suggested_price, honest_low} in USD. A suggestion for listing, never a credit charge.';

-- Verify: should return one row with ok = true.
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'decision_layer_pricing'
) as ok;

-- ============================================================================
-- Part 7: upscale price rows (20261106)
-- ============================================================================
-- Remix Studio: price rows for upscaling a result (superadmin edits them).
-- They start at 0 credits (free): the superadmin sets the prices. Video prices are per started 5 seconds of the clip.
-- Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_upscale_video_standard', 'remix_project_upscale_video_standard', 0,
   'Remix Project — Video upscale, Standard (per 5 s)', 'Video', 22),
  ('remix_project_upscale_video_premium', 'remix_project_upscale_video_premium', 0,
   'Remix Project — Video upscale, Premium (per 5 s)', 'Video', 23),
  ('remix_project_upscale_image', 'remix_project_upscale_image', 0,
   'Remix Project — Image upscale', 'Image', 24)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (select count(*) from public.credit_action_costs
        where id in ('remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image')) = 3 as ok;

-- ============================================================================
-- Part 8: saved characters and products (20261107)
-- ============================================================================
-- Remix Studio: saved characters and products ("cast"). A creator saves a
-- person, product or style once (1-5 photos, e.g. several angles, with their
-- analysis) and adds it to any later project in one click. Rights and consent
-- stay what they were when the files were first added; Library assets are
-- re-checked for remix rights every time they are used. Additive; safe to run twice.

create table if not exists public.remix_saved_subjects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  kind text not null
    check (kind in ('character', 'product', 'clothing', 'environment', 'style', 'other')),
  -- [{storage_bucket, storage_path, source_asset_id, ownership, dna}], 1-5 images,
  -- validated on the server (lib/remix/savedSubjectRules.ts).
  files jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists remix_saved_subjects_owner_idx
  on public.remix_saved_subjects (owner_id, updated_at desc);

alter table public.remix_saved_subjects enable row level security;

drop policy if exists "Owners read their saved subjects" on public.remix_saved_subjects;
create policy "Owners read their saved subjects" on public.remix_saved_subjects
  for select to authenticated using (owner_id = auth.uid());
-- No insert/update/delete policies: writes go through the server only.

-- Verify: should return one row with ok = true.
select (
  to_regclass('public.remix_saved_subjects') is not null
  and exists (select 1 from pg_policies where tablename = 'remix_saved_subjects')
) as ok;

-- ============================================================================
-- Part 9: captions price row (20261108)
-- ============================================================================
-- Remix Studio: price row for captions on a video result (transcription and,
-- optionally, burned-in captions). Starts at 0 credits (free): the superadmin
-- sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_captions', 'remix_project_captions', 0, 'Remix Project — Captions', 'Video', 25)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_captions') as ok;

-- ============================================================================
-- Part 10: voice cleanup price row (20261109)
-- ============================================================================
-- Remix Studio: price row for voice cleanup (AI voice isolation of an audio
-- result or reference). Starts at 0 credits (free): the superadmin sets the
-- price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_voice_cleanup', 'remix_project_voice_cleanup', 0, 'Remix Project — Voice cleanup', 'Music', 26)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_voice_cleanup') as ok;

-- ============================================================================
-- Part 11: sound separation price row (20261110)
-- ============================================================================
-- Remix Studio: price row for sound-effect separation (AI separation of a
-- named sound from an audio result or reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_sfx_separation', 'remix_project_sfx_separation', 0, 'Remix Project — Sound separation', 'Music', 27)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_sfx_separation') as ok;

-- ============================================================================
-- Part 12: dubbing price row (20261111)
-- ============================================================================
-- Remix Studio: price row for dubbing (AI translation of the speech in an
-- audio/video result or reference, with voice consent). Starts at 0 credits
-- (free): the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_dubbing', 'remix_project_dubbing', 0, 'Remix Project — Dubbing', 'Music', 28)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_dubbing') as ok;

-- ============================================================================
-- Part 13: narration price row (20261112)
-- ============================================================================
-- Remix Studio: price row for narration (a script read by an AI stock voice,
-- added to the project as an audio reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_narration', 'remix_project_narration', 0, 'Remix Project — Narration', 'Music', 29)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_narration') as ok;

-- ============================================================================
-- Part 14: Remix assistant price row (20261113)
-- ============================================================================
-- Remix Studio: price row for one Remix assistant message (Gemini, with the
-- project's images attached). Starts at 0 credits (free): the superadmin sets
-- the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_agent_chat', 'remix_project_agent_chat', 0, 'Remix Project — Assistant message', 'Image', 30)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_agent_chat') as ok;

-- ============================================================================
-- Part 15: API keys limited to clients (20261114)
-- ============================================================================
-- Agency API keys limited to some clients (§23 agents document: access
-- "scoped by workspace, client, and permitted action"), and the client a
-- Remix project belongs to. Run after 20261020_library_formats_clients.sql
-- and 20261029_remix_projects.sql. Safe to run twice.
--
--   enterprise_api_keys.client_names: null = every client (all existing keys
--     stay as they are); otherwise 1-20 exact client names from the library.
--   remix_projects.client_name: set when an agent with a client-limited key
--     creates a project. Projects without one are outside every client limit.

alter table public.enterprise_api_keys
  add column if not exists client_names text[];

alter table public.enterprise_api_keys
  drop constraint if exists enterprise_api_keys_client_names_check;
alter table public.enterprise_api_keys
  add constraint enterprise_api_keys_client_names_check
  check (client_names is null or cardinality(client_names) between 1 and 20);

alter table public.remix_projects
  add column if not exists client_name text;

alter table public.remix_projects
  drop constraint if exists remix_projects_client_name_check;
alter table public.remix_projects
  add constraint remix_projects_client_name_check
  check (client_name is null or char_length(client_name) between 1 and 80);

create index if not exists remix_projects_owner_client_idx
  on public.remix_projects (owner_id, client_name);

-- Check: both columns exist.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enterprise_api_keys' and column_name = 'client_names')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'client_name')
  as ok;

-- ============================================================================
-- Part 16: long video price rows (20261115)
-- ============================================================================
-- Remix Studio: price rows for long videos (20, 25 and 30 seconds; Seedance 2.5
-- only). They start at 0, and for these rows 0 means "NOT OFFERED YET", not
-- free: the studio greys the lengths out and refuses them until the superadmin
-- sets a price in Credits & Usage. Safe to run twice; never overwrites a price.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_20s',  'remix_project_video_480p_20s',  0, 'Remix Project — Video 480p (20s) · 0 = not offered',  'Video', 31),
  ('remix_project_video_480p_25s',  'remix_project_video_480p_25s',  0, 'Remix Project — Video 480p (25s) · 0 = not offered',  'Video', 32),
  ('remix_project_video_480p_30s',  'remix_project_video_480p_30s',  0, 'Remix Project — Video 480p (30s) · 0 = not offered',  'Video', 33),
  ('remix_project_video_720p_20s',  'remix_project_video_720p_20s',  0, 'Remix Project — Video 720p (20s) · 0 = not offered',  'Video', 34),
  ('remix_project_video_720p_25s',  'remix_project_video_720p_25s',  0, 'Remix Project — Video 720p (25s) · 0 = not offered',  'Video', 35),
  ('remix_project_video_720p_30s',  'remix_project_video_720p_30s',  0, 'Remix Project — Video 720p (30s) · 0 = not offered',  'Video', 36),
  ('remix_project_video_1080p_20s', 'remix_project_video_1080p_20s', 0, 'Remix Project — Video 1080p (20s) · 0 = not offered', 'Video', 37),
  ('remix_project_video_1080p_25s', 'remix_project_video_1080p_25s', 0, 'Remix Project — Video 1080p (25s) · 0 = not offered', 'Video', 38),
  ('remix_project_video_1080p_30s', 'remix_project_video_1080p_30s', 0, 'Remix Project — Video 1080p (30s) · 0 = not offered', 'Video', 39)
on conflict (id) do nothing;

-- Check: should list 9 rows.
select id, credits from public.credit_action_costs where id like 'remix_project_video_%p_%0s' and id ~ '_(20|25|30)s$' order by sort_order;

-- Part 17: Kaizora Agent memory (20261116)
-- ============================================================================
-- Kaizora Agent memory: every piece of work the agent starts, and how it came
-- out (fidelity score, kept or not). The agent reads its recent rows for the
-- creator before planning, so it reuses what worked and avoids what didn't.
-- Written by the server only; each creator can read their own rows.

create table if not exists public.remix_agent_memory (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.remix_projects(id) on delete set null,
  job_id uuid references public.remix_jobs(id) on delete set null,
  version_id uuid,
  -- What the creator asked, and how the agent set it up.
  request text not null default '',
  settings jsonb not null default '{}'::jsonb,
  -- How it came out: started → done / weak / failed; fidelity 0–100 when rated; kept when saved.
  outcome text not null default 'started' check (outcome in ('started', 'done', 'weak', 'failed')),
  fidelity smallint check (fidelity between 0 and 100),
  model text,
  kept boolean not null default false,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists remix_agent_memory_owner_recent on public.remix_agent_memory (owner_id, created_at desc);
create index if not exists remix_agent_memory_job on public.remix_agent_memory (job_id);

alter table public.remix_agent_memory enable row level security;

drop policy if exists "remix_agent_memory_owner_read" on public.remix_agent_memory;
create policy "remix_agent_memory_owner_read" on public.remix_agent_memory
  for select using (auth.uid() = owner_id);

-- Check: ok = true.
select to_regclass('public.remix_agent_memory') is not null as ok;

-- ════════════════════════════════════════════════════════════
-- Part 18: Budget / Standard quality prices (20261117)
-- ════════════════════════════════════════════════════════════
-- Remix Studio: price rows for the Budget and Standard quality choices
-- (Charles 2026-11-07: "the user doesn't have a way to switch between premium
-- and budget friendly generations"). Premium keeps the existing rows.
--   Budget video   = Seedance 2.0 at 480p   (key ..._budget)
--   Standard video = Seedance 2.0 at the chosen size (key ..._standard)
--   Budget image   = Nano Banana 2.1        (key ..._budget)
-- Videos over 15 s are always Premium (only Seedance 2.5 makes them).
-- Rows start at 0 (free) until the superadmin sets a price in Credits & Usage.
-- Safe to run twice; never overwrites a price.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_5s_budget', 'remix_project_video_480p_5s_budget', 0, 'Remix Project — Video Budget 480p (5s) · 0 = free until priced', 'Video', 40),
  ('remix_project_video_480p_10s_budget', 'remix_project_video_480p_10s_budget', 0, 'Remix Project — Video Budget 480p (10s) · 0 = free until priced', 'Video', 41),
  ('remix_project_video_480p_15s_budget', 'remix_project_video_480p_15s_budget', 0, 'Remix Project — Video Budget 480p (15s) · 0 = free until priced', 'Video', 42),
  ('remix_project_video_480p_5s_standard', 'remix_project_video_480p_5s_standard', 0, 'Remix Project — Video Standard 480p (5s) · 0 = free until priced', 'Video', 43),
  ('remix_project_video_480p_10s_standard', 'remix_project_video_480p_10s_standard', 0, 'Remix Project — Video Standard 480p (10s) · 0 = free until priced', 'Video', 44),
  ('remix_project_video_480p_15s_standard', 'remix_project_video_480p_15s_standard', 0, 'Remix Project — Video Standard 480p (15s) · 0 = free until priced', 'Video', 45),
  ('remix_project_video_720p_5s_standard', 'remix_project_video_720p_5s_standard', 0, 'Remix Project — Video Standard 720p (5s) · 0 = free until priced', 'Video', 46),
  ('remix_project_video_720p_10s_standard', 'remix_project_video_720p_10s_standard', 0, 'Remix Project — Video Standard 720p (10s) · 0 = free until priced', 'Video', 47),
  ('remix_project_video_720p_15s_standard', 'remix_project_video_720p_15s_standard', 0, 'Remix Project — Video Standard 720p (15s) · 0 = free until priced', 'Video', 48),
  ('remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_5s_standard', 0, 'Remix Project — Video Standard 1080p (5s) · 0 = free until priced', 'Video', 49),
  ('remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_10s_standard', 0, 'Remix Project — Video Standard 1080p (10s) · 0 = free until priced', 'Video', 50),
  ('remix_project_video_1080p_15s_standard', 'remix_project_video_1080p_15s_standard', 0, 'Remix Project — Video Standard 1080p (15s) · 0 = free until priced', 'Video', 51),
  ('remix_image_budget', 'remix_image_budget', 0, 'Remix Project — Image Budget 1K · 0 = free until priced', 'Image', 52),
  ('remix_image_2k_budget', 'remix_image_2k_budget', 0, 'Remix Project — Image Budget 2K · 0 = free until priced', 'Image', 53),
  ('remix_image_4k_budget', 'remix_image_4k_budget', 0, 'Remix Project — Image Budget 4K · 0 = free until priced', 'Image', 54)
on conflict (id) do nothing;

-- Check: should list 15 rows.
select id, credits from public.credit_action_costs where id like 'remix_%_budget' or id like 'remix_%_standard' order by sort_order;

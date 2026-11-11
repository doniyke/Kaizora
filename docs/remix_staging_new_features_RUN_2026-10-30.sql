-- Remix Studio: everything new since the last run (upscaling prices, saved cast,
-- captions, voice cleanup, sound separation, dubbing, narration). Run once on staging.
-- Every part is safe to run again: nothing is duplicated, no data is removed,
-- and existing prices set by the superadmin are not changed. New prices start at 0.

-- ============================================================================
-- 20261106_remix_upscale_prices
-- ============================================================================
-- Remix Studio: price rows for upscaling a result (superadmin edits them).
-- They start at 0 credits (free): the superadmin sets the prices in Credits &
-- Usage. Video prices are per started 5 seconds of the clip.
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


-- ============================================================================
-- 20261107_remix_saved_subjects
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

select (
  to_regclass('public.remix_saved_subjects') is not null
  and exists (select 1 from pg_policies where tablename = 'remix_saved_subjects')
) as ok;

-- ============================================================================
-- 20261108_remix_captions_price
-- ============================================================================
-- Remix Studio: price row for captions on a video result (transcription and,
-- optionally, burned-in captions). Starts at 0 credits (free): the superadmin
-- sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_captions', 'remix_project_captions', 0, 'Remix Project — Captions', 'Video', 25)
on conflict (id) do nothing;


-- ============================================================================
-- 20261109_remix_voice_cleanup_price
-- ============================================================================
-- Remix Studio: price row for voice cleanup (AI voice isolation of an audio
-- result or reference). Starts at 0 credits (free): the superadmin sets the
-- price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_voice_cleanup', 'remix_project_voice_cleanup', 0, 'Remix Project — Voice cleanup', 'Music', 26)
on conflict (id) do nothing;


-- ============================================================================
-- 20261110_remix_sfx_price
-- ============================================================================
-- Remix Studio: price row for sound-effect separation (AI separation of a
-- named sound from an audio result or reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_sfx_separation', 'remix_project_sfx_separation', 0, 'Remix Project — Sound separation', 'Music', 27)
on conflict (id) do nothing;


-- ============================================================================
-- 20261111_remix_dubbing_price
-- ============================================================================
-- Remix Studio: price row for dubbing (AI translation of the speech in an
-- audio/video result or reference, with voice consent). Starts at 0 credits
-- (free): the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_dubbing', 'remix_project_dubbing', 0, 'Remix Project — Dubbing', 'Music', 28)
on conflict (id) do nothing;


-- ============================================================================
-- 20261112_remix_narration_price
-- ============================================================================
-- Remix Studio: price row for narration (a script read by an AI stock voice,
-- added to the project as an audio reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_narration', 'remix_project_narration', 0, 'Remix Project — Narration', 'Music', 29)
on conflict (id) do nothing;


-- ============================================================================
-- Check: every line should say ok = true.
-- ============================================================================
select 'saved cast table' as item, to_regclass('public.remix_saved_subjects') is not null as ok
union all
select id, true from public.credit_action_costs
where id in ('remix_project_captions', 'remix_project_voice_cleanup', 'remix_project_sfx_separation', 'remix_project_dubbing', 'remix_project_narration')
   or id like 'remix_project_upscale_%'
order by 1;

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

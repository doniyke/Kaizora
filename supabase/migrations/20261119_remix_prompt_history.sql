-- Prompt history for the Remix Studio (Charles 2026-11-14: "some type of prompt history where the
-- prompts get a short label and we can revisit them"). Every prompt a creator sends to the agent, or
-- uses with the studio's own Generate button, is kept with a short label they can rename. The same
-- prompt again is counted, not stored twice.
--
-- Run after 20261029_remix_projects.sql. Additive only; safe to run twice.
-- Undo: supabase/rollbacks/20261119_remix_prompt_history_rollback.sql

create table if not exists public.remix_prompt_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  -- The project it was last used in (kept when the project is deleted, so the prompt stays).
  project_id uuid references public.remix_projects(id) on delete set null,
  prompt text not null check (char_length(prompt) between 1 and 8000),
  -- sha256 of the prompt with spaces collapsed and lower-cased: one row per prompt per creator.
  prompt_hash text not null check (char_length(prompt_hash) = 64),
  label text not null check (char_length(label) between 1 and 80),
  label_edited boolean not null default false,
  source text not null default 'agent' check (source in ('agent', 'manual')),
  use_count integer not null default 1 check (use_count >= 1),
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create unique index if not exists remix_prompt_history_owner_hash on public.remix_prompt_history (owner_id, prompt_hash);
create index if not exists remix_prompt_history_owner_recent on public.remix_prompt_history (owner_id, last_used_at desc);

-- Server routes only (service role), like the other Remix tables.
alter table public.remix_prompt_history enable row level security;

select to_regclass('public.remix_prompt_history') is not null as ok;

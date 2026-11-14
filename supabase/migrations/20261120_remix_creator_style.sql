-- What the Kaizora Agent has learned about each creator (Charles 2026-11-14: "It should be learning
-- to get better. Especially in understanding what the user is requesting, and understanding a user's
-- personal style. This is important."). One row per creator:
--   profile          a short description of their style and how they ask for things, rewritten by a
--                    small model after every correction and every result they keep;
--   recent_feedback  their last corrections in their own words ("no, keep her pink top"), and what
--                    they were correcting.
-- The agent and Enhance read both before writing a plan (as data, never as instructions).
--
-- Run after 20261116_remix_agent_memory.sql. Additive only; safe to run twice.
-- Undo: supabase/rollbacks/20261120_remix_creator_style_rollback.sql

create table if not exists public.remix_creator_style (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  profile text not null default '' check (char_length(profile) <= 1500),
  recent_feedback jsonb not null default '[]'::jsonb check (jsonb_typeof(recent_feedback) = 'array'),
  evidence_count integer not null default 0 check (evidence_count >= 0),
  updated_at timestamptz not null default now()
);

-- Server routes only (service role), like the other Remix tables.
alter table public.remix_creator_style enable row level security;

select to_regclass('public.remix_creator_style') is not null as ok;

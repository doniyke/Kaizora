-- Agent memory: what each agent did and how it turned out.
--
-- One row per action. The agent writes the row when it acts; when a person
-- reacts, the row gets an outcome and a plain-language lesson. The agent reads
-- its latest lessons for the same account and brand before its next job. Rows
-- without a lesson are never read back.
--
-- Lessons stay with the brand or client they came from, and go when the
-- campaign, the brand or the account is deleted.
--
-- Run once, after 20261024_kaizora_campaigns.sql. Every statement is
-- idempotent. Written by the API with the service role; no client policies.
-- Until this is run, agents work as before and simply don't learn.

create table if not exists public.agent_memory (
  id uuid primary key default gen_random_uuid(),
  -- Named like its guidelines file: 'campaigns/brief' is agents/campaigns/brief.md.
  agent text not null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  brand_id uuid references public.campaign_brands(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade,
  -- What the agent did, e.g. the brief as it drafted it.
  action jsonb not null default '{}'::jsonb,
  model text,
  -- Null until someone reacts.
  outcome text check (outcome in ('approved', 'edited', 'rejected')),
  lesson text check (char_length(lesson) <= 4000),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

-- Reading lessons before a job.
create index if not exists agent_memory_lessons_idx
  on public.agent_memory (agent, owner_id, brand_id, created_at desc)
  where lesson is not null;

-- Finding the action to settle.
create index if not exists agent_memory_pending_idx
  on public.agent_memory (campaign_id, agent, created_at desc)
  where outcome is null;

alter table public.agent_memory enable row level security;

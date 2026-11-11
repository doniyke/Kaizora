-- Kaizora Agent memory: every piece of work the agent starts, and how it came
-- out (fidelity score, kept or not). The agent reads its recent rows for the
-- creator before planning, so it reuses what worked and avoids what didn't.
-- Written by the server only; each creator can read their own rows.
-- Safe to run twice.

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

-- Check: should return 0 rows on a fresh install.
select count(*) as rows from public.remix_agent_memory;

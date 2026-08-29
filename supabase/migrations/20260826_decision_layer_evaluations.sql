-- Decision Layer evaluation history
--
-- Until now a Decision Layer evaluation lived only in the browser tab that
-- produced it (`sessionStorage["kz_dl_session"]`), so closing the tab lost it.
-- This table is the permanent record: every completed evaluation, kept for as
-- long as the account exists. There is deliberately no retention window and no
-- expiry job — creators compare against work they scored months ago, and a
-- cut-off would quietly delete the baseline they are measuring progress from.
--
-- The row carries two layers:
--   * flat overview columns — what the history list shows without parsing
--     anything: date, name, readiness, confidence, key recommendations
--   * `evaluation` jsonb — the full payload, exactly as the evaluate route
--     returned it, so opening an entry re-renders the original evaluation
--     including sections added to the payload after this row was written
--
-- Rows are written by the evaluate routes with the service role, never by the
-- client, so the numbers in a creator's history are the ones the model actually
-- returned.

create table if not exists public.decision_layer_evaluations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,

  media_type text not null
    check (media_type in ('image', 'video', 'audio', 'text')),

  -- What the creator recognises the entry by in the list. Derived from the
  -- primary upload's filename, falling back to the evaluation's own title.
  content_name text not null,
  file_names text[] not null default '{}',

  decision text check (decision in ('yes', 'not-yet', 'no')),
  headline text,

  readiness_score smallint
    check (readiness_score is null or readiness_score between 0 and 100),
  -- The model's own confidence in the call. Nullable because a payload that
  -- predates the field (or a media pipeline that stops emitting one) must still
  -- produce a history row — a missing number renders as "—", never as a zero.
  confidence smallint
    check (confidence is null or confidence between 0 and 100),
  -- How well the work matched what the creator said they were going for.
  alignment_score smallint
    check (alignment_score is null or alignment_score between 0 and 100),

  top_pain_point text,
  -- The short summary the overview card shows, already flattened so the list
  -- query never has to open the jsonb.
  key_recommendations text[] not null default '{}',
  -- Per-axis scores, lifted out for the comparison view's axis-by-axis diff.
  readiness_axes jsonb not null default '[]'::jsonb,

  evaluation jsonb not null,
  creator_context jsonb,
  credit_cost integer,

  created_at timestamptz not null default now()
);

-- The history list is always "this creator, newest first", and paginates by
-- keyset on created_at.
create index if not exists decision_layer_evaluations_user_created_idx
  on public.decision_layer_evaluations (user_id, created_at desc);

-- Filtering the list down to one media type.
create index if not exists decision_layer_evaluations_user_media_idx
  on public.decision_layer_evaluations (user_id, media_type, created_at desc);

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.decision_layer_evaluations enable row level security;

-- Creators read their own history. The API reads with the service role so the
-- list, detail, and compare endpoints all resolve the same rows, but this
-- policy keeps a direct client query honest too.
drop policy if exists "Creators read their own evaluations"
  on public.decision_layer_evaluations;
create policy "Creators read their own evaluations"
on public.decision_layer_evaluations
for select
to authenticated
using (user_id = auth.uid());

-- Deleting an entry is the creator's call — history they no longer want to see
-- compared against shouldn't need support to remove.
drop policy if exists "Creators delete their own evaluations"
  on public.decision_layer_evaluations;
create policy "Creators delete their own evaluations"
on public.decision_layer_evaluations
for delete
to authenticated
using (user_id = auth.uid());

-- No insert or update policy: a history row is a record of what the model
-- returned, so only the evaluate routes (service role) may write one, and
-- nothing may edit one afterwards.

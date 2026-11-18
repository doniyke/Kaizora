-- Brands and agencies choose their own creators (Charles 2026-11-17: "can they browse the creator
-- network based on search criteria", "If they've worked with a specific creator and the work was
-- approved and satisfactory can the agent bump them to the top of the list", "create a team of
-- creators that they trust"; approved 2026-11-18).
--
-- 1. campaign_team_members: an account's own creators ("My creators"). Server only.
-- 2. campaigns.creator_pool: who the matching agent shortlists from — every open creator (the
--    account's own creators and creators whose work it approved come first), its own creators first
--    (everyone once none of them is left), or only its own creators.
-- 3. campaigns.invited_creator_ids: creators the brand invited before approving the brief; the
--    matching agent puts them on the shortlist first, then clears the list. (Invites after the brief
--    is approved go straight onto the shortlist as quotes.)
--
-- Depends on: 20261024_kaizora_campaigns.sql. Safe to run twice.
-- Rollback: supabase/rollbacks/20261125_campaign_creator_network_rollback.sql.

create table if not exists public.campaign_team_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  -- The brand's own note ("great with skincare, fast"). Only the owner sees it.
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  constraint campaign_team_members_owner_creator_key unique (owner_id, creator_id),
  constraint campaign_team_members_not_self check (owner_id <> creator_id)
);

create index if not exists campaign_team_members_owner_idx
  on public.campaign_team_members (owner_id, created_at desc);

alter table public.campaign_team_members enable row level security;

alter table public.campaigns add column if not exists creator_pool text not null default 'everyone';
alter table public.campaigns drop constraint if exists campaigns_creator_pool_check;
alter table public.campaigns add constraint campaigns_creator_pool_check
  check (creator_pool in ('everyone', 'team_first', 'team_only'));

alter table public.campaigns add column if not exists invited_creator_ids uuid[] not null default '{}';

-- Check: ok = true.
select (to_regclass('public.campaign_team_members') is not null
        and exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'campaigns' and column_name = 'creator_pool')
        and exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'campaigns' and column_name = 'invited_creator_ids')) as ok;

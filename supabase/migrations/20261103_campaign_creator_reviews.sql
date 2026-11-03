-- KAIZORA Campaigns: creator reviews and track record
--
-- What a brand can trust about a creator before hiring, from two kinds of
-- evidence kept apart:
--   * measured — what KAIZORA saw on paid, delivered campaigns: campaigns
--     done, delivered on time, deliverables approved without the brand asking
--     for changes;
--   * rated — what the brand said afterwards: overall, quality,
--     communication, following the brief, and whether they'd hire again.
--
-- Only the brand that paid for and approved a delivery can review it, once
-- per campaign, so every review is tied to real work.
--
-- Run once, after 20261024_kaizora_campaigns.sql. Every statement is
-- idempotent. Written by the API with the service role; no client policies.

-- ---------------------------------------------------------------------------
-- 1. Reviews
-- ---------------------------------------------------------------------------

create table if not exists public.campaign_reviews (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null unique references public.campaigns(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete cascade,
  -- The brand as it was named when the review was written. Shown on the
  -- creator's profile only when the brand allows it (show_brand).
  brand_name text,
  show_brand boolean not null default true,
  overall smallint not null check (overall between 1 and 5),
  quality smallint not null check (quality between 1 and 5),
  communication smallint not null check (communication between 1 and 5),
  brief_fit smallint not null check (brief_fit between 1 and 5),
  would_hire_again boolean not null,
  comment text check (char_length(comment) <= 1000),
  -- What KAIZORA measured on this job, stored with the review:
  -- {"on_time": true, "deliverables": 3, "approved_first_time": 2,
  --  "change_rounds": 1, "formats": ["Instagram Reel"], "niches": ["skincare"]}
  facts jsonb not null default '{}'::jsonb,
  -- One public reply from the creator.
  creator_reply text check (char_length(creator_reply) <= 600),
  creator_replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaign_reviews_creator_idx
  on public.campaign_reviews (creator_id, created_at desc);

drop trigger if exists campaign_reviews_touch on public.campaign_reviews;
create trigger campaign_reviews_touch
before update on public.campaign_reviews
for each row execute function public.agency_touch_updated_at();

alter table public.campaign_reviews enable row level security;

-- ---------------------------------------------------------------------------
-- 2. The record on the creator's campaign profile
-- ---------------------------------------------------------------------------
--
-- Kept on the profile so the matching agent can rank thousands of creators
-- in one read. refresh_creator_reputation() rebuilds it from the campaigns
-- and reviews, so it can't drift.

alter table public.creator_campaign_profiles
  add column if not exists bio text check (char_length(bio) <= 600),
  add column if not exists deliverables_delivered integer not null default 0,
  add column if not exists deliverables_first_pass integer not null default 0,
  add column if not exists rating_count integer not null default 0,
  add column if not exists rating_average numeric(3, 2),
  add column if not exists quality_average numeric(3, 2),
  add column if not exists communication_average numeric(3, 2),
  add column if not exists brief_fit_average numeric(3, 2),
  add column if not exists hire_again_count integer not null default 0,
  add column if not exists worked_with text[] not null default '{}';

create or replace function public.refresh_creator_reputation(p_creator uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_creator is null then
    return;
  end if;

  with delivered as (
    select c.id, c.due_date, c.delivered_at
    from public.campaigns c
    where c.creator_id = p_creator
      and c.status in ('delivered', 'completed')
      and c.delivered_at is not null
  ),
  campaign_record as (
    select
      count(*)::integer as completed,
      -- On time: delivered by the end of the due date (UTC), or no due date.
      count(*) filter (
        where d.due_date is null
           or d.delivered_at < ((d.due_date + 1)::timestamp at time zone 'UTC')
      )::integer as on_time
    from delivered d
  ),
  deliverable_record as (
    select
      count(*)::integer as delivered,
      -- First time: the brand never asked for changes on it. Files the check
      -- agent sent back for the wrong format don't count against it.
      count(*) filter (
        where not exists (
          select 1
          from public.campaign_submissions s
          where s.deliverable_id = cd.id
            and s.review = 'changes_requested'
        )
      )::integer as first_pass
    from public.campaign_deliverables cd
    join delivered d on d.id = cd.campaign_id
    where cd.status = 'approved'
  ),
  ratings as (
    select
      count(*)::integer as n,
      round(avg(r.overall), 2) as overall,
      round(avg(r.quality), 2) as quality,
      round(avg(r.communication), 2) as communication,
      round(avg(r.brief_fit), 2) as brief_fit,
      count(*) filter (where r.would_hire_again)::integer as hire_again
    from public.campaign_reviews r
    where r.creator_id = p_creator
  ),
  brands as (
    select coalesce(array_agg(b.name order by b.last_at desc), '{}') as names
    from (
      select btrim(r.brand_name) as name, max(r.created_at) as last_at
      from public.campaign_reviews r
      where r.creator_id = p_creator
        and r.show_brand
        and coalesce(btrim(r.brand_name), '') <> ''
      group by btrim(r.brand_name)
      order by max(r.created_at) desc
      limit 12
    ) b
  )
  update public.creator_campaign_profiles p
  set completed_campaigns = campaign_record.completed,
      on_time_campaigns = campaign_record.on_time,
      deliverables_delivered = deliverable_record.delivered,
      deliverables_first_pass = deliverable_record.first_pass,
      rating_count = ratings.n,
      rating_average = ratings.overall,
      quality_average = ratings.quality,
      communication_average = ratings.communication,
      brief_fit_average = ratings.brief_fit,
      hire_again_count = ratings.hire_again,
      worked_with = brands.names
  from campaign_record, deliverable_record, ratings, brands
  where p.user_id = p_creator;
end;
$$;

comment on function public.refresh_creator_reputation(uuid) is
  'Rebuilds a creator''s campaign track record and review averages on creator_campaign_profiles.';

revoke execute on function public.refresh_creator_reputation(uuid)
  from public, anon, authenticated;
grant execute on function public.refresh_creator_reputation(uuid) to service_role;

-- A review written, changed or removed updates the creator's record. A
-- creator's reply changes nothing that counts, so it doesn't fire this.
create or replace function public.campaign_reviews_refresh_reputation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.refresh_creator_reputation(coalesce(new.creator_id, old.creator_id));
  return null;
end;
$$;

drop trigger if exists campaign_reviews_refresh_reputation on public.campaign_reviews;
create trigger campaign_reviews_refresh_reputation
after insert or delete or update of overall, quality, communication, brief_fit, would_hire_again, show_brand, brand_name
on public.campaign_reviews
for each row execute function public.campaign_reviews_refresh_reputation();

-- ---------------------------------------------------------------------------
-- 3. Bring every existing profile up to date
-- ---------------------------------------------------------------------------

select public.refresh_creator_reputation(user_id)
from public.creator_campaign_profiles;

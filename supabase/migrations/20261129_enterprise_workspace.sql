-- Enterprise workspace: one place per client or brand (build order step 1,
-- approved by Charles 2026-11-27: "Getting all 26 capabilities online and
-- connected is the focus").
--
-- Depends on: 20261024_kaizora_campaigns.sql, 20261114_agency_key_client_scope.sql,
-- 20260826_decision_layer_evaluations.sql. Safe to run twice.
-- Rollback: supabase/rollbacks/20261129_enterprise_workspace_rollback.sql.
--
-- A client is a campaign_brands row: Campaigns already keeps one brand per
-- client for an agency. The client's files, Studio projects, Decision Layer
-- runs and client links point at it by name, the way library_assets.client_name
-- and the client limit on API keys (enterprise_api_keys.client_names) already
-- do, so nothing that exists changes meaning.
--
--   1. campaign_brands: a brand kit (logo, colors, fonts, guidelines), and one
--      record per name and owner.
--   2. remix_projects.campaign_name: a Studio project can sit in a campaign.
--      decision_layer_evaluations.client_name: a run filed under a client.
--      library_collections.client_name: a client link's collection belongs to one.
--   3. enterprise_sync_clients(owner): a record for every client name in use.
--      enterprise_client_counts(owner): per-client totals for the workspace.
--      enterprise_rename_client(owner, from, to): rename, or merge into another, everywhere at once.
--      enterprise_remove_client(owner, name): file nothing under it any more, then delete it.
--   All four are service role only.

-- ---------------------------------------------------------------------------
-- 1. The brand kit
-- ---------------------------------------------------------------------------

alter table public.campaign_brands
  add column if not exists logo_path text,
  add column if not exists colors text[] not null default '{}',
  add column if not exists fonts text[] not null default '{}',
  add column if not exists guidelines text;

alter table public.campaign_brands drop constraint if exists campaign_brands_colors_check;
alter table public.campaign_brands
  add constraint campaign_brands_colors_check
  check (
    cardinality(colors) <= 8
    and (cardinality(colors) = 0 or array_to_string(colors, ',') ~ '^#[0-9a-f]{6}(,#[0-9a-f]{6})*$')
  );

alter table public.campaign_brands drop constraint if exists campaign_brands_fonts_check;
alter table public.campaign_brands
  add constraint campaign_brands_fonts_check
  check (cardinality(fonts) <= 4);

alter table public.campaign_brands drop constraint if exists campaign_brands_guidelines_check;
alter table public.campaign_brands
  add constraint campaign_brands_guidelines_check
  check (guidelines is null or char_length(guidelines) <= 3000);

-- One record per name, so two people adding "Acme" at once get one client.
-- Only made when no owner already has two brands of the same name (the code
-- copes either way); the check at the end says whether it exists.
do $$
begin
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'campaign_brands_owner_name_key'
  ) then
    if exists (
      select 1 from public.campaign_brands group by owner_id, name having count(*) > 1
    ) then
      raise notice 'campaign_brands has an owner with two brands of the same name: campaign_brands_owner_name_key not created';
    else
      create unique index campaign_brands_owner_name_key on public.campaign_brands (owner_id, name);
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. What can be filed under a client
-- ---------------------------------------------------------------------------

alter table public.remix_projects
  add column if not exists campaign_name text;
alter table public.remix_projects drop constraint if exists remix_projects_campaign_name_check;
alter table public.remix_projects
  add constraint remix_projects_campaign_name_check
  check (campaign_name is null or char_length(campaign_name) between 1 and 80);

alter table public.decision_layer_evaluations
  add column if not exists client_name text;
alter table public.decision_layer_evaluations drop constraint if exists decision_layer_evaluations_client_name_check;
alter table public.decision_layer_evaluations
  add constraint decision_layer_evaluations_client_name_check
  check (client_name is null or char_length(client_name) between 1 and 80);
create index if not exists decision_layer_evaluations_user_client_idx
  on public.decision_layer_evaluations (user_id, client_name, created_at desc)
  where client_name is not null;

alter table public.library_collections
  add column if not exists client_name text;
alter table public.library_collections drop constraint if exists library_collections_client_name_check;
alter table public.library_collections
  add constraint library_collections_client_name_check
  check (client_name is null or char_length(client_name) between 1 and 80);
create index if not exists library_collections_owner_client_idx
  on public.library_collections (owner_id, client_name)
  where client_name is not null;

-- ---------------------------------------------------------------------------
-- 3. Functions
-- ---------------------------------------------------------------------------

-- A record for every client name the account already uses (folder names the
-- tagging agent read, import fields, agents with a client-limited key).
create or replace function public.enterprise_sync_clients(p_owner uuid)
returns integer
language sql
volatile
security definer
set search_path = public
as $$
  with names as (
    select distinct client_name as name from public.library_assets
      where owner_id = p_owner and client_name is not null
    union select client_name from public.library_imports
      where owner_id = p_owner and client_name is not null
    union select client_name from public.remix_projects
      where owner_id = p_owner and client_name is not null
    union select client_name from public.decision_layer_evaluations
      where user_id = p_owner and client_name is not null
    union select client_name from public.library_collections
      where owner_id = p_owner and client_name is not null
  ),
  added as (
    insert into public.campaign_brands (owner_id, name)
    select p_owner, n.name
    from names n
    where char_length(n.name) between 1 and 80
      and not exists (
        select 1 from public.campaign_brands b where b.owner_id = p_owner and b.name = n.name
      )
    on conflict do nothing
    returning 1
  )
  select count(*)::integer from added;
$$;

-- Per-client totals: files and their Decision Layer scores, Studio projects,
-- filed Decision Layer runs and client-link collections.
create or replace function public.enterprise_client_counts(p_owner uuid)
returns table (
  client_name text,
  files bigint,
  scored bigint,
  avg_score integer,
  ready bigint,
  close bigint,
  not_yet bigint,
  rights_flagged bigint,
  health_flagged bigint,
  listed bigint,
  private_files bigint,
  projects bigint,
  decisions bigint,
  links bigint,
  last_activity timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with f as (
    select a.client_name,
      count(*) as files,
      count(a.score) as scored,
      round(avg(a.score))::integer as avg_score,
      count(*) filter (where a.score >= 80) as ready,
      count(*) filter (where a.score >= 60 and a.score < 80) as close,
      count(*) filter (where a.score < 60) as not_yet,
      count(*) filter (where cardinality(a.usage_rights_flags) > 0) as rights_flagged,
      count(*) filter (where a.health = 'flagged') as health_flagged,
      count(*) filter (where a.listing_status = 'listed') as listed,
      count(*) filter (where a.is_private) as private_files,
      max(a.created_at) as last_at
    from public.library_assets a
    where a.owner_id = p_owner and a.client_name is not null
    group by a.client_name
  ),
  p as (
    select r.client_name, count(*) as projects, max(r.updated_at) as last_at
    from public.remix_projects r
    where r.owner_id = p_owner and r.client_name is not null
    group by r.client_name
  ),
  d as (
    select e.client_name, count(*) as decisions, max(e.created_at) as last_at
    from public.decision_layer_evaluations e
    where e.user_id = p_owner and e.client_name is not null
    group by e.client_name
  ),
  l as (
    select c.client_name, count(*) as links, max(c.updated_at) as last_at
    from public.library_collections c
    where c.owner_id = p_owner and c.client_name is not null
    group by c.client_name
  ),
  names as (
    select f.client_name from f
    union select p.client_name from p
    union select d.client_name from d
    union select l.client_name from l
  )
  select n.client_name,
    coalesce(f.files, 0), coalesce(f.scored, 0), f.avg_score,
    coalesce(f.ready, 0), coalesce(f.close, 0), coalesce(f.not_yet, 0),
    coalesce(f.rights_flagged, 0), coalesce(f.health_flagged, 0),
    coalesce(f.listed, 0), coalesce(f.private_files, 0),
    coalesce(p.projects, 0), coalesce(d.decisions, 0), coalesce(l.links, 0),
    greatest(f.last_at, p.last_at, d.last_at, l.last_at)
  from names n
  left join f on f.client_name = n.client_name
  left join p on p.client_name = n.client_name
  left join d on d.client_name = n.client_name
  left join l on l.client_name = n.client_name;
$$;

-- Rename a client everywhere it is named, in one transaction. When another
-- client already has the new name, this one is merged into it: its campaigns
-- move over and its record goes. API keys limited to the old name are limited
-- to the new one, so no key ever loses its limit.
create or replace function public.enterprise_rename_client(p_owner uuid, p_from text, p_to text)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_to_id uuid;
begin
  if p_to is null or char_length(p_to) not between 1 and 80 then
    raise exception 'A client name must be 1-80 characters.' using errcode = '22023';
  end if;
  if p_from = p_to then
    return 'unchanged';
  end if;
  if not exists (select 1 from public.campaign_brands where owner_id = p_owner and name = p_from) then
    raise exception 'Client not found.' using errcode = 'P0002';
  end if;

  select id into v_to_id
  from public.campaign_brands
  where owner_id = p_owner and name = p_to
  order by created_at
  limit 1;

  update public.library_assets set client_name = p_to where owner_id = p_owner and client_name = p_from;
  update public.library_imports set client_name = p_to where owner_id = p_owner and client_name = p_from;
  update public.remix_projects set client_name = p_to where owner_id = p_owner and client_name = p_from;
  update public.decision_layer_evaluations set client_name = p_to where user_id = p_owner and client_name = p_from;
  update public.library_collections set client_name = p_to where owner_id = p_owner and client_name = p_from;

  update public.enterprise_api_keys k
  set client_names = (
    select array_agg(distinct x order by x)
    from unnest(array_replace(k.client_names, p_from, p_to)) as x
  )
  where k.owner_id = p_owner and p_from = any(k.client_names);

  if v_to_id is null then
    update public.campaign_brands set name = p_to where owner_id = p_owner and name = p_from;
    return 'renamed';
  end if;

  update public.campaigns
  set brand_id = v_to_id
  where owner_id = p_owner
    and brand_id in (select id from public.campaign_brands where owner_id = p_owner and name = p_from);
  delete from public.campaign_brands where owner_id = p_owner and name = p_from;
  return 'merged';
end;
$$;

-- Remove a client: its files, projects, runs and links stay, filed under no
-- client. Refused while a live API key is limited to it (the key would lose
-- its limit) or a campaign is run for it (merge it into another client instead).
create or replace function public.enterprise_remove_client(p_owner uuid, p_name text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.enterprise_api_keys
    where owner_id = p_owner and revoked_at is null and p_name = any(client_names)
  ) then
    raise exception 'KEYS_LIMITED' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.campaigns c
    join public.campaign_brands b on b.id = c.brand_id
    where c.owner_id = p_owner and b.owner_id = p_owner and b.name = p_name
  ) then
    raise exception 'HAS_CAMPAIGNS' using errcode = 'P0001';
  end if;

  update public.library_assets set client_name = null where owner_id = p_owner and client_name = p_name;
  update public.library_imports set client_name = null where owner_id = p_owner and client_name = p_name;
  update public.remix_projects set client_name = null where owner_id = p_owner and client_name = p_name;
  update public.decision_layer_evaluations set client_name = null where user_id = p_owner and client_name = p_name;
  update public.library_collections set client_name = null where owner_id = p_owner and client_name = p_name;
  delete from public.campaign_brands where owner_id = p_owner and name = p_name;
end;
$$;

revoke execute on function public.enterprise_sync_clients(uuid) from public, anon, authenticated;
revoke execute on function public.enterprise_client_counts(uuid) from public, anon, authenticated;
revoke execute on function public.enterprise_rename_client(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.enterprise_remove_client(uuid, text) from public, anon, authenticated;
grant execute on function public.enterprise_sync_clients(uuid) to service_role;
grant execute on function public.enterprise_client_counts(uuid) to service_role;
grant execute on function public.enterprise_rename_client(uuid, text, text) to service_role;
grant execute on function public.enterprise_remove_client(uuid, text) to service_role;

-- Check: the columns exist; one_record_per_name says whether the unique index was made.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaign_brands' and column_name = 'colors')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'campaign_name')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'decision_layer_evaluations' and column_name = 'client_name')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'library_collections' and column_name = 'client_name')
  as ok,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'campaign_brands_owner_name_key') as one_record_per_name;

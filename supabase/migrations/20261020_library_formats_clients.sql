-- Agency library: client / campaign / format tags and delivery specs.
--
-- Run after 20261016_agency_vault_agents_links.sql. Safe to re-run.
--
-- Studios organize work as Client / Brand > Campaign / Project, and care
-- whether a file fits where it's going (Reels 9:16, YouTube 16:9, 4K stills,
-- loudness). Instead of deep folders:
--   * client_name / campaign_name on each file — from the import, or read
--     from folder and file names by the tagging agent, editable by people.
--   * format_tags — "motion" / "still" / "audio", the shape ("9:16") and
--     resolution ("4k"), worked out from the file itself.
--   * Delivery specs per account — the minimum resolution and loudness
--     target the audit agent checks files against.

alter table public.library_assets
  add column if not exists client_name text,
  add column if not exists campaign_name text,
  add column if not exists format_tags text[] not null default '{}';

create index if not exists library_assets_owner_client_idx
  on public.library_assets (owner_id, client_name, campaign_name);
create index if not exists library_assets_format_tags_idx
  on public.library_assets using gin (format_tags);

-- An import can name the client and campaign for everything in it.
alter table public.library_imports
  add column if not exists client_name text,
  add column if not exists campaign_name text;

alter table public.agency_accounts
  add column if not exists min_resolution text not null default 'none',
  add column if not exists loudness_target text not null default 'social';

alter table public.agency_accounts
  drop constraint if exists agency_accounts_min_resolution_check;
alter table public.agency_accounts
  add constraint agency_accounts_min_resolution_check
  check (min_resolution in ('none', 'hd', '4k'));
alter table public.agency_accounts
  drop constraint if exists agency_accounts_loudness_target_check;
alter table public.agency_accounts
  add constraint agency_accounts_loudness_target_check
  check (loudness_target in ('social', 'broadcast', 'off'));

-- Search also finds a file by its client and campaign (as strongly as by a tag).
create or replace function public.library_assets_refresh_search()
returns trigger
language plpgsql
as $$
begin
  new.search :=
    setweight(to_tsvector('simple', coalesce(new.title, '')), 'A') ||
    setweight(to_tsvector('simple',
      coalesce(new.content_type, '') || ' ' ||
      coalesce(new.client_name, '') || ' ' ||
      coalesce(new.campaign_name, '') || ' ' ||
      array_to_string(new.style_tags, ' ') || ' ' ||
      array_to_string(new.subject_tags, ' ')), 'B') ||
    setweight(to_tsvector('simple', coalesce(new.description, '')), 'C') ||
    setweight(to_tsvector('simple',
      regexp_replace(
        coalesce(new.file_name, '') || ' ' ||
        coalesce(new.source_path, '') || ' ' ||
        array_to_string(new.folder_tags, ' '),
        '[_./\\-]+', ' ', 'g')), 'D');
  new.updated_at := now();
  return new;
end;
$$;

-- The distinct clients and campaigns in one library, for its filters.
create or replace function public.library_client_campaigns(p_owner uuid)
returns table (client_name text, campaign_name text, files bigint)
language sql
stable
security definer
set search_path = public
as $$
  select client_name, campaign_name, count(*)
  from public.library_assets
  where owner_id = p_owner
    and (client_name is not null or campaign_name is not null)
  group by client_name, campaign_name
  order by client_name nulls last, campaign_name nulls last;
$$;

revoke execute on function public.library_client_campaigns(uuid)
  from public, anon, authenticated;
grant execute on function public.library_client_campaigns(uuid) to service_role;

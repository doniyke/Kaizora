-- Remix output retention
--
-- Generated results live in the private `remix-outputs` bucket. Files that
-- are not a SAVED version (unsaved versions, discarded retry attempts, old
-- classic-studio results) are removed after the retention window
-- (platform_settings.remix_output_retention_days, default 30, minimum 7).
-- The worker deletes the files through the Storage API and the unsaved
-- version rows; this function only finds them.
--
-- Depends on: remix_studio_setup.sql. Run once. Safe to re-run.

create index if not exists remix_versions_output_path_idx
  on public.remix_versions (output_path);

insert into public.platform_settings (key, value_number)
values ('remix_output_retention_days', 30)
on conflict (key) do nothing;

create or replace function public.remix_expired_outputs(
  p_retention_days integer,
  p_limit integer default 200
)
returns table (path text, version_id uuid)
language sql
stable
security definer
set search_path = public, storage
as $$
  select o.name as path, v.id as version_id
  from storage.objects o
  left join public.remix_versions v on v.output_path = o.name
  where o.bucket_id = 'remix-outputs'
    and o.created_at < now() - make_interval(days => greatest(7, p_retention_days))
    and (v.id is null or v.saved_asset_id is null)
  order by o.created_at
  limit greatest(1, least(p_limit, 1000));
$$;

revoke execute on function public.remix_expired_outputs(integer, integer)
  from public, anon, authenticated;
grant execute on function public.remix_expired_outputs(integer, integer) to service_role;

-- Verify: should return one row with ok = true.
select (to_regprocedure('public.remix_expired_outputs(integer,integer)') is not null
        and exists (select 1 from public.platform_settings where key = 'remix_output_retention_days')) as ok;

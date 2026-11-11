-- Remix Studio: a saved remix marked "not listable" can never go public.
--
-- Remix Canvas saves a version as a private asset with
-- remix_data.listingBlocked = true when its references don't allow resale
-- (2+ Commercial obligations, or external / Decision Layer uploads). The API
-- routes already refuse to publish such assets; this rule closes every other
-- path (direct updates, admin tools, future code):
--   1. an asset with listingBlocked = true cannot be made public;
--   2. once set, only the service role can clear listingBlocked.
--
-- Depends on: public.assets (is_public boolean, remix_data jsonb).
-- Run once. Safe to re-run.

create or replace function public.enforce_remix_listing_block()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  was_blocked boolean := tg_op = 'UPDATE' and coalesce(old.remix_data -> 'listingBlocked' = 'true'::jsonb, false);
  is_blocked boolean := coalesce(new.remix_data -> 'listingBlocked' = 'true'::jsonb, false);
begin
  -- Only the service role (server code) may lift a block; anyone else keeps it.
  if was_blocked and not is_blocked and coalesce(auth.role(), '') <> 'service_role' then
    new.remix_data := jsonb_set(coalesce(new.remix_data, '{}'::jsonb), '{listingBlocked}', 'true'::jsonb)
      || jsonb_build_object('listingBlockReasons', old.remix_data -> 'listingBlockReasons');
    is_blocked := true;
  end if;

  if is_blocked and coalesce(new.is_public, false) then
    raise exception 'listing_blocked: this remix can''t be listed on the marketplace'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists assets_enforce_remix_listing_block on public.assets;
create trigger assets_enforce_remix_listing_block
  before insert or update of is_public, remix_data on public.assets
  for each row execute function public.enforce_remix_listing_block();

-- Verify: ok = true, and blocked_but_public should be 0
-- (any row counted there was made public before this rule existed).
select
  exists (select 1 from pg_trigger where tgname = 'assets_enforce_remix_listing_block') as ok,
  (select count(*) from public.assets
    where remix_data -> 'listingBlocked' = 'true'::jsonb and is_public) as blocked_but_public;

-- Commercial-derived lineage enforcement
--
-- Invariant:
--   A marketplace asset with an upstream Commercial royalty obligation must
--   only ever expose licenses that preserve that obligation.
--
-- This migration adds durable root lineage, snapshots royalty facts for
-- transactions, and protects both lineage and license assignment at the
-- database layer.

alter table public.license_types
  add column if not exists preserves_upstream_royalty boolean not null default false;

update public.license_types
set preserves_upstream_royalty =
  case
    when lower(coalesce(slug, '')) = 'commercial' then true
    else false
  end
where coalesce(preserves_upstream_royalty, false) is distinct from
  case
    when lower(coalesce(slug, '')) = 'commercial' then true
    else false
  end;

alter table public.assets
  add column if not exists root_asset_id uuid references public.assets(id) on delete set null,
  add column if not exists root_creator_id uuid references public.profiles(id) on delete set null,
  add column if not exists upstream_royalty_required boolean not null default false;

alter table public.transactions
  add column if not exists root_asset_id uuid references public.assets(id) on delete set null,
  add column if not exists root_creator_id uuid references public.profiles(id) on delete set null,
  add column if not exists upstream_royalty_required boolean not null default false,
  add column if not exists royalty_recipient_id uuid references public.profiles(id) on delete set null,
  add column if not exists royalty_percent_snapshot numeric(5,2) not null default 0,
  add column if not exists royalty_basis_cents integer,
  add column if not exists royalty_cents integer not null default 0;

create index if not exists assets_root_asset_id_idx
  on public.assets (root_asset_id);

create index if not exists assets_root_creator_id_idx
  on public.assets (root_creator_id);

create index if not exists assets_upstream_royalty_required_idx
  on public.assets (upstream_royalty_required)
  where upstream_royalty_required = true;

create index if not exists transactions_root_asset_id_idx
  on public.transactions (root_asset_id);

create index if not exists transactions_root_creator_id_idx
  on public.transactions (root_creator_id);

create index if not exists transactions_royalty_recipient_id_idx
  on public.transactions (royalty_recipient_id);

create or replace function public.kaizora_extract_parent_asset_id(remix_data jsonb)
returns uuid
language plpgsql
as $$
declare
  raw_id text;
begin
  if remix_data is null then
    return null;
  end if;

  raw_id := coalesce(
    remix_data ->> 'originalAssetId',
    remix_data ->> 'original_asset_id'
  );

  if raw_id is null or btrim(raw_id) = '' then
    return null;
  end if;

  begin
    return raw_id::uuid;
  exception
    when others then
      return null;
  end;
end;
$$;

create or replace function public.kaizora_allow_lineage_override()
returns boolean
language sql
as $$
  select coalesce(current_setting('kaizora.allow_lineage_override', true), '') = 'on';
$$;

create or replace function public.kaizora_sync_asset_lineage()
returns trigger
language plpgsql
as $$
declare
  parent_asset_id uuid;
  parent_asset record;
  old_parent_asset_id uuid;
  is_commercial_parent boolean;
begin
  parent_asset_id := public.kaizora_extract_parent_asset_id(new.remix_data);
  if tg_op = 'UPDATE' then
    old_parent_asset_id := public.kaizora_extract_parent_asset_id(old.remix_data);
  else
    old_parent_asset_id := null;
  end if;

  if tg_op = 'INSERT' and new.id is not null and new.root_asset_id is null then
    new.root_asset_id := new.id;
  end if;

  if new.root_creator_id is null then
    new.root_creator_id := coalesce(new.origin_creator_id, new.owner_id);
  end if;

  if parent_asset_id is not null then
    select
      id,
      owner_id,
      origin_creator_id,
      origin_license,
      root_asset_id,
      root_creator_id,
      upstream_royalty_required
    into parent_asset
    from public.assets
    where id = parent_asset_id;

    if found then
      is_commercial_parent :=
        coalesce(parent_asset.upstream_royalty_required, false)
        or lower(coalesce(parent_asset.origin_license, '')) = 'commercial';

      if is_commercial_parent then
        new.root_asset_id := coalesce(parent_asset.root_asset_id, parent_asset.id);
        new.root_creator_id := coalesce(parent_asset.root_creator_id, parent_asset.origin_creator_id, parent_asset.owner_id);
        new.origin_creator_id := coalesce(parent_asset.root_creator_id, parent_asset.origin_creator_id, parent_asset.owner_id);
        new.origin_license := 'commercial';
        new.upstream_royalty_required := true;
      elsif tg_op = 'INSERT' then
        new.root_asset_id := coalesce(new.id, new.root_asset_id);
        new.root_creator_id := coalesce(new.owner_id, new.root_creator_id);
        new.origin_creator_id := coalesce(new.origin_creator_id, new.owner_id);
        new.upstream_royalty_required := false;
      end if;
    end if;
  elsif tg_op = 'INSERT' then
    new.root_asset_id := coalesce(new.root_asset_id, new.id);
    new.root_creator_id := coalesce(new.root_creator_id, new.owner_id);
    new.origin_creator_id := coalesce(new.origin_creator_id, new.owner_id);
    new.upstream_royalty_required := coalesce(new.upstream_royalty_required, false);
  end if;

  if tg_op = 'UPDATE'
     and coalesce(old.upstream_royalty_required, false)
     and not public.kaizora_allow_lineage_override() then
    if new.upstream_royalty_required is distinct from true then
      raise exception 'Commercial-derived assets must retain their upstream royalty obligation';
    end if;
    if old.root_creator_id is not null and new.root_creator_id is distinct from old.root_creator_id then
      raise exception 'Commercial-derived assets must retain the original root creator';
    end if;
    if old.root_asset_id is not null and new.root_asset_id is distinct from old.root_asset_id then
      raise exception 'Commercial-derived assets must retain the original root asset';
    end if;
    if lower(coalesce(new.origin_license, '')) <> 'commercial' then
      raise exception 'Commercial-derived assets must retain the Commercial origin license';
    end if;
    if old.origin_creator_id is not null and new.origin_creator_id is distinct from old.origin_creator_id then
      raise exception 'Commercial-derived assets must retain the original creator lineage';
    end if;
    if old_parent_asset_id is distinct from parent_asset_id then
      raise exception 'Commercial-derived assets must retain their recorded parent lineage';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists kaizora_sync_asset_lineage_trigger on public.assets;
create trigger kaizora_sync_asset_lineage_trigger
before insert or update on public.assets
for each row
execute function public.kaizora_sync_asset_lineage();

create or replace function public.kaizora_validate_asset_license_assignment()
returns trigger
language plpgsql
as $$
declare
  asset_row record;
  license_row record;
begin
  if coalesce(new.is_available, false) is false then
    return new;
  end if;

  select id, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required
  into asset_row
  from public.assets
  where id = new.asset_id;

  if not found then
    raise exception 'Asset not found for license assignment';
  end if;

  if coalesce(asset_row.upstream_royalty_required, false) is false then
    return new;
  end if;

  select id, slug, preserves_upstream_royalty
  into license_row
  from public.license_types
  where id = new.license_type_id;

  if not found or coalesce(license_row.preserves_upstream_royalty, false) is false then
    raise exception 'Commercial-derived assets must retain the Commercial license.';
  end if;

  return new;
end;
$$;

drop trigger if exists kaizora_validate_asset_license_assignment_trigger on public.asset_licenses;
create trigger kaizora_validate_asset_license_assignment_trigger
before insert or update on public.asset_licenses
for each row
execute function public.kaizora_validate_asset_license_assignment();

create or replace function public.kaizora_validate_purchased_license_assignment()
returns trigger
language plpgsql
as $$
declare
  asset_row record;
  license_row record;
begin
  select id, upstream_royalty_required
  into asset_row
  from public.assets
  where id = new.asset_id;

  if not found or coalesce(asset_row.upstream_royalty_required, false) is false then
    return new;
  end if;

  select id, slug, preserves_upstream_royalty
  into license_row
  from public.license_types
  where id = new.license_type_id;

  if not found or coalesce(license_row.preserves_upstream_royalty, false) is false then
    raise exception 'Commercial-derived assets must retain the Commercial license.';
  end if;

  return new;
end;
$$;

drop trigger if exists kaizora_validate_purchased_license_assignment_trigger on public.purchased_licenses;
create trigger kaizora_validate_purchased_license_assignment_trigger
before insert or update on public.purchased_licenses
for each row
execute function public.kaizora_validate_purchased_license_assignment();

-- Backfill obvious originals first.
update public.assets a
set
  root_asset_id = coalesce(a.root_asset_id, a.id),
  root_creator_id = coalesce(a.root_creator_id, a.owner_id),
  origin_creator_id = coalesce(a.origin_creator_id, a.owner_id),
  upstream_royalty_required = false
where coalesce(a.owner_id, a.origin_creator_id) = a.owner_id
  and not exists (
    select 1
    from public.remix_relations rr
    where rr.derived_asset_id = a.id
  );

-- Backfill derivatives that have an explicit remix parent chain.
with recursive lineage as (
  select
    child.id as asset_id,
    parent.id as current_asset_id,
    coalesce(parent.root_asset_id, parent.id) as root_asset_id,
    coalesce(parent.root_creator_id, parent.origin_creator_id, parent.owner_id) as root_creator_id,
    coalesce(parent.upstream_royalty_required, false) as parent_upstream_royalty_required,
    lower(coalesce(parent.origin_license, '')) as parent_origin_license,
    parent.owner_id as parent_owner_id,
    parent.origin_creator_id as parent_origin_creator_id,
    1 as depth
  from public.assets child
  join public.remix_relations rr on rr.derived_asset_id = child.id
  join public.assets parent on parent.id = rr.original_asset_id

  union all

  select
    lineage.asset_id,
    parent.id as current_asset_id,
    coalesce(parent.root_asset_id, parent.id) as root_asset_id,
    coalesce(parent.root_creator_id, parent.origin_creator_id, parent.owner_id) as root_creator_id,
    coalesce(parent.upstream_royalty_required, false) as parent_upstream_royalty_required,
    lower(coalesce(parent.origin_license, '')) as parent_origin_license,
    parent.owner_id as parent_owner_id,
    parent.origin_creator_id as parent_origin_creator_id,
    lineage.depth + 1 as depth
  from lineage
  join public.remix_relations rr on rr.derived_asset_id = lineage.current_asset_id
  join public.assets parent on parent.id = rr.original_asset_id
  where lineage.depth < 20
),
roots as (
  select distinct on (asset_id)
    asset_id,
    root_asset_id,
    root_creator_id,
    parent_upstream_royalty_required,
    parent_origin_license,
    parent_owner_id,
    parent_origin_creator_id
  from lineage
  order by asset_id, depth desc
)
update public.assets a
set
  root_asset_id = coalesce(r.root_asset_id, a.root_asset_id, a.id),
  root_creator_id = coalesce(r.root_creator_id, a.root_creator_id, a.origin_creator_id, a.owner_id),
  origin_creator_id = case
    when r.parent_upstream_royalty_required
      or (r.parent_origin_license = 'commercial' and coalesce(r.parent_origin_creator_id, r.root_creator_id, r.parent_owner_id) <> r.parent_owner_id)
      then coalesce(r.root_creator_id, a.origin_creator_id, a.owner_id)
    else coalesce(a.origin_creator_id, a.owner_id)
  end,
  origin_license = case
    when r.parent_upstream_royalty_required
      or (r.parent_origin_license = 'commercial' and coalesce(r.parent_origin_creator_id, r.root_creator_id, r.parent_owner_id) <> r.parent_owner_id)
      then 'commercial'
    else a.origin_license
  end,
  upstream_royalty_required = case
    when r.parent_upstream_royalty_required
      or (r.parent_origin_license = 'commercial' and coalesce(r.parent_origin_creator_id, r.root_creator_id, r.parent_owner_id) <> r.parent_owner_id)
      then true
    else coalesce(a.upstream_royalty_required, false)
  end
from roots r
where r.asset_id = a.id;

-- Backfill commercial-derived rows that already carry creator lineage, but have
-- no recoverable root asset in the current schema.
update public.assets a
set
  root_creator_id = coalesce(a.root_creator_id, a.origin_creator_id),
  upstream_royalty_required = true
where lower(coalesce(a.origin_license, '')) = 'commercial'
  and coalesce(a.origin_creator_id, a.owner_id) <> a.owner_id;

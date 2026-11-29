-- Rollback for 20261129_enterprise_workspace.sql. Run only if that migration has to be undone.
-- The brand kit, the campaign of each Studio project and the client of each Decision Layer run
-- and client-link collection are lost. Files keep their client (library_assets is untouched).

drop function if exists public.enterprise_remove_client(uuid, text);
drop function if exists public.enterprise_rename_client(uuid, text, text);
drop function if exists public.enterprise_client_counts(uuid);
drop function if exists public.enterprise_sync_clients(uuid);

drop index if exists public.library_collections_owner_client_idx;
alter table public.library_collections drop constraint if exists library_collections_client_name_check;
alter table public.library_collections drop column if exists client_name;

drop index if exists public.decision_layer_evaluations_user_client_idx;
alter table public.decision_layer_evaluations drop constraint if exists decision_layer_evaluations_client_name_check;
alter table public.decision_layer_evaluations drop column if exists client_name;

alter table public.remix_projects drop constraint if exists remix_projects_campaign_name_check;
alter table public.remix_projects drop column if exists campaign_name;

drop index if exists public.campaign_brands_owner_name_key;
alter table public.campaign_brands drop constraint if exists campaign_brands_guidelines_check;
alter table public.campaign_brands drop constraint if exists campaign_brands_fonts_check;
alter table public.campaign_brands drop constraint if exists campaign_brands_colors_check;
alter table public.campaign_brands
  drop column if exists guidelines,
  drop column if exists fonts,
  drop column if exists colors,
  drop column if exists logo_path;

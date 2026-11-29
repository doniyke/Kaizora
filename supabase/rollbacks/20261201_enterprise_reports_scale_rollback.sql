-- Rollback for 20261201_enterprise_reports_scale.sql. Run only if that migration has to be undone.
-- Figma connections and Figma-sourced rows must be removed first, or the old checks can't be restored.

alter table public.library_assets drop constraint if exists library_assets_source_check;
alter table public.library_assets add constraint library_assets_source_check check (source in ('upload', 'archive', 'google_drive', 'dropbox', 's3'));
alter table public.library_imports drop constraint if exists library_imports_source_check;
alter table public.library_imports add constraint library_imports_source_check check (source in ('upload', 'google_drive', 'dropbox', 's3'));
alter table public.library_connectors drop constraint if exists library_connectors_provider_check;
alter table public.library_connectors add constraint library_connectors_provider_check check (provider in ('google_drive', 'dropbox', 's3'));

drop table if exists public.enterprise_creative_variants;
drop table if exists public.enterprise_creative_tests;
drop table if exists public.enterprise_localization_items;
drop table if exists public.enterprise_localizations;
drop index if exists public.campaign_posts_metrics_due_idx;
alter table public.campaign_posts drop column if exists metrics_error, drop column if exists metrics_at, drop column if exists metrics;
drop function if exists public.enterprise_credits_spent(uuid, timestamptz, timestamptz);
drop function if exists public.enterprise_report(uuid, timestamptz, timestamptz);

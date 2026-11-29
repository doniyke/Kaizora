-- Rollback for 20261130_enterprise_teams_control.sql. Run only if that migration has to be undone.
-- Team seats, the activity log, SSO setup, approvals, client feedback and training progress are lost.

drop policy if exists "Workspace editors upload Studio references" on storage.objects;
drop policy if exists "Workspace editors upload into the workspace library folder" on storage.objects;

drop table if exists public.enterprise_training_progress;
drop table if exists public.library_share_feedback;
alter table public.library_share_links drop column if exists approval_id, drop column if exists allow_feedback;
drop table if exists public.enterprise_approval_events;
drop table if exists public.enterprise_approval_items;
drop table if exists public.enterprise_approvals;
drop index if exists public.library_assets_owner_review_idx;
alter table public.library_assets drop constraint if exists library_assets_review_status_check;
alter table public.library_assets drop column if exists review_status;
drop table if exists public.enterprise_sso_domains;
drop table if exists public.enterprise_sso;
-- The append-only trigger blocks deletes, so the table is dropped with it.
drop trigger if exists enterprise_audit_log_no_update on public.enterprise_audit_log;
drop table if exists public.enterprise_audit_log;
drop function if exists public.enterprise_audit_log_append_only();
drop table if exists public.enterprise_members;
alter table public.campaign_brands drop column if exists approval_steps;
alter table public.agency_accounts drop constraint if exists agency_accounts_seat_limit_check;
alter table public.agency_accounts
  drop column if exists approval_steps,
  drop column if exists invite_domains,
  drop column if exists sso_required,
  drop column if exists require_mfa,
  drop column if exists seat_limit;

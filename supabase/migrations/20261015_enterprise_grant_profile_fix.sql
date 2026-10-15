-- Enterprise grants: don't require a profile row for the admin or the lead
--
-- Run after 20261002_enterprise_agency_library.sql. Safe to re-run.
--
-- A profile is created when someone signs in through the app (the login and
-- auth-callback pages). The superadmin login skips that step — it goes
-- straight to /superadmin — so the superadmin account has no profiles row,
-- and granting agency access failed on agency_accounts_granted_by_fkey.
-- The same gap would silently drop the database copy of an /enterprise
-- enquiry sent by a signed-in account without a profile (the email still
-- went out).
--
-- Both columns only record *who*, so they now point at auth.users, where
-- every account exists. agency_accounts.user_id and the library tables keep
-- pointing at profiles: library assets and marketplace listings hang off a
-- profile, and the grant route now creates a minimal one when it's missing.

alter table public.agency_accounts
  drop constraint if exists agency_accounts_granted_by_fkey;
alter table public.agency_accounts
  add constraint agency_accounts_granted_by_fkey
  foreign key (granted_by) references auth.users(id) on delete set null;

alter table public.enterprise_leads
  drop constraint if exists enterprise_leads_user_id_fkey;
alter table public.enterprise_leads
  add constraint enterprise_leads_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

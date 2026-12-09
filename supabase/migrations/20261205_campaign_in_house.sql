-- A campaign made in-house by the brand's own team (Charles 2026-12-04: internal teams, and a way
-- forward when no creator fits; the Enterprise Standard pilot is "Everything in Budget, with your
-- internal teams").
--
-- production:
-- 'creator': a hired creator makes it (paid per approved piece).
-- 'agent':   the Remix Studio agent makes it from the brand's own files.
-- 'team':    a teammate makes it and uploads each piece on the campaign page. Nobody is paid; every
--            version goes through the same check agent and the same approvals. creator_id stays null.
--
-- maker_id: the teammate making it (the account owner or an active workspace member). Set with
-- 'team' only; reassigning it is allowed while the campaign is in production.

alter table public.campaigns
  add column if not exists maker_id uuid references public.profiles(id) on delete set null;

alter table public.campaigns drop constraint if exists campaigns_production_check;
alter table public.campaigns add constraint campaigns_production_check
  check (production in ('creator', 'agent', 'team'));

-- Check: the column exists and the constraint takes 'team'.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'maker_id')
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'campaigns_production_check')) like '%team%'
  as ok;

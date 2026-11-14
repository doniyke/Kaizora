-- ROLLBACK for supabase/migrations/20261118_campaign_remix_runs.sql
-- (Campaigns made by the Remix Studio agent). Only run it to remove that
-- feature for good; a code revert alone is enough to switch it off, because
-- the code treats a missing table as "not available".
--
-- What it removes: the campaign_remix_runs table (which request was sent to
-- the studio for which deliverable) and campaigns.production. The studio's
-- own projects, jobs, versions and the files already delivered are untouched.
--
-- It refuses to run while a campaign made by the agent is still open
-- (before delivery): finish or cancel those first, or they would be left
-- with no creator and no agent. Delivered ones are fine: they keep their
-- files, rights records and library copies. Safe to run twice.

do $$
declare
  open_agent_campaigns integer := 0;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'campaigns' and column_name = 'production'
  ) then
    execute $q$
      select count(*) from public.campaigns
      where production = 'agent'
        and status not in ('delivered', 'completed', 'cancelled')
    $q$ into open_agent_campaigns;
  end if;
  if open_agent_campaigns > 0 then
    raise exception 'Rollback stopped: % campaign(s) made by the Remix Studio agent are still open. Finish or cancel them first (select id, name, status from campaigns where production = ''agent'').', open_agent_campaigns;
  end if;
end $$;

drop table if exists public.campaign_remix_runs;

alter table public.campaigns drop constraint if exists campaigns_production_check;
alter table public.campaigns drop column if exists production;

-- Check: both are gone.
select
  to_regclass('public.campaign_remix_runs') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'production')
  as ok;

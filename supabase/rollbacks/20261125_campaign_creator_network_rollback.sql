-- Rollback of 20261125_campaign_creator_network.sql. Drops every account's "My creators" list and
-- any invites still waiting for a brief approval; quotes already made from invites stay.
alter table public.campaigns drop constraint if exists campaigns_creator_pool_check;
alter table public.campaigns drop column if exists creator_pool;
alter table public.campaigns drop column if exists invited_creator_ids;
drop table if exists public.campaign_team_members;

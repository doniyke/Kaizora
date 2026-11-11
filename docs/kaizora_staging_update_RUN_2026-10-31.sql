-- Kaizora staging update: run once. Safe to run twice.
--   1. Narration price row (starts at 0; the superadmin sets the price)
--   2. Remix assistant price row (starts at 0; the superadmin sets the price)
--   3. API keys limited to clients, and the client of a Remix project

-- ============================================================================
-- 20261112_remix_narration_price
-- ============================================================================
-- Remix Studio: price row for narration (a script read by an AI stock voice,
-- added to the project as an audio reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_narration', 'remix_project_narration', 0, 'Remix Project — Narration', 'Music', 29)
on conflict (id) do nothing;


-- ============================================================================
-- 20261113_remix_agent_chat_price
-- ============================================================================
-- Remix Studio: price row for one Remix assistant message (Gemini, with the
-- project's images attached). Starts at 0 credits (free): the superadmin sets
-- the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_agent_chat', 'remix_project_agent_chat', 0, 'Remix Project — Assistant message', 'Image', 30)
on conflict (id) do nothing;


-- ============================================================================
-- 20261114_agency_key_client_scope
-- ============================================================================
-- Agency API keys limited to some clients (§23 agents document: access
-- "scoped by workspace, client, and permitted action"), and the client a
-- Remix project belongs to. Run after 20261020_library_formats_clients.sql
-- and 20261029_remix_projects.sql. Safe to run twice.
--
--   enterprise_api_keys.client_names: null = every client (all existing keys
--     stay as they are); otherwise 1-20 exact client names from the library.
--   remix_projects.client_name: set when an agent with a client-limited key
--     creates a project. Projects without one are outside every client limit.

alter table public.enterprise_api_keys
  add column if not exists client_names text[];

alter table public.enterprise_api_keys
  drop constraint if exists enterprise_api_keys_client_names_check;
alter table public.enterprise_api_keys
  add constraint enterprise_api_keys_client_names_check
  check (client_names is null or cardinality(client_names) between 1 and 20);

alter table public.remix_projects
  add column if not exists client_name text;

alter table public.remix_projects
  drop constraint if exists remix_projects_client_name_check;
alter table public.remix_projects
  add constraint remix_projects_client_name_check
  check (client_name is null or char_length(client_name) between 1 and 80);

create index if not exists remix_projects_owner_client_idx
  on public.remix_projects (owner_id, client_name);


-- ============================================================================
-- Check: every line should say ok = true.
-- ============================================================================
select 'narration price' as item, exists (select 1 from public.credit_action_costs where id = 'remix_project_narration') as ok
union all
select 'assistant price', exists (select 1 from public.credit_action_costs where id = 'remix_project_agent_chat')
union all
select 'key client limits', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enterprise_api_keys' and column_name = 'client_names')
union all
select 'project client', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'client_name');

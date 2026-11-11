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

-- Check: both columns exist.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enterprise_api_keys' and column_name = 'client_names')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'client_name')
  as ok;

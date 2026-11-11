-- Remix Studio: price row for one Remix assistant message (Gemini, with the
-- project's images attached). Starts at 0 credits (free): the superadmin sets
-- the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_agent_chat', 'remix_project_agent_chat', 0, 'Remix Project — Assistant message', 'Image', 30)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_agent_chat') as ok;

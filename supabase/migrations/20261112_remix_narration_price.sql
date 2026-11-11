-- Remix Studio: price row for narration (a script read by an AI stock voice,
-- added to the project as an audio reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_narration', 'remix_project_narration', 0, 'Remix Project — Narration', 'Music', 29)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_narration') as ok;

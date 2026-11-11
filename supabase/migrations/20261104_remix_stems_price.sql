-- Remix Studio: price row for splitting an audio result into stems.
-- Starts at 0 credits (free): the superadmin sets the price in Credits & Usage.
-- Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_stems', 'remix_project_stems', 0, 'Remix Project — Stems', 'Music', 21)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_stems') as ok;

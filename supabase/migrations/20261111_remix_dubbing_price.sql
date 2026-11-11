-- Remix Studio: price row for dubbing (AI translation of the speech in an
-- audio/video result or reference, with voice consent). Starts at 0 credits
-- (free): the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_dubbing', 'remix_project_dubbing', 0, 'Remix Project — Dubbing', 'Music', 28)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_dubbing') as ok;

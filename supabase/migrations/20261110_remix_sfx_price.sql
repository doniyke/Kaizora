-- Remix Studio: price row for sound-effect separation (AI separation of a
-- named sound from an audio result or reference). Starts at 0 credits (free):
-- the superadmin sets the price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_sfx_separation', 'remix_project_sfx_separation', 0, 'Remix Project — Sound separation', 'Music', 27)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_sfx_separation') as ok;

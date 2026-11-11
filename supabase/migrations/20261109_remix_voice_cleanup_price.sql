-- Remix Studio: price row for voice cleanup (AI voice isolation of an audio
-- result or reference). Starts at 0 credits (free): the superadmin sets the
-- price in Credits & Usage. Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_voice_cleanup', 'remix_project_voice_cleanup', 0, 'Remix Project — Voice cleanup', 'Music', 26)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select exists (select 1 from public.credit_action_costs where id = 'remix_project_voice_cleanup') as ok;

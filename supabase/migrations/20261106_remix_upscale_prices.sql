-- Remix Studio: price rows for upscaling a result (superadmin edits them).
-- They start at 0 credits (free): the superadmin sets the prices in Credits &
-- Usage. Video prices are per started 5 seconds of the clip.
-- Safe to run twice.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_upscale_video_standard', 'remix_project_upscale_video_standard', 0,
   'Remix Project — Video upscale, Standard (per 5 s)', 'Video', 22),
  ('remix_project_upscale_video_premium', 'remix_project_upscale_video_premium', 0,
   'Remix Project — Video upscale, Premium (per 5 s)', 'Video', 23),
  ('remix_project_upscale_image', 'remix_project_upscale_image', 0,
   'Remix Project — Image upscale', 'Image', 24)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (select count(*) from public.credit_action_costs
        where id in ('remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image')) = 3 as ok;

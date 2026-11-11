-- Remix Studio: price rows for long videos (20, 25 and 30 seconds; Seedance 2.5
-- only). They start at 0, and for these rows 0 means "NOT OFFERED YET", not
-- free: the studio greys the lengths out and refuses them until the superadmin
-- sets a price in Credits & Usage. Safe to run twice; never overwrites a price.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_20s',  'remix_project_video_480p_20s',  0, 'Remix Project — Video 480p (20s) · 0 = not offered',  'Video', 31),
  ('remix_project_video_480p_25s',  'remix_project_video_480p_25s',  0, 'Remix Project — Video 480p (25s) · 0 = not offered',  'Video', 32),
  ('remix_project_video_480p_30s',  'remix_project_video_480p_30s',  0, 'Remix Project — Video 480p (30s) · 0 = not offered',  'Video', 33),
  ('remix_project_video_720p_20s',  'remix_project_video_720p_20s',  0, 'Remix Project — Video 720p (20s) · 0 = not offered',  'Video', 34),
  ('remix_project_video_720p_25s',  'remix_project_video_720p_25s',  0, 'Remix Project — Video 720p (25s) · 0 = not offered',  'Video', 35),
  ('remix_project_video_720p_30s',  'remix_project_video_720p_30s',  0, 'Remix Project — Video 720p (30s) · 0 = not offered',  'Video', 36),
  ('remix_project_video_1080p_20s', 'remix_project_video_1080p_20s', 0, 'Remix Project — Video 1080p (20s) · 0 = not offered', 'Video', 37),
  ('remix_project_video_1080p_25s', 'remix_project_video_1080p_25s', 0, 'Remix Project — Video 1080p (25s) · 0 = not offered', 'Video', 38),
  ('remix_project_video_1080p_30s', 'remix_project_video_1080p_30s', 0, 'Remix Project — Video 1080p (30s) · 0 = not offered', 'Video', 39)
on conflict (id) do nothing;

-- Check: should list 9 rows.
select id, credits from public.credit_action_costs where id like 'remix_project_video_%p_%0s' and id ~ '_(20|25|30)s$' order by sort_order;

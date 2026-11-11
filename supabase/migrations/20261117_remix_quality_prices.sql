-- Remix Studio: price rows for the Budget and Standard quality choices
-- (Charles 2026-11-07: "the user doesn't have a way to switch between premium
-- and budget friendly generations"). Premium keeps the existing rows.
--   Budget video   = Seedance 2.0 at 480p   (key ..._budget)
--   Standard video = Seedance 2.0 at the chosen size (key ..._standard)
--   Budget image   = Nano Banana 2.1        (key ..._budget)
-- Videos over 15 s are always Premium (only Seedance 2.5 makes them).
-- Rows start at 0 (free) until the superadmin sets a price in Credits & Usage.
-- Safe to run twice; never overwrites a price.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_5s_budget', 'remix_project_video_480p_5s_budget', 0, 'Remix Project — Video Budget 480p (5s) · 0 = free until priced', 'Video', 40),
  ('remix_project_video_480p_10s_budget', 'remix_project_video_480p_10s_budget', 0, 'Remix Project — Video Budget 480p (10s) · 0 = free until priced', 'Video', 41),
  ('remix_project_video_480p_15s_budget', 'remix_project_video_480p_15s_budget', 0, 'Remix Project — Video Budget 480p (15s) · 0 = free until priced', 'Video', 42),
  ('remix_project_video_480p_5s_standard', 'remix_project_video_480p_5s_standard', 0, 'Remix Project — Video Standard 480p (5s) · 0 = free until priced', 'Video', 43),
  ('remix_project_video_480p_10s_standard', 'remix_project_video_480p_10s_standard', 0, 'Remix Project — Video Standard 480p (10s) · 0 = free until priced', 'Video', 44),
  ('remix_project_video_480p_15s_standard', 'remix_project_video_480p_15s_standard', 0, 'Remix Project — Video Standard 480p (15s) · 0 = free until priced', 'Video', 45),
  ('remix_project_video_720p_5s_standard', 'remix_project_video_720p_5s_standard', 0, 'Remix Project — Video Standard 720p (5s) · 0 = free until priced', 'Video', 46),
  ('remix_project_video_720p_10s_standard', 'remix_project_video_720p_10s_standard', 0, 'Remix Project — Video Standard 720p (10s) · 0 = free until priced', 'Video', 47),
  ('remix_project_video_720p_15s_standard', 'remix_project_video_720p_15s_standard', 0, 'Remix Project — Video Standard 720p (15s) · 0 = free until priced', 'Video', 48),
  ('remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_5s_standard', 0, 'Remix Project — Video Standard 1080p (5s) · 0 = free until priced', 'Video', 49),
  ('remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_10s_standard', 0, 'Remix Project — Video Standard 1080p (10s) · 0 = free until priced', 'Video', 50),
  ('remix_project_video_1080p_15s_standard', 'remix_project_video_1080p_15s_standard', 0, 'Remix Project — Video Standard 1080p (15s) · 0 = free until priced', 'Video', 51),
  ('remix_image_budget', 'remix_image_budget', 0, 'Remix Project — Image Budget 1K · 0 = free until priced', 'Image', 52),
  ('remix_image_2k_budget', 'remix_image_2k_budget', 0, 'Remix Project — Image Budget 2K · 0 = free until priced', 'Image', 53),
  ('remix_image_4k_budget', 'remix_image_4k_budget', 0, 'Remix Project — Image Budget 4K · 0 = free until priced', 'Image', 54)
on conflict (id) do nothing;

-- Check: should list 15 rows.
select id, credits from public.credit_action_costs where id like 'remix_%_budget' or id like 'remix_%_standard' order by sort_order;

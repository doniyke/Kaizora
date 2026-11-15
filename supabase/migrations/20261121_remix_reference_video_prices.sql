-- Remix Studio: a price for each second of reference video sent with a new video
-- (Charles 2026-11-15: "Maybe adding the video reference add additional costs but we
-- need to account for it when we set the final credit allocation"). fal bills the
-- seconds of every reference video it is sent as well as the video it makes; his
-- Budget test that day: 10 s made from a 10 s clip cost $2.00, 20 billed seconds.
-- Each reference video is cut to the video's length first. Clip edits are not
-- affected (the clip is already in their price).
--   Budget   (Wan 2.7, $0.10 per input second)    2 credits a second
--   Standard (Kling 4.0, $0.094 per input second) 2 credits a second
--   Premium  (Seedance 2.5, $0.2838 a second)     6 credits a second
-- About 2× fal's price at the cheapest credits ($0.096, Pro pack). Superadmin can
-- change them in Credits & Usage; 0 means reference videos add nothing.
-- Safe to run twice; never overwrites a price.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_reference_video_second_budget', 'remix_reference_video_second_budget', 2, 'Remix Project — Reference video, Budget (per second sent)', 'Video', 60),
  ('remix_reference_video_second_standard', 'remix_reference_video_second_standard', 2, 'Remix Project — Reference video, Standard (per second sent)', 'Video', 61),
  ('remix_reference_video_second', 'remix_reference_video_second', 6, 'Remix Project — Reference video, Premium (per second sent)', 'Video', 62)
on conflict (id) do nothing;

-- Check: should list 3 rows.
select id, credits from public.credit_action_costs where id like 'remix_reference_video_second%' order by sort_order;

-- Remix Studio: video remixes
--
-- 1. Video references store their measured length (the video model needs
--    reference videos to add up to 2–15 seconds).
-- 2. Prices for project video remixes: fixed tiers of 5 / 10 / 15 seconds for
--    each resolution. Superadmin edits them on Credits & Usage like every
--    other action cost.
--
-- Depends on: remix_studio_setup.sql. Run once. Safe to re-run.

alter table public.remix_references
  add column if not exists duration_seconds numeric(6, 2)
    check (duration_seconds is null or duration_seconds > 0);

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_5s',   'remix_project_video_480p_5s',   20,  'Remix Project — Video 480p (5s)',   'Video', 11),
  ('remix_project_video_480p_10s',  'remix_project_video_480p_10s',  35,  'Remix Project — Video 480p (10s)',  'Video', 12),
  ('remix_project_video_480p_15s',  'remix_project_video_480p_15s',  50,  'Remix Project — Video 480p (15s)',  'Video', 13),
  ('remix_project_video_720p_5s',   'remix_project_video_720p_5s',   30,  'Remix Project — Video 720p (5s)',   'Video', 14),
  ('remix_project_video_720p_10s',  'remix_project_video_720p_10s',  50,  'Remix Project — Video 720p (10s)',  'Video', 15),
  ('remix_project_video_720p_15s',  'remix_project_video_720p_15s',  70,  'Remix Project — Video 720p (15s)',  'Video', 16),
  ('remix_project_video_1080p_5s',  'remix_project_video_1080p_5s',  60,  'Remix Project — Video 1080p (5s)',  'Video', 17),
  ('remix_project_video_1080p_10s', 'remix_project_video_1080p_10s', 100, 'Remix Project — Video 1080p (10s)', 'Video', 18),
  ('remix_project_video_1080p_15s', 'remix_project_video_1080p_15s', 140, 'Remix Project — Video 1080p (15s)', 'Video', 19)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'remix_references' and column_name = 'duration_seconds')
  and (select count(*) = 9 from public.credit_action_costs where id like 'remix_project_video_%')
) as ok;

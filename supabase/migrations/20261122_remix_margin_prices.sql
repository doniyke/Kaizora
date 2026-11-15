-- Remix Studio prices with a margin floor (Charles 2026-11-15: "we can't ever lose on credits. We
-- always have to have a margin of 30-40 percent"). Every price keeps at least 40% at the cheapest
-- credit we sell (Pro annual: $1,200 for 1,300 credits a month, $0.077), so packs and monthly plans
-- keep 50% or more. Before: Premium 720p video 23% at that credit, Standard 480p clip edits 19%, and
-- captions, voice cleanup, sound separation, dubbing, narration, the three upscales and agent
-- messages were free (0 credits) while fal and Gemini still charged for them.
--
-- The list, with what each row costs us at worst, is lib/remix/marginRules.ts (tests hold every row
-- to 40%). Dubbing is now per started minute (lib/remix/dubbing.ts). Unverified until an invoice:
-- Seedance at 1080p (no published price) and agent messages (Gemini price doubles 2026-12-01).
--
-- Sets every Remix price, so it also fills a production database that never had the rows.
-- Overwrites the current prices: supabase/rollbacks/20261122_remix_margin_prices_rollback.sql puts
-- back the staging prices of 2026-11-15.

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_video_480p_5s', 'remix_project_video_480p_5s', 35, 'Remix Project — Video 480p (5s)', 'Video', 100),
  ('remix_project_video_480p_10s', 'remix_project_video_480p_10s', 70, 'Remix Project — Video 480p (10s)', 'Video', 101),
  ('remix_project_video_480p_15s', 'remix_project_video_480p_15s', 105, 'Remix Project — Video 480p (15s)', 'Video', 102),
  ('remix_project_video_480p_20s', 'remix_project_video_480p_20s', 140, 'Remix Project — Video 480p (20s)', 'Video', 103),
  ('remix_project_video_480p_25s', 'remix_project_video_480p_25s', 175, 'Remix Project — Video 480p (25s)', 'Video', 104),
  ('remix_project_video_480p_30s', 'remix_project_video_480p_30s', 210, 'Remix Project — Video 480p (30s)', 'Video', 105),
  ('remix_project_video_720p_5s', 'remix_project_video_720p_5s', 55, 'Remix Project — Video 720p (5s)', 'Video', 106),
  ('remix_project_video_720p_10s', 'remix_project_video_720p_10s', 110, 'Remix Project — Video 720p (10s)', 'Video', 107),
  ('remix_project_video_720p_15s', 'remix_project_video_720p_15s', 165, 'Remix Project — Video 720p (15s)', 'Video', 108),
  ('remix_project_video_720p_20s', 'remix_project_video_720p_20s', 220, 'Remix Project — Video 720p (20s)', 'Video', 109),
  ('remix_project_video_720p_25s', 'remix_project_video_720p_25s', 275, 'Remix Project — Video 720p (25s)', 'Video', 110),
  ('remix_project_video_720p_30s', 'remix_project_video_720p_30s', 330, 'Remix Project — Video 720p (30s)', 'Video', 111),
  ('remix_project_video_1080p_5s', 'remix_project_video_1080p_5s', 90, 'Remix Project — Video 1080p (5s)', 'Video', 112),
  ('remix_project_video_1080p_10s', 'remix_project_video_1080p_10s', 180, 'Remix Project — Video 1080p (10s)', 'Video', 113),
  ('remix_project_video_1080p_15s', 'remix_project_video_1080p_15s', 270, 'Remix Project — Video 1080p (15s)', 'Video', 114),
  ('remix_project_video_1080p_20s', 'remix_project_video_1080p_20s', 360, 'Remix Project — Video 1080p (20s)', 'Video', 115),
  ('remix_project_video_1080p_25s', 'remix_project_video_1080p_25s', 450, 'Remix Project — Video 1080p (25s)', 'Video', 116),
  ('remix_project_video_1080p_30s', 'remix_project_video_1080p_30s', 540, 'Remix Project — Video 1080p (30s)', 'Video', 117),
  ('remix_project_video_480p_5s_standard', 'remix_project_video_480p_5s_standard', 35, 'Remix Project — Video Standard 480p (5s)', 'Video', 118),
  ('remix_project_video_480p_10s_standard', 'remix_project_video_480p_10s_standard', 70, 'Remix Project — Video Standard 480p (10s)', 'Video', 119),
  ('remix_project_video_480p_15s_standard', 'remix_project_video_480p_15s_standard', 105, 'Remix Project — Video Standard 480p (15s)', 'Video', 120),
  ('remix_project_video_720p_5s_standard', 'remix_project_video_720p_5s_standard', 35, 'Remix Project — Video Standard 720p (5s)', 'Video', 121),
  ('remix_project_video_720p_10s_standard', 'remix_project_video_720p_10s_standard', 70, 'Remix Project — Video Standard 720p (10s)', 'Video', 122),
  ('remix_project_video_720p_15s_standard', 'remix_project_video_720p_15s_standard', 105, 'Remix Project — Video Standard 720p (15s)', 'Video', 123),
  ('remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_5s_standard', 70, 'Remix Project — Video Standard 1080p (5s)', 'Video', 124),
  ('remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_10s_standard', 140, 'Remix Project — Video Standard 1080p (10s)', 'Video', 125),
  ('remix_project_video_1080p_15s_standard', 'remix_project_video_1080p_15s_standard', 210, 'Remix Project — Video Standard 1080p (15s)', 'Video', 126),
  ('remix_project_video_480p_5s_budget', 'remix_project_video_480p_5s_budget', 11, 'Remix Project — Video Budget 480p (5s)', 'Video', 127),
  ('remix_project_video_480p_10s_budget', 'remix_project_video_480p_10s_budget', 22, 'Remix Project — Video Budget 480p (10s)', 'Video', 128),
  ('remix_project_video_480p_15s_budget', 'remix_project_video_480p_15s_budget', 33, 'Remix Project — Video Budget 480p (15s)', 'Video', 129),
  ('remix_reference_video_second_budget', 'remix_reference_video_second_budget', 3, 'Remix Project — Reference video, Budget (per second sent)', 'Video', 130),
  ('remix_reference_video_second_standard', 'remix_reference_video_second_standard', 4, 'Remix Project — Reference video, Standard (per second sent)', 'Video', 131),
  ('remix_reference_video_second', 'remix_reference_video_second', 7, 'Remix Project — Reference video, Premium (per second sent)', 'Video', 132),
  ('remix_image', 'remix_image', 4, 'Remix Project — Image 1K (per picture)', 'Image', 133),
  ('remix_image_2k', 'remix_image_2k', 4, 'Remix Project — Image 2K (per picture)', 'Image', 134),
  ('remix_image_4k', 'remix_image_4k', 7, 'Remix Project — Image 4K (per picture)', 'Image', 135),
  ('remix_image_budget', 'remix_image_budget', 3, 'Remix Project — Image Budget 1K (per picture)', 'Image', 136),
  ('remix_image_2k_budget', 'remix_image_2k_budget', 3, 'Remix Project — Image Budget 2K (per picture)', 'Image', 137),
  ('remix_image_4k_budget', 'remix_image_4k_budget', 4, 'Remix Project — Image Budget 4K (per picture)', 'Image', 138),
  ('remix_project_audio', 'remix_project_audio', 10, 'Remix Project — Audio (per track)', 'Music', 139),
  ('remix_project_stems', 'remix_project_stems', 10, 'Remix Project — Stems (per split)', 'Music', 140),
  ('remix_project_captions', 'remix_project_captions', 2, 'Remix Project — Captions (per video)', 'Music', 141),
  ('remix_project_voice_cleanup', 'remix_project_voice_cleanup', 13, 'Remix Project — Voice cleanup (per file, up to 6 min)', 'Music', 142),
  ('remix_project_sfx_separation', 'remix_project_sfx_separation', 13, 'Remix Project — Sound separation (per file, up to 6 min)', 'Music', 143),
  ('remix_project_dubbing', 'remix_project_dubbing', 13, 'Remix Project — Dubbing (per started minute)', 'Music', 144),
  ('remix_project_narration', 'remix_project_narration', 11, 'Remix Project — Narration (per script, up to 5,000 characters)', 'Music', 145),
  ('remix_project_upscale_video_standard', 'remix_project_upscale_video_standard', 4, 'Remix Project — Upscale video, Standard (per 5 s)', 'Video', 146),
  ('remix_project_upscale_video_premium', 'remix_project_upscale_video_premium', 29, 'Remix Project — Upscale video, Premium (per 5 s)', 'Video', 147),
  ('remix_project_upscale_image', 'remix_project_upscale_image', 2, 'Remix Project — Upscale image (per picture)', 'Image', 148),
  ('remix_project_agent_chat', 'remix_project_agent_chat', 2, 'Remix Project — Agent message', 'Sparkles', 149)
on conflict (id) do update set credits = excluded.credits, note = excluded.note, updated_at = now();

-- Check: should list 50 rows with the prices above.
select id, credits from public.credit_action_costs where id in ('remix_project_video_480p_5s', 'remix_project_video_480p_10s', 'remix_project_video_480p_15s', 'remix_project_video_480p_20s', 'remix_project_video_480p_25s', 'remix_project_video_480p_30s', 'remix_project_video_720p_5s', 'remix_project_video_720p_10s', 'remix_project_video_720p_15s', 'remix_project_video_720p_20s', 'remix_project_video_720p_25s', 'remix_project_video_720p_30s', 'remix_project_video_1080p_5s', 'remix_project_video_1080p_10s', 'remix_project_video_1080p_15s', 'remix_project_video_1080p_20s', 'remix_project_video_1080p_25s', 'remix_project_video_1080p_30s', 'remix_project_video_480p_5s_standard', 'remix_project_video_480p_10s_standard', 'remix_project_video_480p_15s_standard', 'remix_project_video_720p_5s_standard', 'remix_project_video_720p_10s_standard', 'remix_project_video_720p_15s_standard', 'remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_15s_standard', 'remix_project_video_480p_5s_budget', 'remix_project_video_480p_10s_budget', 'remix_project_video_480p_15s_budget', 'remix_reference_video_second_budget', 'remix_reference_video_second_standard', 'remix_reference_video_second', 'remix_image', 'remix_image_2k', 'remix_image_4k', 'remix_image_budget', 'remix_image_2k_budget', 'remix_image_4k_budget', 'remix_project_audio', 'remix_project_stems', 'remix_project_captions', 'remix_project_voice_cleanup', 'remix_project_sfx_separation', 'remix_project_dubbing', 'remix_project_narration', 'remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image', 'remix_project_agent_chat') order by sort_order;

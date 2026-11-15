-- ROLLBACK for supabase/migrations/20261122_remix_margin_prices.sql: puts back the staging prices of
-- 2026-11-15 (read from staging that day) for the 34 rows the migration changed. Revert the code
-- first if dubbing should go back to one flat price. Safe to run twice.

update public.credit_action_costs set credits = 20, updated_at = now() where id = 'remix_project_video_480p_5s';
update public.credit_action_costs set credits = 40, updated_at = now() where id = 'remix_project_video_480p_10s';
update public.credit_action_costs set credits = 60, updated_at = now() where id = 'remix_project_video_480p_15s';
update public.credit_action_costs set credits = 80, updated_at = now() where id = 'remix_project_video_480p_20s';
update public.credit_action_costs set credits = 100, updated_at = now() where id = 'remix_project_video_480p_25s';
update public.credit_action_costs set credits = 120, updated_at = now() where id = 'remix_project_video_480p_30s';
update public.credit_action_costs set credits = 40, updated_at = now() where id = 'remix_project_video_720p_5s';
update public.credit_action_costs set credits = 80, updated_at = now() where id = 'remix_project_video_720p_10s';
update public.credit_action_costs set credits = 120, updated_at = now() where id = 'remix_project_video_720p_15s';
update public.credit_action_costs set credits = 160, updated_at = now() where id = 'remix_project_video_720p_20s';
update public.credit_action_costs set credits = 200, updated_at = now() where id = 'remix_project_video_720p_25s';
update public.credit_action_costs set credits = 240, updated_at = now() where id = 'remix_project_video_720p_30s';
update public.credit_action_costs set credits = 15, updated_at = now() where id = 'remix_project_video_480p_5s_standard';
update public.credit_action_costs set credits = 30, updated_at = now() where id = 'remix_project_video_480p_10s_standard';
update public.credit_action_costs set credits = 45, updated_at = now() where id = 'remix_project_video_480p_15s_standard';
update public.credit_action_costs set credits = 30, updated_at = now() where id = 'remix_project_video_720p_5s_standard';
update public.credit_action_costs set credits = 60, updated_at = now() where id = 'remix_project_video_720p_10s_standard';
update public.credit_action_costs set credits = 90, updated_at = now() where id = 'remix_project_video_720p_15s_standard';
update public.credit_action_costs set credits = 10, updated_at = now() where id = 'remix_project_video_480p_5s_budget';
update public.credit_action_costs set credits = 20, updated_at = now() where id = 'remix_project_video_480p_10s_budget';
update public.credit_action_costs set credits = 30, updated_at = now() where id = 'remix_project_video_480p_15s_budget';
update public.credit_action_costs set credits = 2, updated_at = now() where id = 'remix_reference_video_second_budget';
update public.credit_action_costs set credits = 2, updated_at = now() where id = 'remix_reference_video_second_standard';
update public.credit_action_costs set credits = 6, updated_at = now() where id = 'remix_reference_video_second';
update public.credit_action_costs set credits = 6, updated_at = now() where id = 'remix_image_4k';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_captions';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_voice_cleanup';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_sfx_separation';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_dubbing';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_narration';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_upscale_video_standard';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_upscale_video_premium';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_upscale_image';
update public.credit_action_costs set credits = 0, updated_at = now() where id = 'remix_project_agent_chat';

select id, credits from public.credit_action_costs where id in ('remix_project_video_480p_5s', 'remix_project_video_480p_10s', 'remix_project_video_480p_15s', 'remix_project_video_480p_20s', 'remix_project_video_480p_25s', 'remix_project_video_480p_30s', 'remix_project_video_720p_5s', 'remix_project_video_720p_10s', 'remix_project_video_720p_15s', 'remix_project_video_720p_20s', 'remix_project_video_720p_25s', 'remix_project_video_720p_30s', 'remix_project_video_480p_5s_standard', 'remix_project_video_480p_10s_standard', 'remix_project_video_480p_15s_standard', 'remix_project_video_720p_5s_standard', 'remix_project_video_720p_10s_standard', 'remix_project_video_720p_15s_standard', 'remix_project_video_480p_5s_budget', 'remix_project_video_480p_10s_budget', 'remix_project_video_480p_15s_budget', 'remix_reference_video_second_budget', 'remix_reference_video_second_standard', 'remix_reference_video_second', 'remix_image_4k', 'remix_project_captions', 'remix_project_voice_cleanup', 'remix_project_sfx_separation', 'remix_project_dubbing', 'remix_project_narration', 'remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image', 'remix_project_agent_chat') order by id;

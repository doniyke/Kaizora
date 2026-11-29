-- Which Remix Studio / campaign migrations does this database have? (2026-11-17; through 20261201 on 2026-11-29)
--
-- Supabase → SQL Editor → paste → Run, on PRODUCTION (or staging). Read only: it changes nothing.
-- One row per migration; ok = false means it hasn't been run. Run the missing ones from
-- supabase/migrations/ in number order (each file is safe to run again), then run this again.
-- 20261027–20261029 are also in supabase/remix_studio_setup.sql (one file with a pre-flight check).

with c as (
  select table_name, column_name from information_schema.columns where table_schema = 'public'
), f as (
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
), k as (
  select id, credits from public.credit_action_costs
)
select migration, ok
from (values
  ('20261027_remix_credit_reservations', to_regclass('public.remix_credit_reservations') is not null and exists (select 1 from f where proname = 'kaizora_reserve_remix_credits')),
  ('20261028_remix_outputs_bucket', exists (select 1 from storage.buckets where id = 'remix-outputs')),
  ('20261029_remix_projects', to_regclass('public.remix_versions') is not null and to_regclass('public.remix_jobs') is not null),
  ('20261030_remix_output_retention', exists (select 1 from f where proname = 'remix_expired_outputs')),
  ('20261031_remix_video', exists (select 1 from c where table_name = 'remix_references' and column_name = 'duration_seconds') and exists (select 1 from k where id = 'remix_project_video_480p_5s')),
  ('20261101_remix_audio', exists (select 1 from c where table_name = 'remix_references' and column_name = 'voice_consent') and exists (select 1 from k where id = 'remix_project_audio')),
  ('20261102_remix_listing_block', exists (select 1 from pg_trigger where tgname = 'assets_enforce_remix_listing_block')),
  ('20261103_marketplace_projects', to_regclass('public.mp_projects') is not null and to_regclass('public.creator_profiles') is not null and exists (select 1 from c where table_name = 'remix_projects' and column_name = 'mp_project_id')),
  ('20261104_remix_stems_price', exists (select 1 from k where id = 'remix_project_stems')),
  ('20261105_remix_dl_pricing', exists (select 1 from c where table_name = 'remix_projects' and column_name = 'decision_layer_pricing')),
  ('20261106_remix_upscale_prices', exists (select 1 from k where id = 'remix_project_upscale_image')),
  ('20261107_remix_saved_subjects', to_regclass('public.remix_saved_subjects') is not null),
  ('20261108_remix_captions_price', exists (select 1 from k where id = 'remix_project_captions')),
  ('20261109_remix_voice_cleanup_price', exists (select 1 from k where id = 'remix_project_voice_cleanup')),
  ('20261110_remix_sfx_price', exists (select 1 from k where id = 'remix_project_sfx_separation')),
  ('20261111_remix_dubbing_price', exists (select 1 from k where id = 'remix_project_dubbing')),
  ('20261112_remix_narration_price', exists (select 1 from k where id = 'remix_project_narration')),
  ('20261113_remix_agent_chat_price', exists (select 1 from k where id = 'remix_project_agent_chat')),
  ('20261114_agency_key_client_scope', exists (select 1 from c where table_name = 'enterprise_api_keys' and column_name = 'client_names')),
  ('20261115_remix_long_video_prices', exists (select 1 from k where id = 'remix_project_video_480p_20s')),
  ('20261116_remix_agent_memory', to_regclass('public.remix_agent_memory') is not null),
  ('20261117_remix_quality_prices', exists (select 1 from k where id = 'remix_image_budget')),
  ('20261118_campaign_remix_runs', to_regclass('public.campaign_remix_runs') is not null and exists (select 1 from c where table_name = 'campaigns' and column_name = 'production')),
  ('20261119_remix_prompt_history', to_regclass('public.remix_prompt_history') is not null),
  ('20261120_remix_creator_style', to_regclass('public.remix_creator_style') is not null),
  ('20261121_remix_reference_video_prices', exists (select 1 from k where id = 'remix_reference_video_second')),
  ('20261122_remix_margin_prices', exists (select 1 from k where id = 'remix_project_video_480p_5s' and credits = 35)),
  ('20261123_campaign_cancellations', to_regclass('public.campaign_cancellations') is not null and exists (select 1 from c where table_name = 'campaign_payments' and column_name = 'payout_cents')),
  ('20261124_campaign_piece_payouts', to_regclass('public.campaign_piece_payouts') is not null and exists (select 1 from c where table_name = 'campaign_cancellations' and column_name = 'escalation_note')),
  ('20261125_campaign_creator_network', to_regclass('public.campaign_team_members') is not null and exists (select 1 from c where table_name = 'campaigns' and column_name = 'invited_creator_ids')),
  -- A data fix: ok once no studio voice is logged at the inflated (1,000×) cost.
  ('20261126_studio_voice_cost_fix', not exists (select 1 from public.ai_usage_logs where feature = 'remix_studio_voice' and model = 'fal-ai/elevenlabs/tts/eleven-v3' and cost_usd >= 1)),
  ('20261127_remix_lipsync_price', exists (select 1 from k where id = 'remix_project_lipsync')),
  -- Every account gets its profile on sign-up (the trigger on auth.users, and the helper it uses).
  ('20261128_profile_on_signup', exists (select 1 from f where proname = 'handle_new_user_profile') and exists (select 1 from f where proname = 'kaizora_birth_date')
    and exists (select 1 from pg_trigger where tgname = 'on_auth_user_created_make_profile' and tgrelid = 'auth.users'::regclass)),
  -- The Enterprise workspace by client and brand: the brand kit, clients on Studio projects, Decision Layer
  -- runs and client links, and the four client functions.
  ('20261129_enterprise_workspace', exists (select 1 from c where table_name = 'campaign_brands' and column_name = 'colors')
    and exists (select 1 from c where table_name = 'decision_layer_evaluations' and column_name = 'client_name')
    and exists (select 1 from f where proname = 'enterprise_rename_client') and exists (select 1 from f where proname = 'enterprise_remove_client')),
  -- Team seats and roles, the activity log, SSO, approvals, client feedback on links, training progress.
  ('20261130_enterprise_teams_control', to_regclass('public.enterprise_members') is not null and to_regclass('public.enterprise_audit_log') is not null
    and to_regclass('public.enterprise_approvals') is not null and exists (select 1 from c where table_name = 'library_share_links' and column_name = 'allow_feedback')),
  -- Reports, post performance, whole-campaign localization, creative tests, Figma as a source.
  ('20261201_enterprise_reports_scale', exists (select 1 from f where proname = 'enterprise_report') and to_regclass('public.enterprise_localizations') is not null
    and exists (select 1 from c where table_name = 'campaign_posts' and column_name = 'metrics'))
) as m(migration, ok)
order by migration;

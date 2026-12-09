-- Undo 20261210_credit_rescale.sql, for use right after it if the release is rolled back. Every amount it multiplied
-- by 5.4 (rounded up) is divided by 5.4 here (rounded down), which gives back exactly what was there; credits
-- bought or spent since then are converted at the same rate. Packs, plans and the price list go back to their
-- values of 2026-12-09. Does nothing unless the rescale ran; removes its marker so it could run again.

do $undo$
begin
  if not exists (select 1 from public.platform_settings where key = 'credit_rescale_20261210') then
    raise notice 'Credits were never rescaled on this database: nothing to undo.';
    return;
  end if;

  update public.user_credits set
    purchased_credits = floor(coalesce(purchased_credits, 0) * 10 / 54.0)::integer,
    subscription_credits = floor(coalesce(subscription_credits, 0) * 10 / 54.0)::integer,
    bonus_credits = floor(coalesce(bonus_credits, 0) * 10 / 54.0)::integer,
    balance = (
      floor(coalesce(purchased_credits, 0) * 10 / 54.0)
      + floor(coalesce(subscription_credits, 0) * 10 / 54.0)
      + floor(coalesce(bonus_credits, 0) * 10 / 54.0)
    )::integer,
    total_purchased = floor(coalesce(total_purchased, 0) * 10 / 54.0)::integer,
    total_spent = floor(coalesce(total_spent, 0) * 10 / 54.0)::integer,
    updated_at = now();

  update public.remix_credit_reservations set
    amount = floor(amount * 10 / 54.0)::integer,
    bonus_debit = floor(bonus_debit * 10 / 54.0)::integer,
    subscription_debit = floor(subscription_debit * 10 / 54.0)::integer,
    purchased_debit = floor(purchased_debit * 10 / 54.0)::integer
  where status = 'reserved';

  update public.credit_plans set
    features = case when features is null then null else array(
      select regexp_replace(f, '^\s*' || to_char(credit_plans.credits, 'FM999,999') || '\s+monthly credits', floor(credit_plans.credits * 10 / 54.0)::text || ' monthly credits')
      from unnest(features) with ordinality as u(f, n)
      order by n
    ) end,
    credits = floor(credits * 10 / 54.0)::integer,
    updated_at = now();

  update public.user_credit_subscriptions set
    credits_per_cycle = floor(credits_per_cycle * 10 / 54.0)::integer,
    updated_at = now()
  where credits_per_cycle > 0;

  update public.credit_packs p set price = v.price, credits = v.credits, features = jsonb_build_array(v.feature), updated_at = now()
  from (values
    ('starter_creator', 25, 200, '100 credits, Credits valid 30 days'),
    ('creator', 75, 700, '350 credits, Credits valid 30 days'),
    ('pro', 125, 1300, '1,000 credits, Credits valid 30 days')
  ) as v(id, price, credits, feature)
  where p.id = v.id;

  update public.credit_action_costs c set credits = v.credits, updated_at = now()
  from (values
    ('remix_project_video_480p_5s', 35),
    ('remix_project_video_480p_10s', 70),
    ('remix_project_video_480p_15s', 105),
    ('remix_project_video_480p_20s', 140),
    ('remix_project_video_480p_25s', 175),
    ('remix_project_video_480p_30s', 210),
    ('remix_project_video_720p_5s', 55),
    ('remix_project_video_720p_10s', 110),
    ('remix_project_video_720p_15s', 165),
    ('remix_project_video_720p_20s', 220),
    ('remix_project_video_720p_25s', 275),
    ('remix_project_video_720p_30s', 330),
    ('remix_project_video_1080p_5s', 90),
    ('remix_project_video_1080p_10s', 180),
    ('remix_project_video_1080p_15s', 270),
    ('remix_project_video_1080p_20s', 360),
    ('remix_project_video_1080p_25s', 450),
    ('remix_project_video_1080p_30s', 540),
    ('remix_project_video_480p_5s_standard', 35),
    ('remix_project_video_480p_10s_standard', 70),
    ('remix_project_video_480p_15s_standard', 105),
    ('remix_project_video_720p_5s_standard', 35),
    ('remix_project_video_720p_10s_standard', 70),
    ('remix_project_video_720p_15s_standard', 105),
    ('remix_project_video_1080p_5s_standard', 70),
    ('remix_project_video_1080p_10s_standard', 140),
    ('remix_project_video_1080p_15s_standard', 210),
    ('remix_project_video_480p_5s_budget', 15),
    ('remix_project_video_480p_10s_budget', 30),
    ('remix_project_video_480p_15s_budget', 45),
    ('remix_reference_video_second_budget', 3),
    ('remix_reference_video_second_standard', 4),
    ('remix_reference_video_second', 7),
    ('remix_image', 4),
    ('remix_image_2k', 4),
    ('remix_image_4k', 7),
    ('remix_image_budget', 3),
    ('remix_image_2k_budget', 3),
    ('remix_image_4k_budget', 4),
    ('remix_project_audio', 10),
    ('remix_project_stems', 10),
    ('remix_project_captions', 2),
    ('remix_project_voice_cleanup', 13),
    ('remix_project_sfx_separation', 13),
    ('remix_project_dubbing', 13),
    ('remix_project_lipsync', 2),
    ('remix_project_narration', 11),
    ('remix_project_upscale_video_standard', 4),
    ('remix_project_upscale_video_premium', 29),
    ('remix_project_upscale_image', 2),
    ('remix_project_agent_chat', 2)
  ) as v(id, credits)
  where c.id = v.id;
  update public.credit_action_costs set credits = floor(credits * 10 / 54.0)::integer, updated_at = now()
  where id not in ('remix_project_video_480p_5s', 'remix_project_video_480p_10s', 'remix_project_video_480p_15s', 'remix_project_video_480p_20s', 'remix_project_video_480p_25s', 'remix_project_video_480p_30s', 'remix_project_video_720p_5s', 'remix_project_video_720p_10s', 'remix_project_video_720p_15s', 'remix_project_video_720p_20s', 'remix_project_video_720p_25s', 'remix_project_video_720p_30s', 'remix_project_video_1080p_5s', 'remix_project_video_1080p_10s', 'remix_project_video_1080p_15s', 'remix_project_video_1080p_20s', 'remix_project_video_1080p_25s', 'remix_project_video_1080p_30s', 'remix_project_video_480p_5s_standard', 'remix_project_video_480p_10s_standard', 'remix_project_video_480p_15s_standard', 'remix_project_video_720p_5s_standard', 'remix_project_video_720p_10s_standard', 'remix_project_video_720p_15s_standard', 'remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_15s_standard', 'remix_project_video_480p_5s_budget', 'remix_project_video_480p_10s_budget', 'remix_project_video_480p_15s_budget', 'remix_reference_video_second_budget', 'remix_reference_video_second_standard', 'remix_reference_video_second', 'remix_image', 'remix_image_2k', 'remix_image_4k', 'remix_image_budget', 'remix_image_2k_budget', 'remix_image_4k_budget', 'remix_project_audio', 'remix_project_stems', 'remix_project_captions', 'remix_project_voice_cleanup', 'remix_project_sfx_separation', 'remix_project_dubbing', 'remix_project_lipsync', 'remix_project_narration', 'remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image', 'remix_project_agent_chat')
    and credits > 0;

  update public.balance_notification_settings set threshold = floor(threshold * 10 / 54.0)::integer, updated_at = now() where threshold > 0;
  update public.auto_topup_settings set threshold = floor(threshold * 10 / 54.0)::integer, updated_at = now() where threshold > 0;

  update public.platform_settings set value_number = floor(value_number * 10 / 54.0), updated_at = now() where key = 'signup_welcome_credits';
  delete from public.platform_settings where key = 'credit_rescale_20261210';
end
$undo$;

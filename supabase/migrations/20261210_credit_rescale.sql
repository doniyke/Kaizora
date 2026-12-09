-- The credit repricing (Charles 2026-12-05: packs $10 for 500, $30 for 1,500, $50 for 3,500 credits; "Yes proceed").
-- A credit is now worth about 5.4× less than before (the cheapest credit: $0.0769 on the Pro annual plan before,
-- $0.0143 now), so everything held in credits moves by exactly 5.4 (7,020 ÷ 1,300) in this one step, and nobody
-- loses what they paid for (lib/creditScale.ts):
--
--   1. every balance (all three buckets, and the lifetime totals), rounded up;
--   2. credits held for work in progress, so a refund gives back the same value;
--   3. the plans' monthly credits and each subscription's credits per cycle (prices stay: current subscribers pay
--      the same for 5.4× the credits);
--   4. the packs, in place (auto top-ups point at their ids);
--   5. the price of every task: video and picture prices at the 40% floor of the new cheapest credit (what Charles
--      was shown: a 10 s Budget video 120 credits, Standard 360, Premium 560, a picture 18), every other price
--      × 5.4 (the same dollar price as before) (lib/remix/marginRules.ts);
--   6. low-balance alerts and auto top-up thresholds;
--   7. welcome credits (50 → 270).
--
-- Runs once: it records platform_settings 'credit_rescale_20261210' and does nothing if that is there. Run it in
-- the same release as the code that reads the new prices. Undo: supabase/rollbacks/20261210_credit_rescale_rollback.sql.

do $rescale$
begin
  if exists (select 1 from public.platform_settings where key = 'credit_rescale_20261210') then
    raise notice 'Credits were already rescaled on this database: nothing to do.';
    return;
  end if;

  -- 1. Balances. A row from before the buckets keeps its credits in balance (lib/creditBuckets.ts reads it as
  --    purchased); it moves to purchased_credits here. The SET expressions all read the row as it was.
  update public.user_credits set
    purchased_credits = ceil(coalesce(purchased_credits, case when subscription_credits is null then balance else 0 end, 0) * 54 / 10.0)::integer,
    subscription_credits = ceil(coalesce(subscription_credits, 0) * 54 / 10.0)::integer,
    bonus_credits = ceil(coalesce(bonus_credits, 0) * 54 / 10.0)::integer,
    balance = (
      ceil(coalesce(purchased_credits, case when subscription_credits is null then balance else 0 end, 0) * 54 / 10.0)
      + ceil(coalesce(subscription_credits, 0) * 54 / 10.0)
      + ceil(coalesce(bonus_credits, 0) * 54 / 10.0)
    )::integer,
    total_purchased = ceil(coalesce(total_purchased, 0) * 54 / 10.0)::integer,
    total_spent = ceil(coalesce(total_spent, 0) * 54 / 10.0)::integer,
    updated_at = now();

  -- 2. Credits held for a generation still running: a refund puts these back.
  update public.remix_credit_reservations set
    amount = ceil(amount * 54 / 10.0)::integer,
    bonus_debit = ceil(bonus_debit * 54 / 10.0)::integer,
    subscription_debit = ceil(subscription_debit * 54 / 10.0)::integer,
    purchased_debit = ceil(purchased_debit * 54 / 10.0)::integer
  where status = 'reserved';

  -- 3. Plans: the same price for 5.4× the credits (200 → 1,080, 700 → 3,780, 1,300 → 7,020).
  update public.credit_plans set
    features = case when features is null then null else array(
      select regexp_replace(f, '^\s*' || credit_plans.credits::text || '\s+monthly credits', to_char(ceil(credit_plans.credits * 54 / 10.0), 'FM999,999') || ' monthly credits')
      from unnest(features) with ordinality as u(f, n)
      order by n
    ) end,
    credits = ceil(credits * 54 / 10.0)::integer,
    updated_at = now();

  -- Each subscription's credits per cycle, so the next renewal and an annual plan's monthly grant pay the new count.
  update public.user_credit_subscriptions set
    credits_per_cycle = ceil(credits_per_cycle * 54 / 10.0)::integer,
    updated_at = now()
  where credits_per_cycle > 0;

  -- 4. Packs, by their ids.
  update public.credit_packs p set
    price = v.price,
    credits = v.credits,
    features = jsonb_build_array(to_char(v.credits, 'FM999,999') || ' credits, Credits valid 30 days'),
    updated_at = now()
  from (values ('starter_creator', 10, 500), ('creator', 30, 1500), ('pro', 50, 3500)) as v(id, price, credits)
  where p.id = v.id;

  -- 5. Task prices: the list, then every other row × 5.4 (Decision Layer, the cinema tools, the first remix flow).
  update public.credit_action_costs c set credits = v.credits, updated_at = now()
  from (values
    ('remix_project_video_480p_5s', 185),
    ('remix_project_video_480p_10s', 370),
    ('remix_project_video_480p_15s', 555),
    ('remix_project_video_480p_20s', 740),
    ('remix_project_video_480p_25s', 925),
    ('remix_project_video_480p_30s', 1110),
    ('remix_project_video_720p_5s', 280),
    ('remix_project_video_720p_10s', 560),
    ('remix_project_video_720p_15s', 840),
    ('remix_project_video_720p_20s', 1120),
    ('remix_project_video_720p_25s', 1400),
    ('remix_project_video_720p_30s', 1680),
    ('remix_project_video_1080p_5s', 490),
    ('remix_project_video_1080p_10s', 980),
    ('remix_project_video_1080p_15s', 1470),
    ('remix_project_video_1080p_20s', 1960),
    ('remix_project_video_1080p_25s', 2450),
    ('remix_project_video_1080p_30s', 2940),
    ('remix_project_video_480p_5s_standard', 180),
    ('remix_project_video_480p_10s_standard', 360),
    ('remix_project_video_480p_15s_standard', 540),
    ('remix_project_video_720p_5s_standard', 180),
    ('remix_project_video_720p_10s_standard', 360),
    ('remix_project_video_720p_15s_standard', 540),
    ('remix_project_video_1080p_5s_standard', 380),
    ('remix_project_video_1080p_10s_standard', 760),
    ('remix_project_video_1080p_15s_standard', 1140),
    ('remix_project_video_480p_5s_budget', 60),
    ('remix_project_video_480p_10s_budget', 120),
    ('remix_project_video_480p_15s_budget', 180),
    ('remix_reference_video_second_budget', 12),
    ('remix_reference_video_second_standard', 22),
    ('remix_reference_video_second', 34),
    ('remix_image', 18),
    ('remix_image_2k', 18),
    ('remix_image_4k', 36),
    ('remix_image_budget', 7),
    ('remix_image_2k_budget', 7),
    ('remix_image_4k_budget', 16),
    ('remix_project_audio', 54),
    ('remix_project_stems', 54),
    ('remix_project_captions', 11),
    ('remix_project_voice_cleanup', 71),
    ('remix_project_sfx_separation', 71),
    ('remix_project_dubbing', 71),
    ('remix_project_lipsync', 11),
    ('remix_project_narration', 60),
    ('remix_project_upscale_video_standard', 22),
    ('remix_project_upscale_video_premium', 157),
    ('remix_project_upscale_image', 11),
    ('remix_project_agent_chat', 11)
  ) as v(id, credits)
  where c.id = v.id;
  update public.credit_action_costs set credits = ceil(credits * 54 / 10.0)::integer, updated_at = now()
  where id not in ('remix_project_video_480p_5s', 'remix_project_video_480p_10s', 'remix_project_video_480p_15s', 'remix_project_video_480p_20s', 'remix_project_video_480p_25s', 'remix_project_video_480p_30s', 'remix_project_video_720p_5s', 'remix_project_video_720p_10s', 'remix_project_video_720p_15s', 'remix_project_video_720p_20s', 'remix_project_video_720p_25s', 'remix_project_video_720p_30s', 'remix_project_video_1080p_5s', 'remix_project_video_1080p_10s', 'remix_project_video_1080p_15s', 'remix_project_video_1080p_20s', 'remix_project_video_1080p_25s', 'remix_project_video_1080p_30s', 'remix_project_video_480p_5s_standard', 'remix_project_video_480p_10s_standard', 'remix_project_video_480p_15s_standard', 'remix_project_video_720p_5s_standard', 'remix_project_video_720p_10s_standard', 'remix_project_video_720p_15s_standard', 'remix_project_video_1080p_5s_standard', 'remix_project_video_1080p_10s_standard', 'remix_project_video_1080p_15s_standard', 'remix_project_video_480p_5s_budget', 'remix_project_video_480p_10s_budget', 'remix_project_video_480p_15s_budget', 'remix_reference_video_second_budget', 'remix_reference_video_second_standard', 'remix_reference_video_second', 'remix_image', 'remix_image_2k', 'remix_image_4k', 'remix_image_budget', 'remix_image_2k_budget', 'remix_image_4k_budget', 'remix_project_audio', 'remix_project_stems', 'remix_project_captions', 'remix_project_voice_cleanup', 'remix_project_sfx_separation', 'remix_project_dubbing', 'remix_project_lipsync', 'remix_project_narration', 'remix_project_upscale_video_standard', 'remix_project_upscale_video_premium', 'remix_project_upscale_image', 'remix_project_agent_chat')
    and credits > 0;

  -- 6. Alerts and top-ups are set in credits.
  update public.balance_notification_settings set threshold = ceil(threshold * 54 / 10.0)::integer, updated_at = now() where threshold > 0;
  update public.auto_topup_settings set threshold = ceil(threshold * 54 / 10.0)::integer, updated_at = now() where threshold > 0;

  -- 7. Welcome credits.
  insert into public.platform_settings (key, value_number, updated_at)
  values ('signup_welcome_credits', 270, now())
  on conflict (key) do update set value_number = ceil(platform_settings.value_number * 54 / 10.0), updated_at = now();

  insert into public.platform_settings (key, value_number, updated_at) values ('credit_rescale_20261210', 5.4, now());
end
$rescale$;

-- Check: the packs, the plans, a Budget 10 s video (120), and the marker.
select 'pack' as kind, id, price::text as price, credits from public.credit_packs
union all select 'plan', id, price::text, credits from public.credit_plans
union all select 'task', id, null, credits from public.credit_action_costs where id in ('remix_project_video_480p_10s_budget', 'remix_project_video_720p_10s_standard', 'remix_project_video_720p_10s', 'remix_image', 'decision_layer_video')
union all select 'setting', key, null, value_number::integer from public.platform_settings where key in ('signup_welcome_credits', 'credit_rescale_20261210')
order by 1, 2;

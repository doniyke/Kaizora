-- ROLLBACK for supabase/migrations/20261121_remix_reference_video_prices.sql. Run it after the
-- code revert: while the code is still in, a missing row falls back to the built-in price
-- (lib/creditPricing.ts), so removing the rows alone does not stop the charge. Safe to run twice.
delete from public.credit_action_costs where id in (
  'remix_reference_video_second_budget',
  'remix_reference_video_second_standard',
  'remix_reference_video_second'
);

select count(*) = 0 as ok from public.credit_action_costs where id like 'remix_reference_video_second%';

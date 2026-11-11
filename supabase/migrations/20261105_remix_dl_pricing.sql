-- Remix Studio: keep the Decision Layer's suggested listing price on a remix
-- project (Master Prompt §2C: preserve the hand-off's pricing context without
-- changing its meaning). Additive and safe to run twice. Not a credit charge.
-- The app works without it; the price is then just not kept.

alter table public.remix_projects
  add column if not exists decision_layer_pricing jsonb;

comment on column public.remix_projects.decision_layer_pricing is
  'Decision Layer hand-off pricing context: {suggested_price, honest_low} in USD. A suggestion for listing, never a credit charge.';

-- Verify: should return one row with ok = true.
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'remix_projects' and column_name = 'decision_layer_pricing'
) as ok;

-- Removes the lip sync price (supabase/migrations/20261127_remix_lipsync_price.sql). With the row gone
-- the built-in price in lib/creditPricing.ts (2 credits a second) still applies, so it is never free.
delete from public.credit_action_costs where id = 'remix_project_lipsync';

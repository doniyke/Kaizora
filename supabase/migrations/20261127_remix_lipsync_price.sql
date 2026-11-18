-- Lip sync fix in the Remix Studio (Charles 2026-11-18: "There is a audio-video synchronization issue
-- with this clip fix it"; "The agent is not catching audio-video synchronization"). The mouths in a
-- video are redrawn to follow its own sound by Sync Lipsync 2.0 Pro on fal ($5 a minute = $0.0834 a
-- second). 2 credits a second keeps 46% at the cheapest credit we sell ($0.077, Pro annual), above
-- the 40% floor (lib/remix/marginRules.ts). Charged on the video's whole seconds, rounded up.
--
-- Rollback: supabase/rollbacks/20261127_remix_lipsync_price_rollback.sql

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values
  ('remix_project_lipsync', 'remix_project_lipsync', 2, 'Remix Project — Lip sync fix (per second of video)', 'Video', 150)
on conflict (id) do update set credits = excluded.credits, note = excluded.note, updated_at = now();

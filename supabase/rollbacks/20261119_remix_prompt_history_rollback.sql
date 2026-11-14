-- ROLLBACK for supabase/migrations/20261119_remix_prompt_history.sql (Remix prompt history).
-- Removes the saved prompts. A code revert alone hides the feature: the code treats a missing
-- table as "no history yet". Safe to run twice.
drop table if exists public.remix_prompt_history;

select to_regclass('public.remix_prompt_history') is null as ok;

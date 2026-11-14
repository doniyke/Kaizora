-- ROLLBACK for supabase/migrations/20261120_remix_creator_style.sql (what the agent learned about
-- each creator's style). A code revert alone stops the learning: the code treats a missing table as
-- "nothing learned yet". Safe to run twice.
drop table if exists public.remix_creator_style;

select to_regclass('public.remix_creator_style') is null as ok;

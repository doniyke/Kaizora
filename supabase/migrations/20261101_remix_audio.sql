-- Remix Studio: audio remixes
--
-- 1. Voice references record who consented: the uploader's own voice
--    ('self') or the speaker's written consent ('written_consent').
--    A reference can only have the "voice" role with one of these.
-- 2. Price for project audio remixes: one flat rate that superadmin edits on
--    Credits & Usage (default 10 credits).
--
-- Depends on: remix_studio_setup.sql and 20261031_remix_video.sql (length column).
-- Run once. Safe to re-run.

alter table public.remix_references
  add column if not exists voice_consent text
    check (voice_consent is null or voice_consent in ('self', 'written_consent'));

alter table public.remix_references
  drop constraint if exists remix_references_voice_needs_consent;
alter table public.remix_references
  add constraint remix_references_voice_needs_consent
  check (role <> 'voice' or (media_type = 'audio' and voice_consent is not null));

insert into public.credit_action_costs (id, action, credits, note, icon, sort_order)
values ('remix_project_audio', 'remix_project_audio', 10, 'Remix Project — Audio', 'Music', 20)
on conflict (id) do nothing;

-- Verify: should return one row with ok = true.
select (
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'remix_references' and column_name = 'voice_consent')
  and exists (select 1 from public.credit_action_costs where id = 'remix_project_audio')
) as ok;

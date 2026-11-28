-- One-off: profiles for confirmed accounts that have none (production, 2026-11-28).
--
-- Why: profiles were only made by the app on a password sign-in or the /callback page. An account signed in
-- by its email confirmation link (or a Google sign-in whose profile write failed) had no public.profiles row,
-- so anything pointing at it failed, e.g. "Error creating asset: … violates foreign key constraint
-- assets_owner_id_fkey". On 2026-11-28: 17 confirmed email accounts and 3 Google accounts, from July on.
-- The app fix (lib/profileRules.ts, lib/ensureProfile.ts) makes a missing profile on any page from now on;
-- this gives the existing accounts theirs at once, with the same fields the app would use.
--
-- Safe to run twice: it only inserts where no profile exists, and never changes one that does.

-- 1. Read-only: how many will be made (expect 20 on 2026-11-28; 0 after the insert).
select count(*) as profiles_to_create
from auth.users u
where u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles p where p.id = u.id);

-- 2. Make them.
insert into public.profiles (id, display_name, avatar_url, bio, twitter_url, linkedin_url, website_url, date_of_birth, role)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'), ''), nullif(trim(u.raw_user_meta_data->>'name'), ''), u.email),
  coalesce(nullif(trim(u.raw_user_meta_data->>'avatar_url'), ''), ''),
  nullif(trim(u.raw_user_meta_data->>'bio'), ''),
  nullif(trim(u.raw_user_meta_data->>'twitter_url'), ''),
  nullif(trim(u.raw_user_meta_data->>'linkedin_url'), ''),
  nullif(trim(u.raw_user_meta_data->>'website_url'), ''),
  case
    when u.raw_user_meta_data->>'date_of_birth' ~ '^\d{4}-\d{2}-\d{2}$'
     and to_char(to_date(u.raw_user_meta_data->>'date_of_birth', 'YYYY-MM-DD'), 'YYYY-MM-DD') = u.raw_user_meta_data->>'date_of_birth'
    then (u.raw_user_meta_data->>'date_of_birth')::date
  end,
  'user'
from auth.users u
where u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- 3. Read-only: confirm none are left.
select count(*) as still_without_profile
from auth.users u
where u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles p where p.id = u.id);

-- Every account gets its public.profiles row the moment it is created (2026-11-28).
--
-- Why: profiles were made only by the app, on a password sign-in (finishSignIn) or the /callback page. An
-- account signed in by its email confirmation link skipped both and had no profile, so anything pointing at
-- it failed: "Error creating asset: … violates foreign key constraint assets_owner_id_fkey". On production,
-- 17 confirmed email accounts (from July 20 on) and 3 Google accounts had none.
--
-- The app now makes a missing profile on any page and before an upload (lib/profileRules.ts,
-- lib/ensureProfile.ts, PRs #146/#147). This trigger makes it at sign-up itself, so it never depends on how
-- the account signs in; the app's check stays as the safety net. The row uses the same fields as
-- profileFromUser in lib/profileRules.ts.
--
-- It follows on_auth_user_created_grant_welcome_credits (20260914): it swallows every error, so a failed
-- profile can never block an account being created (the app makes it on the next page instead).
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. A date of birth only when it is a real calendar date (the column is a date)
-- ---------------------------------------------------------------------------

create or replace function public.kaizora_birth_date(p_value text)
returns date
language plpgsql
stable
as $$
declare
  v_date date;
begin
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  v_date := to_date(p_value, 'YYYY-MM-DD');
  -- An impossible date ("2001-02-29") either errors or rolls over to another day: neither is kept.
  if to_char(v_date, 'YYYY-MM-DD') <> p_value then
    return null;
  end if;
  return v_date;
exception when others then
  return null;
end;
$$;

comment on function public.kaizora_birth_date(text) is
  'The sign-up date of birth as a date, or null when it is missing or not a real calendar date.';

-- ---------------------------------------------------------------------------
-- 2. Make the profile on sign-up
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  -- Swallow everything. A failed profile must never block account creation; the app makes it on the
  -- next page the account opens (lib/ensureProfile.ts).
  begin
    insert into public.profiles (id, display_name, avatar_url, bio, twitter_url, linkedin_url, website_url, date_of_birth, role)
    values (
      new.id,
      coalesce(nullif(trim(v_meta->>'full_name'), ''), nullif(trim(v_meta->>'name'), ''), new.email),
      coalesce(nullif(trim(v_meta->>'avatar_url'), ''), ''),
      nullif(trim(v_meta->>'bio'), ''),
      nullif(trim(v_meta->>'twitter_url'), ''),
      nullif(trim(v_meta->>'linkedin_url'), ''),
      nullif(trim(v_meta->>'website_url'), ''),
      public.kaizora_birth_date(v_meta->>'date_of_birth'),
      'user'
    )
    on conflict (id) do nothing;
  exception when others then
    raise warning 'signup profile failed for user %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

comment on function public.handle_new_user_profile() is
  'Makes the public.profiles row for a new auth.users account from its sign-up details. Never blocks a sign-up.';

drop trigger if exists on_auth_user_created_make_profile on auth.users;

create trigger on_auth_user_created_make_profile
  after insert on auth.users
  for each row
  execute function public.handle_new_user_profile();

-- ---------------------------------------------------------------------------
-- 3. Accounts that already have none (the same rows docs/production_profile_backfill.sql makes; a no-op
--    where that ran)
-- ---------------------------------------------------------------------------

insert into public.profiles (id, display_name, avatar_url, bio, twitter_url, linkedin_url, website_url, date_of_birth, role)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'), ''), nullif(trim(u.raw_user_meta_data->>'name'), ''), u.email),
  coalesce(nullif(trim(u.raw_user_meta_data->>'avatar_url'), ''), ''),
  nullif(trim(u.raw_user_meta_data->>'bio'), ''),
  nullif(trim(u.raw_user_meta_data->>'twitter_url'), ''),
  nullif(trim(u.raw_user_meta_data->>'linkedin_url'), ''),
  nullif(trim(u.raw_user_meta_data->>'website_url'), ''),
  public.kaizora_birth_date(u.raw_user_meta_data->>'date_of_birth'),
  'user'
from auth.users u
where u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Signup welcome credits
--
-- Every new account is given a configurable block of credits the moment it is
-- created, so a user can try the product before paying for anything.
--
-- Design notes:
--   * The grant hangs off an `after insert` trigger on auth.users, so it covers
--     every signup path — email/password, Google, Apple, magic link, and users
--     created from the Supabase dashboard.
--   * Credits land in the `purchased_credits` bucket, not `subscription_credits`.
--     The subscription bucket is *replaced* on every billing refresh
--     (lib/creditSubscriptionSync.ts), so welcome credits parked there would be
--     wiped the first time a user subscribed.
--   * `total_purchased` is deliberately left alone. It feeds the "Total
--     Purchased" revenue figures in /usage and the superadmin dashboard, and a
--     free grant is not a purchase.
--   * Welcome credits do not expire (`expires_at` stays null), matching the
--     "purchased credits never expire" rule.
--   * The amount lives in platform_settings so it can be changed — or set to 0
--     to switch the whole thing off — without a deploy.

-- ---------------------------------------------------------------------------
-- 1. Setting storage
-- ---------------------------------------------------------------------------

create table if not exists public.platform_settings (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  value_number numeric,
  value_text text,
  updated_at timestamptz default now()
);

-- Lock the table down. Every reader and writer of platform_settings is a
-- server route holding the service role key, which bypasses RLS, so no policy
-- is needed. Without this, a table created here would be readable *and
-- writable* by anyone holding the public anon key — who could then rewrite the
-- platform fee, the royalty split, or this credit amount. Enabling RLS on a
-- table that already has it is a no-op.
alter table public.platform_settings enable row level security;

insert into public.platform_settings (key, value_number)
values ('signup_welcome_credits', 50)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. One grant per account, enforced by the database
-- ---------------------------------------------------------------------------

-- The claim row in credit_transactions is the single source of truth for
-- "has this account already had its welcome credits". A partial unique index
-- makes a second grant impossible, even if the trigger and the API fallback in
-- lib/welcomeCredits.ts race each other.
create unique index if not exists credit_transactions_signup_bonus_once
  on public.credit_transactions (user_id)
  where action = 'signup_bonus';

-- ---------------------------------------------------------------------------
-- 3. Current welcome amount
-- ---------------------------------------------------------------------------

create or replace function public.kaizora_signup_welcome_credits()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    0,
    coalesce(
      (
        select floor(value_number)::integer
        from public.platform_settings
        where key = 'signup_welcome_credits'
        limit 1
      ),
      50
    )
  );
$$;

comment on function public.kaizora_signup_welcome_credits() is
  'Credits granted to each new signup. Reads platform_settings.signup_welcome_credits; 0 disables the grant.';

-- ---------------------------------------------------------------------------
-- 4. The grant itself
-- ---------------------------------------------------------------------------

create or replace function public.grant_signup_welcome_credits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount  integer;
  v_claimed integer;
begin
  if p_user_id is null then
    return 0;
  end if;

  v_amount := public.kaizora_signup_welcome_credits();
  if v_amount <= 0 then
    return 0;
  end if;

  -- Claim first. If the row does not insert, this account has already been
  -- granted and we must not touch its balance.
  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (
    p_user_id,
    v_amount,
    'bonus',
    'signup_bonus',
    'Welcome credits — ' || v_amount || ' free credits for joining KAIZORA'
  )
  on conflict do nothing;

  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return 0;
  end if;

  insert into public.user_credits (
    user_id,
    balance,
    subscription_credits,
    purchased_credits,
    total_purchased,
    total_spent,
    updated_at
  )
  values (p_user_id, v_amount, 0, v_amount, 0, 0, now())
  on conflict (user_id) do update
  set
    purchased_credits = coalesce(user_credits.purchased_credits, 0) + v_amount,
    balance =
      coalesce(user_credits.subscription_credits, 0)
      + coalesce(user_credits.purchased_credits, 0)
      + v_amount,
    updated_at = now();

  -- Best effort: the bell notification must never be the reason a signup fails.
  begin
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (
      p_user_id,
      'welcome_credits',
      'Welcome to KAIZORA',
      v_amount || ' free credits have been added to your account',
      '/credits',
      jsonb_build_object('credits', v_amount)
    );
  exception when others then
    null;
  end;

  return v_amount;
end;
$$;

comment on function public.grant_signup_welcome_credits(uuid) is
  'Idempotently grants the signup welcome credits to one user. Returns the credits granted, or 0 if already granted or disabled.';

-- ---------------------------------------------------------------------------
-- 5. Fire on signup
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user_welcome_credits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Swallow everything. A failed credit grant must never block account
  -- creation; the API fallback picks the user up on their first login.
  begin
    perform public.grant_signup_welcome_credits(new.id);
  exception when others then
    raise warning 'signup welcome credits failed for user %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_grant_welcome_credits on auth.users;

create trigger on_auth_user_created_grant_welcome_credits
  after insert on auth.users
  for each row
  execute function public.handle_new_user_welcome_credits();

-- ---------------------------------------------------------------------------
-- 6. Optional backfill
-- ---------------------------------------------------------------------------
-- This migration intentionally grants nothing to accounts that already exist —
-- welcome credits are for new signups. To also hand them to the existing user
-- base, run this once by hand. The unique index above keeps it safe to re-run.
--
--   select public.grant_signup_welcome_credits(id) from auth.users;

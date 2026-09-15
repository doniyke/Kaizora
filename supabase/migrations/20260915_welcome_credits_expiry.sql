-- Welcome credits expire 30 days after signup
--
-- The original grant parked welcome credits in `purchased_credits`, a bucket
-- whose defining property is that it never expires. Giving them a deadline
-- means giving them a bucket of their own.
--
-- Why not the existing `user_credits.expires_at` machinery:
--   * It is one rolling date for the whole row, so it cannot express "the free
--     credits expire but the paid ones do not".
--   * Nothing in the application has ever written it.
--   * Its sweep, expire_credits(), zeroes `balance` without touching the bucket
--     columns — and getCreditBuckets() derives the spendable total from the
--     buckets and ignores `balance`. That sweep therefore has no effect on what
--     a user can spend. This migration does not rely on it.
--
-- Expiry here is enforced at *read* time in lib/creditBuckets.ts: an expired
-- bonus reads as 0 whether or not the sweep below has run. The sweep is
-- bookkeeping and an audit trail, not the mechanism.

-- ---------------------------------------------------------------------------
-- 1. The bonus bucket
-- ---------------------------------------------------------------------------

alter table public.user_credits
  add column if not exists bonus_credits integer not null default 0,
  add column if not exists bonus_expires_at timestamptz;

create index if not exists user_credits_bonus_expiry_idx
  on public.user_credits (bonus_expires_at)
  where bonus_credits > 0;

-- ---------------------------------------------------------------------------
-- 2. Keep `balance` honest
-- ---------------------------------------------------------------------------

-- `balance` is a denormalised total of the buckets. With three buckets and a
-- dozen call sites writing them, keeping it correct in application code is a
-- losing game — so the database maintains it. This also means a caller may
-- update one bucket without restating the others.
create or replace function public.kaizora_sync_credit_balance()
returns trigger
language plpgsql
as $$
begin
  new.balance :=
      coalesce(new.subscription_credits, 0)
    + coalesce(new.purchased_credits, 0)
    + coalesce(new.bonus_credits, 0);
  return new;
end;
$$;

drop trigger if exists user_credits_sync_balance on public.user_credits;

create trigger user_credits_sync_balance
  before insert or update on public.user_credits
  for each row
  execute function public.kaizora_sync_credit_balance();

-- Bring every existing row in line with the invariant.
update public.user_credits
set balance =
    coalesce(subscription_credits, 0)
  + coalesce(purchased_credits, 0)
  + coalesce(bonus_credits, 0)
where balance is distinct from
    coalesce(subscription_credits, 0)
  + coalesce(purchased_credits, 0)
  + coalesce(bonus_credits, 0);

-- ---------------------------------------------------------------------------
-- 3. The expiry window
-- ---------------------------------------------------------------------------

insert into public.platform_settings (key, value_number)
values ('signup_welcome_credits_expiry_days', 30)
on conflict (key) do nothing;

create or replace function public.kaizora_signup_welcome_credits_expiry_days()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    1,
    coalesce(
      (
        select floor(value_number)::integer
        from public.platform_settings
        where key = 'signup_welcome_credits_expiry_days'
        limit 1
      ),
      30
    )
  );
$$;

comment on function public.kaizora_signup_welcome_credits_expiry_days() is
  'Days a signup welcome grant stays spendable. Reads platform_settings.signup_welcome_credits_expiry_days.';

-- ---------------------------------------------------------------------------
-- 4. Grant into the bonus bucket, with a deadline
-- ---------------------------------------------------------------------------

create or replace function public.grant_signup_welcome_credits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount     integer;
  v_days       integer;
  v_expires_at timestamptz;
  v_claimed    integer;
begin
  if p_user_id is null then
    return 0;
  end if;

  v_amount := public.kaizora_signup_welcome_credits();
  if v_amount <= 0 then
    return 0;
  end if;

  v_days := public.kaizora_signup_welcome_credits_expiry_days();
  v_expires_at := now() + make_interval(days => v_days);

  -- Claim first. If the row does not insert, this account has already been
  -- granted and we must not touch its balance.
  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (
    p_user_id,
    v_amount,
    'bonus',
    'signup_bonus',
    'Welcome credits — ' || v_amount || ' free credits, valid for ' || v_days || ' days'
  )
  on conflict do nothing;

  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return 0;
  end if;

  insert into public.user_credits (
    user_id,
    subscription_credits,
    purchased_credits,
    bonus_credits,
    bonus_expires_at,
    total_purchased,
    total_spent,
    updated_at
  )
  values (p_user_id, 0, 0, v_amount, v_expires_at, 0, 0, now())
  on conflict (user_id) do update
  set
    bonus_credits = coalesce(user_credits.bonus_credits, 0) + v_amount,
    bonus_expires_at = v_expires_at,
    updated_at = now();

  -- Best effort: the bell notification must never be the reason a signup fails.
  begin
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (
      p_user_id,
      'welcome_credits',
      'Welcome to KAIZORA',
      v_amount || ' free credits have been added to your account — use them within '
        || v_days || ' days',
      '/credits',
      jsonb_build_object('credits', v_amount, 'expiresAt', v_expires_at)
    );
  exception when others then
    null;
  end;

  return v_amount;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Move grants already made into the new bucket
-- ---------------------------------------------------------------------------

-- Accounts granted before this migration hold their welcome credits in
-- `purchased_credits`. Move across whatever is left of the grant — capped at
-- what the bucket actually holds, so a user who has already spent some is not
-- pushed negative — and date the window from when they were granted.
with granted as (
  select
    t.user_id,
    t.amount,
    t.created_at + make_interval(
      days => public.kaizora_signup_welcome_credits_expiry_days()
    ) as expires_at
  from public.credit_transactions t
  where t.action = 'signup_bonus'
)
update public.user_credits uc
set
  bonus_credits = least(g.amount, coalesce(uc.purchased_credits, 0)),
  purchased_credits =
    coalesce(uc.purchased_credits, 0)
    - least(g.amount, coalesce(uc.purchased_credits, 0)),
  bonus_expires_at = g.expires_at,
  updated_at = now()
from granted g
where uc.user_id = g.user_id
  and coalesce(uc.bonus_credits, 0) = 0
  and coalesce(uc.purchased_credits, 0) > 0;

-- ---------------------------------------------------------------------------
-- 6. Nightly sweep
-- ---------------------------------------------------------------------------

-- Bookkeeping only. lib/creditBuckets.ts already treats an expired bonus as 0
-- at read time, so credits stop being spendable on the deadline whether or not
-- this ever runs. What this adds is the zeroed column and the audit row.
create or replace function public.expire_welcome_credits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired integer := 0;
  rec       record;
begin
  for rec in
    select user_id, bonus_credits
    from public.user_credits
    where bonus_credits > 0
      and bonus_expires_at is not null
      and bonus_expires_at < now()
  loop
    insert into public.credit_transactions (user_id, amount, type, action, description)
    values (
      rec.user_id,
      rec.bonus_credits,
      'expiry',
      'welcome_credits_expiry',
      'Welcome credits expired (' || rec.bonus_credits || ' credits)'
    );

    update public.user_credits
    set bonus_credits = 0,
        bonus_expires_at = null,
        updated_at = now()
    where user_id = rec.user_id;

    v_expired := v_expired + 1;
  end loop;

  return v_expired;
end;
$$;

comment on function public.expire_welcome_credits() is
  'Zeroes expired welcome-credit balances and logs an expiry transaction. Returns the number of accounts swept.';

-- Schedule it daily. Requires pg_cron (Dashboard -> Database -> Extensions).
-- Safe to leave unscheduled: expiry is enforced at read time regardless, and
-- this can be run by hand at any point to catch up the bookkeeping.
--
--   select cron.schedule('expire-welcome-credits-daily', '10 0 * * *',
--                        'select public.expire_welcome_credits();');

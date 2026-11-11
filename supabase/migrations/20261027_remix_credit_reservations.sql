-- Remix credit reservations: atomic reserve → settle | refund
--
-- Remix generation used to check the balance, run the (slow, paid) provider
-- call, then deduct with a separate read-then-write. Two concurrent requests
-- could both pass the check, and a failed deduction was ignored, so the
-- generation was free.
--
-- Now credits are taken up front in one locked transaction (reserve), then
-- either kept (settle) when a result is delivered or returned to the exact
-- buckets they came from (refund) when the generation fails.
--
-- Bucket order matches lib/creditBuckets.ts applyCreditSpend(): bonus first
-- (expires), then subscription (refills), then purchased (keeps). Expired
-- bonus credits are treated as 0, as getCreditBuckets() does.
--
-- Run once. Safe to re-run: every statement is idempotent.

create table if not exists public.remix_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  amount integer not null check (amount > 0),
  bonus_debit integer not null default 0 check (bonus_debit >= 0),
  subscription_debit integer not null default 0 check (subscription_debit >= 0),
  purchased_debit integer not null default 0 check (purchased_debit >= 0),
  status text not null default 'reserved'
    check (status in ('reserved', 'settled', 'refunded')),
  description text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint remix_credit_reservations_debits_add_up
    check (bonus_debit + subscription_debit + purchased_debit = amount)
);

create index if not exists remix_credit_reservations_user_idx
  on public.remix_credit_reservations (user_id, created_at desc);

-- Reservations still open after a crash are easy to find and refund.
create index if not exists remix_credit_reservations_open_idx
  on public.remix_credit_reservations (created_at)
  where status = 'reserved';

-- Server-only table: RLS on, no policies, so only the service role reads it.
alter table public.remix_credit_reservations enable row level security;

-- ---------------------------------------------------------------------------
-- reserve
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_reserve_remix_credits(
  p_user_id uuid,
  p_amount integer,
  p_action text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.user_credits%rowtype;
  v_bonus integer;
  v_subscription integer;
  v_purchased integer;
  v_total integer;
  v_bonus_debit integer;
  v_subscription_debit integer;
  v_purchased_debit integer;
  v_reservation_id uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Reservation amount must be positive';
  end if;

  -- Row lock: concurrent reservations for the same user queue here, so the
  -- balance check and the debit cannot interleave.
  select * into v_row
  from public.user_credits
  where user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'balance', 0, 'required', p_amount);
  end if;

  v_bonus := case
    when coalesce(v_row.bonus_credits, 0) > 0
      and (v_row.bonus_expires_at is null or v_row.bonus_expires_at >= now())
    then v_row.bonus_credits
    else 0
  end;
  v_subscription := greatest(0, coalesce(v_row.subscription_credits, 0));
  v_purchased := greatest(0, coalesce(v_row.purchased_credits, 0));
  v_total := v_bonus + v_subscription + v_purchased;

  if v_total < p_amount then
    return jsonb_build_object('ok', false, 'balance', v_total, 'required', p_amount);
  end if;

  v_bonus_debit := least(v_bonus, p_amount);
  v_subscription_debit := least(v_subscription, p_amount - v_bonus_debit);
  v_purchased_debit := p_amount - v_bonus_debit - v_subscription_debit;

  -- `balance` is recomputed from the buckets by the user_credits_sync_balance
  -- trigger. bonus_expires_at is cleared with the last bonus credit, as
  -- buildCreditUpdate() does.
  update public.user_credits
  set bonus_credits = v_bonus - v_bonus_debit,
      bonus_expires_at = case
        when v_bonus - v_bonus_debit > 0 then v_row.bonus_expires_at
        else null
      end,
      subscription_credits = v_subscription - v_subscription_debit,
      purchased_credits = v_purchased - v_purchased_debit,
      total_spent = coalesce(v_row.total_spent, 0) + p_amount,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.remix_credit_reservations (
    user_id, action, amount, bonus_debit, subscription_debit, purchased_debit, description
  )
  values (
    p_user_id, p_action, p_amount, v_bonus_debit, v_subscription_debit, v_purchased_debit, p_description
  )
  returning id into v_reservation_id;

  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (p_user_id, p_amount, 'deduction', p_action, coalesce(p_description, 'Used ' || p_action));

  return jsonb_build_object(
    'ok', true,
    'reservation_id', v_reservation_id,
    'remaining', v_total - p_amount
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- settle (keep the credits)
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_settle_remix_credits(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.remix_credit_reservations
  set status = 'settled', resolved_at = now()
  where id = p_reservation_id and status = 'reserved';
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated = 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- refund (return credits to the buckets they came from)
-- ---------------------------------------------------------------------------
create or replace function public.kaizora_refund_remix_credits(
  p_reservation_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.remix_credit_reservations%rowtype;
begin
  -- Only an open reservation can be refunded, and only once.
  select * into v_res
  from public.remix_credit_reservations
  where id = p_reservation_id and status = 'reserved'
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  update public.user_credits
  set bonus_credits = coalesce(bonus_credits, 0) + v_res.bonus_debit,
      subscription_credits = coalesce(subscription_credits, 0) + v_res.subscription_debit,
      purchased_credits = coalesce(purchased_credits, 0) + v_res.purchased_debit,
      total_spent = greatest(0, coalesce(total_spent, 0) - v_res.amount),
      updated_at = now()
  where user_id = v_res.user_id;

  -- A refunded bonus keeps its original deadline. If it was cleared when the
  -- last bonus credit was spent, put back the deadline of the user's welcome
  -- grant so the returned credits still expire.
  if v_res.bonus_debit > 0 then
    update public.user_credits uc
    set bonus_expires_at = coalesce(
      uc.bonus_expires_at,
      (
        select t.created_at
          + make_interval(days => public.kaizora_signup_welcome_credits_expiry_days())
        from public.credit_transactions t
        where t.user_id = v_res.user_id and t.action = 'signup_bonus'
        order by t.created_at desc
        limit 1
      )
    )
    where uc.user_id = v_res.user_id;
  end if;

  update public.remix_credit_reservations
  set status = 'refunded', resolved_at = now()
  where id = p_reservation_id;

  insert into public.credit_transactions (user_id, amount, type, action, description)
  values (
    v_res.user_id,
    v_res.amount,
    'refund',
    v_res.action,
    'Refund: ' || coalesce(p_reason, 'generation failed')
  );

  return jsonb_build_object('ok', true, 'refunded', v_res.amount);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lock down: server (service_role) only, never callable from the browser.
-- Supabase grants EXECUTE on new public functions to anon/authenticated by
-- default and exposes them over /rest/v1/rpc — see the welcome-credits
-- lockdown migration for the same reasoning.
-- ---------------------------------------------------------------------------
revoke execute on function public.kaizora_reserve_remix_credits(uuid, integer, text, text)
  from public, anon, authenticated;
revoke execute on function public.kaizora_settle_remix_credits(uuid)
  from public, anon, authenticated;
revoke execute on function public.kaizora_refund_remix_credits(uuid, text)
  from public, anon, authenticated;

grant execute on function public.kaizora_reserve_remix_credits(uuid, integer, text, text)
  to service_role;
grant execute on function public.kaizora_settle_remix_credits(uuid) to service_role;
grant execute on function public.kaizora_refund_remix_credits(uuid, text) to service_role;

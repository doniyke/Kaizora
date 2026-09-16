-- Welcome credits: lock down the functions, 14-day window, repair stranded grants
--
-- Run once, after 20260914_signup_welcome_credits.sql and
-- 20260915_welcome_credits_expiry.sql. Do not re-run either of those on a
-- project that already has them: 20260914 would put back the original grant
-- function, which parks credits in the never-expiring purchased bucket.

-- ---------------------------------------------------------------------------
-- 1. Lock down the grant functions
-- ---------------------------------------------------------------------------

-- Supabase grants EXECUTE on every new public-schema function to `anon` and
-- `authenticated`, and PostgREST exposes them at /rest/v1/rpc/<name>. These
-- functions are SECURITY DEFINER, so anyone holding the public anon key could
-- call grant_signup_welcome_credits() for any account that has not had a grant
-- yet — every account that predates the feature, their own old accounts
-- included.
--
-- The signup trigger is unaffected: it runs its function as the owner, and the
-- owner keeps EXECUTE. service_role keeps it for the login-time fallback in
-- lib/welcomeCredits.ts. The two trigger functions are left alone — Postgres
-- refuses to call a trigger function outside a trigger, so they expose nothing.
revoke execute on function public.grant_signup_welcome_credits(uuid)
  from public, anon, authenticated;
revoke execute on function public.expire_welcome_credits()
  from public, anon, authenticated;
revoke execute on function public.kaizora_signup_welcome_credits()
  from public, anon, authenticated;
revoke execute on function public.kaizora_signup_welcome_credits_expiry_days()
  from public, anon, authenticated;

grant execute on function public.grant_signup_welcome_credits(uuid) to service_role;
grant execute on function public.expire_welcome_credits() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Welcome credits last 14 days, not 30
-- ---------------------------------------------------------------------------

insert into public.platform_settings (key, value_number, updated_at)
values ('signup_welcome_credits_expiry_days', 14, now())
on conflict (key) do update
set value_number = excluded.value_number,
    updated_at = excluded.updated_at;

-- The fallback only applies if the setting row is ever deleted, but it should
-- still agree with the rule. CREATE OR REPLACE keeps the grants revoked above.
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
      14
    )
  );
$$;

-- Grants already made keep the 30-day date they were given, since those users
-- were shown 30 days in the app. To pull them in to 14 days from signup
-- instead, run this by hand:
--
--   update public.user_credits uc
--   set bonus_expires_at = t.created_at + interval '14 days',
--       updated_at = now()
--   from public.credit_transactions t
--   where t.user_id = uc.user_id
--     and t.action = 'signup_bonus'
--     and uc.bonus_credits > 0
--     and uc.bonus_expires_at > t.created_at + interval '14 days';

-- ---------------------------------------------------------------------------
-- 3. Repair stranded grants
-- ---------------------------------------------------------------------------

-- The login-time fallback used to record the grant and credit the account as
-- two separate requests. Where the second one failed — on a project that did
-- not yet have the bonus_credits column, for instance — the account was left
-- marked as granted with nothing in it, and every later attempt skipped it.
--
-- A stranded account has a grant record but no bonus credits, has never spent
-- a credit, and has never had welcome credits expire. Drop its grant record
-- and grant again, through the same function the signup trigger uses.
do $$
declare
  rec record;
begin
  for rec in
    select t.id as claim_id, t.user_id
    from public.credit_transactions t
    left join public.user_credits uc on uc.user_id = t.user_id
    where t.action = 'signup_bonus'
      and coalesce(uc.bonus_credits, 0) = 0
      and coalesce(uc.total_spent, 0) = 0
      and not exists (
        select 1
        from public.credit_transactions e
        where e.user_id = t.user_id
          and e.action = 'welcome_credits_expiry'
      )
  loop
    delete from public.credit_transactions where id = rec.claim_id;
    perform public.grant_signup_welcome_credits(rec.user_id);
  end loop;
end;
$$;

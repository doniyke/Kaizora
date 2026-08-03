create table if not exists public.seller_payouts (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null unique references public.transactions(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  stripe_account_id text,
  stripe_transfer_id text unique,
  gross_amount_cents integer not null default 0 check (gross_amount_cents >= 0),
  platform_fee_cents integer not null default 0 check (platform_fee_cents >= 0),
  royalty_cents integer not null default 0 check (royalty_cents >= 0),
  seller_payout_cents integer not null default 0 check (seller_payout_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed')),
  failure_reason text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists seller_payouts_seller_id_idx
  on public.seller_payouts (seller_id);

create index if not exists seller_payouts_status_idx
  on public.seller_payouts (status);

create index if not exists seller_payouts_paid_at_idx
  on public.seller_payouts (paid_at desc);

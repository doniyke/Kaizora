create table if not exists public.royalty_payouts (
  id uuid primary key default gen_random_uuid(),
  original_creator_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  sale_price_cents integer not null default 0 check (sale_price_cents >= 0),
  royalty_cents integer not null default 0 check (royalty_cents >= 0),
  stripe_transfer_id text unique,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists royalty_payouts_original_creator_id_idx
  on public.royalty_payouts (original_creator_id);

create index if not exists royalty_payouts_seller_id_idx
  on public.royalty_payouts (seller_id);

create index if not exists royalty_payouts_status_idx
  on public.royalty_payouts (status);

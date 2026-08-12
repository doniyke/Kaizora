alter table public.purchased_assets enable row level security;

drop policy if exists "Users can read their own purchased assets" on public.purchased_assets;
create policy "Users can read their own purchased assets"
on public.purchased_assets
for select
to authenticated
using (buyer_id = auth.uid());

drop policy if exists "Users can insert their own purchased assets" on public.purchased_assets;
create policy "Users can insert their own purchased assets"
on public.purchased_assets
for insert
to authenticated
with check (buyer_id = auth.uid());

drop policy if exists "Users can update their own purchased assets" on public.purchased_assets;
create policy "Users can update their own purchased assets"
on public.purchased_assets
for update
to authenticated
using (buyer_id = auth.uid())
with check (buyer_id = auth.uid());

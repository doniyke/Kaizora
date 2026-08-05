create or replace function public.is_kaizora_superadmin()
returns boolean
language sql
stable
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'dev@kaizora.ai'
$$;

do $$
begin
  if to_regclass('public.posts') is not null then
    alter table public.posts enable row level security;

    drop policy if exists "Public can read public community posts" on public.posts;
    create policy "Public can read public community posts"
      on public.posts
      for select
      to anon, authenticated
      using (is_public = true);

    drop policy if exists "Authenticated users can create their own community posts" on public.posts;
    create policy "Authenticated users can create their own community posts"
      on public.posts
      for insert
      to authenticated
      with check (auth.uid() = user_id);

    drop policy if exists "Users can update their own community posts" on public.posts;
    create policy "Users can update their own community posts"
      on public.posts
      for update
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);

    drop policy if exists "Users can delete their own community posts" on public.posts;
    create policy "Users can delete their own community posts"
      on public.posts
      for delete
      to authenticated
      using (auth.uid() = user_id);
  end if;

  if to_regclass('public.challenges') is not null then
    alter table public.challenges enable row level security;

    drop policy if exists "Public can read community challenges" on public.challenges;
    create policy "Public can read community challenges"
      on public.challenges
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Superadmin can manage community challenges" on public.challenges;
    create policy "Superadmin can manage community challenges"
      on public.challenges
      for all
      to authenticated
      using (public.is_kaizora_superadmin())
      with check (public.is_kaizora_superadmin());
  end if;

  if to_regclass('public.signals') is not null then
    alter table public.signals enable row level security;

    drop policy if exists "Public can read community signals" on public.signals;
    create policy "Public can read community signals"
      on public.signals
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Superadmin can manage community signals" on public.signals;
    create policy "Superadmin can manage community signals"
      on public.signals
      for all
      to authenticated
      using (public.is_kaizora_superadmin())
      with check (public.is_kaizora_superadmin());
  end if;

  if to_regclass('public.challenge_entries') is not null then
    alter table public.challenge_entries enable row level security;

    drop policy if exists "Public can read challenge entries" on public.challenge_entries;
    create policy "Public can read challenge entries"
      on public.challenge_entries
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Authenticated users can create their own challenge entries" on public.challenge_entries;
    create policy "Authenticated users can create their own challenge entries"
      on public.challenge_entries
      for insert
      to authenticated
      with check (auth.uid() = user_id);

    drop policy if exists "Users can update their own challenge entries" on public.challenge_entries;
    create policy "Users can update their own challenge entries"
      on public.challenge_entries
      for update
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);

    drop policy if exists "Users can delete their own challenge entries" on public.challenge_entries;
    create policy "Users can delete their own challenge entries"
      on public.challenge_entries
      for delete
      to authenticated
      using (auth.uid() = user_id);
  end if;

  if to_regclass('public.post_likes') is not null then
    alter table public.post_likes enable row level security;

    drop policy if exists "Public can read post likes" on public.post_likes;
    create policy "Public can read post likes"
      on public.post_likes
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Users can manage their own post likes" on public.post_likes;
    create policy "Users can manage their own post likes"
      on public.post_likes
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;

  if to_regclass('public.post_comments') is not null then
    alter table public.post_comments enable row level security;

    drop policy if exists "Public can read post comments" on public.post_comments;
    create policy "Public can read post comments"
      on public.post_comments
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Users can create their own post comments" on public.post_comments;
    create policy "Users can create their own post comments"
      on public.post_comments
      for insert
      to authenticated
      with check (auth.uid() = user_id);

    drop policy if exists "Users can update their own post comments" on public.post_comments;
    create policy "Users can update their own post comments"
      on public.post_comments
      for update
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);

    drop policy if exists "Users can delete their own post comments" on public.post_comments;
    create policy "Users can delete their own post comments"
      on public.post_comments
      for delete
      to authenticated
      using (auth.uid() = user_id);
  end if;

  if to_regclass('public.post_shares') is not null then
    alter table public.post_shares enable row level security;

    drop policy if exists "Public can read post shares" on public.post_shares;
    create policy "Public can read post shares"
      on public.post_shares
      for select
      to anon, authenticated
      using (true);

    drop policy if exists "Users can manage their own post shares" on public.post_shares;
    create policy "Users can manage their own post shares"
      on public.post_shares
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;

  if to_regclass('public.saved_items') is not null then
    alter table public.saved_items enable row level security;

    drop policy if exists "Users can manage their own saved community items" on public.saved_items;
    create policy "Users can manage their own saved community items"
      on public.saved_items
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;

  if to_regclass('public.creator_favorites') is not null then
    alter table public.creator_favorites enable row level security;

    drop policy if exists "Users can manage their own favorite creators" on public.creator_favorites;
    create policy "Users can manage their own favorite creators"
      on public.creator_favorites
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;

  if to_regclass('public.challenge_ratings') is not null then
    alter table public.challenge_ratings enable row level security;

    drop policy if exists "Superadmin can manage challenge ratings" on public.challenge_ratings;
    create policy "Superadmin can manage challenge ratings"
      on public.challenge_ratings
      for all
      to authenticated
      using (public.is_kaizora_superadmin())
      with check (public.is_kaizora_superadmin());
  end if;
end
$$;

do $$
begin
  update storage.buckets
  set public = true
  where id in ('posts', 'challenge-entries');

  alter table storage.objects enable row level security;

  drop policy if exists "Public can read community post media" on storage.objects;
  create policy "Public can read community post media"
    on storage.objects
    for select
    to anon, authenticated
    using (bucket_id in ('posts', 'challenge-entries'));

  drop policy if exists "Users can upload their own community post media" on storage.objects;
  create policy "Users can upload their own community post media"
    on storage.objects
    for insert
    to authenticated
    with check (
      bucket_id in ('posts', 'challenge-entries')
      and (storage.foldername(name))[1] = auth.uid()::text
    );

  drop policy if exists "Users can update their own community post media" on storage.objects;
  create policy "Users can update their own community post media"
    on storage.objects
    for update
    to authenticated
    using (
      bucket_id in ('posts', 'challenge-entries')
      and (storage.foldername(name))[1] = auth.uid()::text
    )
    with check (
      bucket_id in ('posts', 'challenge-entries')
      and (storage.foldername(name))[1] = auth.uid()::text
    );

  drop policy if exists "Users can delete their own community post media" on storage.objects;
  create policy "Users can delete their own community post media"
    on storage.objects
    for delete
    to authenticated
    using (
      bucket_id in ('posts', 'challenge-entries')
      and (storage.foldername(name))[1] = auth.uid()::text
    );
end
$$;

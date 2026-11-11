-- Remix outputs bucket
--
-- Generated remix results are stored here (one folder per user) instead of
-- being passed around as provider URLs or base64 blobs. Provider links expire
-- and base64 bloated sessionStorage and assets.remix_data.
--
-- Private: the server uploads with the service role and hands the browser
-- short-lived signed URLs, so no client policies are needed. Saving a remix
-- copies the file into the `assets` bucket.
--
-- Run once. Safe to re-run.

insert into storage.buckets (id, name, public)
values ('remix-outputs', 'remix-outputs', false)
on conflict (id) do nothing;

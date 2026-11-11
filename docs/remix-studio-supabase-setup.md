# Remix Studio — Supabase setup

Do these once, **on staging first** if you have it. Steps 1–3 are required; generation does not work without them.

---

## 1. Run the SQL (required)

1. Supabase Dashboard → **SQL Editor** → **New query**.
2. Paste the whole file **`supabase/remix_studio_setup.sql`** → **Run**.
3. The last result grid must show **`ok = true` on every row** (18 rows).

What it does: pre-flight checks → credit reservations → `remix-outputs` bucket → projects/references/blueprints/jobs/versions tables, `remix-references` bucket, 2K/4K prices, retry-billing settings, live job updates → verification.

If it stops at **PRE-FLIGHT**, nothing was changed; the message says what is missing:
- *missing table(s)* → run the earlier app migrations first.
- *CHECK on "type" does not allow 'refund'* → add `'refund'` to that constraint, then run again.

It is safe to run again if anything stops halfway.

---

## 2. Worker secret (required — jobs never start without it)

Generate a secret (run in a terminal):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the **same value** in two places:

| Where | Name | Value |
|---|---|---|
| App env (`Kaizora/.env` locally, and your hosting env vars) | `KAIZORA_WORKER_SECRET` | the generated value |
| Supabase → Edge Functions → **Secrets** | `KAIZORA_WORKER_SECRET` | the same value |
| Supabase → Edge Functions → **Secrets** | `APP_URL` | your app's public URL, e.g. `https://kaizora.ai` |

Restart the app after changing `.env`. Never commit or paste the secret into chat.

---

## 3. Worker edge function + cron (required)

Jobs start immediately after **Generate**; the cron is the backup that picks up anything left (retries, restarts).

**Deploy the function** — either:
- Dashboard → Edge Functions → **Create function** → name **`run-remix-worker`** → paste the contents of `supabase/functions/run-remix-worker/index.ts` → **Deploy**, or
- CLI: `npx supabase functions deploy run-remix-worker --project-ref <your-project-ref>`

**Schedule it every minute:** Dashboard → **Integrations → Cron** → **Create job**
- Name: `run-remix-worker`
- Schedule: `* * * * *`
- Type: **Supabase Edge Function** → `run-remix-worker` → method `POST`

---

## 4. Local login (needed to test on localhost)

Dashboard → **Authentication → URL Configuration → Redirect URLs** → add:

```
http://localhost:3000/**
```

Then Google login on `http://localhost:3000/login` returns to localhost instead of kaizora.ai.

---

## 5. Optional checks after setup

- **Superadmin → Remix Retry Billing**: choose who pays for automatic retries (default: reserve & refund, max 2).
- **Superadmin → Credits & Usage**: set prices for `remix_image` (1K), `remix_image_2k`, `remix_image_4k` (defaults 20 / 20 / 40).
- Open **`/remix/studio/new`** while logged in, add an image, **Analyse**, choose Keep/Change, **Review plan & cost**, **Generate**. One generation costs about $0.15 at the provider.

---

## Not changed by this setup

- Decision Layer, marketplace and licensing rules are untouched.
- The classic studio (`/remix/studio/regenerate/...`) also needs step 1 (it now uses credit reservations and the `remix-outputs` bucket).

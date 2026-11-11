# Remix Studio — Supabase tasks for the project owner

Project: **Kaizora - Staging** (`fxvhobhfrcyhgtebyyza`).
These need owner/admin permissions on Supabase. Production steps are at the end — please do staging first.

---

## ✅ Already done (no action)

- Database setup SQL ran on staging — all 18 checks passed.
- Edge Function secrets `KAIZORA_WORKER_SECRET` and `APP_URL` already exist on staging.

---

## 1. Allow local logins (2 min)

**Authentication → URL Configuration → Redirect URLs → Add URL:**

```
http://localhost:3000/**
```

Save.

---

## 2. Deploy the worker Edge Function (5 min)

**Edge Functions → Deploy a new function → Via Editor**

- Name: **`run-remix-worker`**
- Code: paste the attached file `supabase/functions/run-remix-worker/index.ts`
- Deploy

(Or CLI: `npx supabase functions deploy run-remix-worker --project-ref fxvhobhfrcyhgtebyyza`)

It uses the existing secrets `KAIZORA_WORKER_SECRET` and `APP_URL` — nothing new to add.

---

## 3. Schedule the worker every minute (2 min)

**Integrations → Cron → Create job**

- Name: `run-remix-worker`
- Schedule: `* * * * *`
- Type: **Supabase Edge Function** → `run-remix-worker` → Method **POST**

---

## 4. Check the `APP_URL` secret (1 min)

**Edge Functions → Secrets → `APP_URL`** must be the address where the **staging app** is deployed (the worker calls `APP_URL/api/remix/worker`). If staging is not deployed anywhere yet, steps 2–3 can wait — local testing works without them.

The app deployment must have the **same** `KAIZORA_WORKER_SECRET` value in its environment variables as the Supabase secret (it already should, for the agency library worker).

---

## 5. Rotate the staging service-role key (security, 2 min)

The staging `service_role` key was shared in a chat. Please rotate it:

**Project Settings → API Keys → service_role → Roll / Regenerate**

Then send the new key to the developer privately (not in chat), to update their local `.env.staging`.

---

## 6. (Optional) Developer permissions

The developer account currently can't view or edit Edge Functions / Secrets. Granting **Developer** (or higher) role in **Organization → Team** lets them do steps 2–4 themselves next time.

---

## Later: production (`szyvbpmwuhpjivujuykj`)

Only after staging is tested and the new code is ready to deploy:

1. **SQL Editor** → run the attached `supabase/remix_studio_setup.sql` → all 18 rows must show `ok = true`.
2. Repeat steps 2–4 on the production project.
3. Deploy the app **after** the SQL — the new Remix Studio code needs these tables.

Production is untouched so far.

---

Attachments: `supabase/remix_studio_setup.sql`, `supabase/functions/run-remix-worker/index.ts`

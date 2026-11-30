# Enterprise & Agency Library — Setup

What it is, how to switch it on in an environment, and how to test it.

## What's in it

| Area | Where |
|---|---|
| Public enterprise page + contact form | `/enterprise`, `POST /api/enterprise/contact` |
| Enterprise workspace (gated per account; "Enterprise" in the side panel) | `/agency` (overview with security first, clients, library, import, agents, audit, client links, connections, settings) |
| Team seats and roles | `/agency/team` — invite by email (`/join?token=`), Owner / Admin / Producer / Reviewer / Viewer, optional client limits, seat limit per account (`agency_accounts.seat_limit`, default 10). Teammates act on the owner's data: Enterprise routes via `requireAgencyAccount`, the Studio (`/api/remix/*`) and Campaigns (`/api/campaigns/*`, `/api/social/*`) via the `x-kaizora-workspace` header |
| Security | `/agency/security` — two-step sign-in (TOTP) and a workspace policy requiring it, company sign-in (SAML SSO; activated by KAIZORA in `/superadmin/enterprise`), allowed invite domains, sign out everywhere |
| Activity log | `/agency/activity` — every change by people, API keys, client links and agents; append-only (a trigger refuses updates and deletes); CSV export |
| Approvals | `/agency/approvals` — steps per workspace or client (team steps by role, client steps on a review link); "Send for approval" in the library; review status on files |
| Client review | Client links with "Let the client comment and approve": notes per file, approve or ask for changes, no account (`POST /api/share/<token>/feedback`) |
| Reports | `/agency/reports` — files, scores, Studio results and credits, Decision Layer runs, Campaigns spend, deliveries, turnaround, approvals, client comments by client and campaign; CSV |
| Production at scale | Post performance read back by the campaign sweep; whole-campaign localization (dubbing) and creative tests on a client's page; "Join clips" under Versions in the Remix Studio (`/remix/sequence`) joins a project's videos into one |
| Training | `/agency/learn` — 10 modules with quizzes; admins see the team's progress |
| Clients and brands | `/agency/clients`, `/agency/clients/<id>` — one workspace per client: library files, Remix Studio projects, Campaigns, Decision Layer runs and client links, by campaign; the brand kit (logo, colors, fonts, guidelines) the Studio agent, Enhance and the Campaigns brief agent follow. API: `/api/agency/clients/*` |
| Superadmin: leads and access | `/superadmin/enterprise`, `/api/admin/enterprise` |
| Phase 1 — bulk ingest | resumable (TUS) uploads, zip unpacking, Drive/Dropbox/S3 connectors, SHA-256 de-duplication |
| Phase 2 — classify + score | Gemini Flash classification (content type, style/subject tags, usage-rights flags) + the existing Decision Layer analyzers for the 0-100 score |
| Phase 3 — audit + fix | 24/7 sweep: corrupt, truncated, unplayable, not-streamable, missing metadata/previews, near-duplicates; safe repairs keep the original |
| Phase 4 — auto-list | Commerce Intake Agent (listing mode) writes title, description, price; listing goes through normal AI moderation |
| MCP | `POST /api/mcp` (Streamable HTTP, stateless), keys made in MCP & CLI (`/connections`). Every account gets the Remix Studio scopes; the library scopes and client limits are for agency accounts |
| CLI | `kaizora` on npm, or `npm install -g {APP_URL}/cli/kaizora.tgz` (the same package, served from `cli/`); set up in `/connections` |
| Bring your own model | `/connections` (agency accounts) — OpenAI, Anthropic, Azure OpenAI, Gemini (own key) or any OpenAI-compatible endpoint; Gemini stays the default |
| Agents view | `/agency/agents` — each agent's status, what's running, a 7-day activity feed, and a warning when the scheduler stops |
| Private Vault | `/agency/settings#vault` — nothing on the account is listed; turning it on unlists everything and switches auto-list off |
| Private files | "Keep private" on an import, or Mark private in the library (one file or many); private files are never listed |
| Client links | `/agency/collections` — collections shared through private links (`/share/<token>`), with optional password, expiry and downloads; views and downloads are logged |

Access is sales-led: a lead comes in through `/enterprise`, superadmin grants
the account from `/superadmin/enterprise`. There is no self-serve checkout.

## How the work runs

Everything heavy happens in a Postgres job queue (`library_jobs`), worked by
the app server:

```
run-library-worker (Supabase cron, every minute)
  → POST /api/agency/worker  (x-kaizora-worker-secret)
     → queues due audits, then claims jobs (FOR UPDATE SKIP LOCKED)
        ingest_upload | unpack_archive | connector_sync | ingest_remote
        → analyze → auto_list          audit (sweep)
```

- New work also starts the worker straight away (an upload finishing, an
  import, "List on marketplace", turning auto-list on), so the agents don't
  wait for the next minute. The scheduler is still what keeps things moving.
- Every wake-up is recorded in `library_worker_heartbeat`; if work is waiting
  and nothing has woken for 3 minutes, the Overview and Agents pages say so
  and offer "Start agents now".
- Jobs heartbeat; a job whose worker dies is re-queued after 10 minutes.
- Failures retry with 1, 4, 16 minute backoff; bad files and bad keys fail at once.
- `KAIZORA_LIBRARY_MAX_JOBS` caps concurrent jobs per server (default 4).
- Large files never sit in memory: zips are read with HTTP range requests,
  ffmpeg/ffprobe read signed URLs directly, uploads stream over TUS.

## Switching it on (per environment)

1. **Database.** Run, in this order, in the SQL editor (all idempotent):
   `supabase/migrations/20261002_enterprise_agency_library.sql`,
   `supabase/migrations/20261015_enterprise_grant_profile_fix.sql`,
   `supabase/migrations/20261016_agency_vault_agents_links.sql`,
   `supabase/migrations/20261020_library_formats_clients.sql`, then, for the
   Clients workspace, `supabase/migrations/20261129_enterprise_workspace.sql`
   (after the Campaigns, Remix and key-scope migrations). Its last query says
   `one_record_per_name = false` if an owner already had two brands of the same
   name; the app copes, but merging them (rename one to the other) and running it
   again adds the unique index. Then `20261130_enterprise_teams_control.sql`
   and `20261201_enterprise_reports_scale.sql`. `docs/production_migration_check.sql`
   lists all three.
2. **Storage limit.** Storage → Settings → raise the upload file size limit
   above the largest archive an agency will send (Pro plan: up to 500 GB). The
   `agency-library` bucket inherits it.
3. **App env** (Railway): set `KAIZORA_SECRETS_KEY` (`openssl rand -base64 32`)
   and `KAIZORA_WORKER_SECRET` (any long random string). Optional ones are in
   `.env.*.example`. Keep `KAIZORA_SECRETS_KEY` stable — changing it makes saved
   connector tokens and model keys unreadable.
4. **Edge function.** `supabase functions deploy run-library-worker`, then set
   its secrets `APP_URL` and `KAIZORA_WORKER_SECRET` (same value as the app),
   and schedule it every minute: Integrations → Cron → Create job → type
   "Supabase Edge Function", `run-library-worker`, method POST, schedule
   `* * * * *`. If the run log shows 401, add the header
   `Authorization: Bearer <anon key>`. Without this job, work only runs when
   someone triggers it, and the Agents page shows the "agents haven't started"
   warning.
5. **First account.** Have the agency sign up, then grant access in
   `/superadmin/enterprise`.
6. **Company sign-in (optional).** SAML SSO needs Supabase's SSO add-on (Pro
   plan). Set `SUPABASE_ACCESS_TOKEN` (a Supabase personal access token) on the
   app and `/superadmin/enterprise` creates each workspace's SAML provider when you
   press Activate; without it, run `supabase sso add --type saml --metadata-url
   <url> --domains <domains>` and paste the provider id there.
7. **Two-step sign-in** uses Supabase Auth's TOTP MFA, which is on by default.

## Storage connectors (optional)

The buttons stay disabled until the keys are set.

**Google Drive**

Drive uses the `drive.file` scope with Google's Picker: the client chooses
files in Google's own file picker (they can browse folders and select many
files at once, including shared drives), and KAIZORA can read only those
files. `drive.file` is a non-sensitive scope, so there is no restricted-scope
review or security assessment — just Google's basic verification. The
trade-off: clients choose files, they can't hand over a whole folder by link.

All of this lives in one Google Cloud project:
1. Enable the **Google Drive API** and the **Google Picker API**.
2. OAuth consent screen (External). Scopes: `drive.file`, `openid`, `email`.
   Publish the app (status "In production") so connections don't expire after
   7 days, and complete the basic verification Google asks for (app name,
   logo, privacy policy and home page on our domain).
3. Credentials → OAuth client (Web). Authorized JavaScript origins: the app URL.
   Redirect URI: `{NEXT_PUBLIC_APP_URL}/api/agency/connectors/google/callback`.
4. Credentials → API key, restricted to the Google Picker API and to the app's
   domain as HTTP referrer (also allow `https://docs.google.com/*`, which the
   Picker needs).
5. Set `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`,
   `GOOGLE_PICKER_API_KEY`, and `GOOGLE_DRIVE_APP_ID` (the project **number**,
   from the Cloud console dashboard).

MCP's `import_from_storage` covers Dropbox and S3 only — a Drive import needs a
person to choose the files in the Picker.

**Dropbox**
1. Dropbox App Console → Scoped access, Full Dropbox.
2. Permissions: `files.metadata.read`, `files.content.read`, `account_info.read`.
3. Redirect URI: `{NEXT_PUBLIC_APP_URL}/api/agency/connectors/dropbox/callback`.
4. Set `DROPBOX_APP_KEY` / `DROPBOX_APP_SECRET`. Apply for production status
   before the app passes Dropbox's development-user limit.

**S3** needs no setup on our side — the agency enters a read-only access key
for its bucket (custom endpoints work for R2/MinIO).

## MCP

- Endpoint: `{NEXT_PUBLIC_APP_URL}/api/mcp`
- Auth: `Authorization: Bearer kz_live_…` (made in `/connections`; only a
  SHA-256 is stored)
- Tools: `search_library`, `get_asset`, `get_library_overview`,
  `get_audit_report`, `list_imports`, `import_from_storage` (with
  `keep_private`), `rescore_asset`, `list_asset_on_marketplace`,
  `unlist_asset`, `set_asset_privacy`, `get_agent_activity` — each gated by
  the key's scopes
  (`library:read`, `library:write`, `decision:run`, `listings:write`).
- `rescore_asset` costs the Decision Layer's own credits for the file type
  (`decision_layer_video` / `_image` / `_audio` / `_text` in
  `credit_action_costs`). They are held when it's queued and kept only when a
  score comes back. A file that can't be scored, or a failed analysis, is
  refunded, and a second request while one is waiting is free
  (`lib/agency/rescoreBillingRules.ts`).

Quick check with the MCP Inspector: `npx @modelcontextprotocol/inspector`,
transport "Streamable HTTP", the URL above, and the bearer header.

## CLI

One package, two ways in:
- **npm**: `npm install -g kaizora`.
- **From the site**: `npm install -g {APP_URL}/cli/kaizora.tgz`, or download that file. Each server packs it from `cli/` the first time it's asked for, and keeps it in memory.

Users set it up in MCP & CLI (`/connections`, in the side panel for every signed-in account). It talks to https://kaizora.ai unless given `--url` or `KAIZORA_URL`, for example `kaizora auth --url https://staging.kaizora.ai`.

To publish a new version:
1. Raise `version` in `cli/package.json` and `VERSION` in `cli/kaizora.mjs`. `tests/kaizoraCli.test.ts` checks `--version`.
2. From `cli/`, run `npm publish`, signed in to the Kaizora npm account.
3. The site download follows on the next deploy.

## Staging test plan

1. Submit `/enterprise` → lead appears in `/superadmin/enterprise`, email arrives → grant access.
2. Upload a folder with JPG/PNG/MP4/MOV/MP3/PDF plus a zip containing nested
   folders and a few duplicates → import counters, duplicates skipped, folder tags.
3. Pause an upload mid-way, refresh, re-select the same files → it resumes.
4. Library: tags, content types, rights flags, scores and axes appear; filters and search work.
5. Audit: add a truncated MP4 (`head -c 2000000 in.mp4 > cut.mp4`), a ProRes or
   10-bit MOV, and an MP4 without faststart → flagged / re-encoded / re-muxed;
   "Original (before repair)" downloads the untouched file.
6. Auto-list: turn it on at 80 → an 80+ clean asset is listed and moderated;
   an 80+ asset with a rights flag is held; `/creator/commerce` shows the `auto_list` decision.
7. Connectors: S3 prefix import; Dropbox folder import; Drive — pick files (including from a shared drive) and confirm only those are imported.
8. Own model: connect an OpenAI or Anthropic key → Re-analyze an asset →
   "Scored by" shows the provider.
9. MCP: create a key → Inspector → `search_library`, `get_asset`, `get_audit_report`, `get_agent_activity`.
10. Agents: during an import, `/agency/agents` shows the import and Decision
    Layer agents working and the feed fills in; each import row shows
    "Analyzed X of Y · Audited Z" and links to its files.
11. Private files: import with "Keep these files private" → files show 🔒 and
    "List on marketplace" is refused with the reason. Mark a listed file
    private → it disappears from the marketplace.
12. Unlist and relist: unlist a listed file → gone from the marketplace,
    auto-list doesn't bring it back; "List again" shows the same listing again.
13. Private Vault: turn it on → every listing comes off, auto-list switches off
    and can't be turned on, the header shows "Private Vault on"; turn it off →
    nothing comes back until you list or turn auto-list on.
14. Auto-list backlog: with files already scored 80+, turn auto-list on → the
    save message says how many are being listed, and they are.
15. Client links: select files → Add to collection → create a link with a
    password, 7-day expiry and downloads off. In a private window: wrong
    password is refused, right one opens previews only; revoke → "no longer
    available". A link with downloads on downloads the original. The
    collection shows views and downloads.
16. Onboarding: a new account sees the getting-started checklist; an account
    that sent the `/enterprise` form but isn't granted yet sees "Request
    received" at `/agency`; granting access sends the "Your Agency Library is
    ready" email and notification.
17. MCP & CLI: the side panel shows "MCP & CLI" under Business on any page for
    every signed-in account. A regular account can make a key with remix:read /
    remix:write only; an agency account also sees the library scopes, client
    limits and its own AI model.
    `npm install -g {APP_URL}/cli/kaizora.tgz` → `kaizora auth --url {APP_URL}`
    with a remix:read key → `kaizora remix projects` lists the projects.

18. Clients: in the library, set a client on a few files → `/agency/clients`
    lists it with its counts. Open it → Brand kit: upload a PNG logo, add two
    colors and a font, write a guideline → saved; an SVG logo is refused.
    New Studio project → the studio opens; ask the agent for an idea → it
    follows the guideline. Add existing (projects, Decision Layer runs, client
    links) files them; Take out un-files them. New campaign → the client is
    picked. Campaign chips filter files, projects and campaigns.
19. Client rename and merge: rename a client → its files, projects, runs, links
    and an API key limited to it follow the new name. Rename it to another
    client's name → asked to merge → merged. Remove a client a key is limited
    to → refused with the reason; revoke the key → removed, its files kept.
20. Overview: Security and access is the first panel (marketplace, API keys,
    client links, AI model), each with a link to its settings.

21. Team: invite a second address as Producer → the email's link (`/join?token=`)
    accepts only when signed in with that address; the side panel shows Enterprise;
    the Studio, opened from the workspace, makes projects the owner sees and charges
    the workspace's credits. As Reviewer: the library opens, Import is refused, an
    approval step can be decided. As Viewer limited to one client: only that client's
    workspace, files and approvals open.
22. Security: set up two-step sign-in, verify, then require it → a teammate is asked
    to set it up before the workspace opens. The activity log shows every step above
    and can't be edited (an UPDATE in the SQL editor is refused).
23. Approvals: set steps Creative lead (admin) → Client → Legal (reviewer); send files;
    the sender can't approve their own step; the client step makes a review link; in a
    private window the client comments, asks for changes, then approves; the files show
    Approved in the library.
24. Reports: the period's numbers match what was done in 18–23; CSV opens in a
    spreadsheet with no formulas run.
25. Scale: on a client with Studio results, Localize into two languages (dubs appear on
    each result); Join clips (Studio → Versions) on a project with 2+ videos renders a
    "Joined video (N clips)" version; a creative test on two library files shows the
    leader by score. Connect Figma with a personal access token and import a file link:
    each top-level frame arrives as a PNG.
26. MCP: a key with library:read and campaigns:read lists clients, Decision Layer runs,
    approvals and campaigns; a client-limited key sees its clients only.

## Known limits

- Archives: `.zip` only (no tar/7z/rar). Nested zips are unpacked two levels deep.
- Google Docs/Sheets/Slides are listed but skipped (no file to download).
- HEIC and PSD files are stored, classified and audited, but have no preview.
- Library processing doesn't charge credits — the enterprise contract covers it.
- Custom S3 endpoints and own-model base URLs accept any `https://` URL the
  account enters; that is acceptable for vetted enterprise accounts, but add an
  allow/deny list before opening the tier to self-serve.
- The MCP endpoint has no per-key rate limit yet.
- Teammates limited to some clients can't use the Remix Studio or Campaigns for the
  workspace (the Studio's routes don't narrow by client yet); unlimited Producers and
  Admins can.
- In the Studio for a workspace, My Vault lists the teammate's own uploads, not the
  owner's.
- Post performance: YouTube returns views, likes and comments. Instagram returns likes and
  comments; views, saves and shares need Meta's insights permission on the app. TikTok
  needs the video.list permission. Without them the post shows a note, not numbers.
- Studio tools (dubbing, captions, upscale…), agent chat and Enhance are charged to the
  account, not a project, so reports show them apart from client costs.
- Adobe has no direct connector yet (it needs an Adobe Developer app); agents reach the
  workspace over MCP and the CLI, and Figma imports directly.
- Clients are matched by exact name, like the library's client filter and key
  limits: "Acme" and "acme" are two clients until one is merged into the other.
- The client workspace's totals cover the whole client; the campaign chips
  filter its lists (files, Studio projects, Campaigns), not the totals.
- Client-link password attempts are limited in memory (10 wrong tries per
  link and visitor every 10 minutes), per app server; it resets on deploy.
- View-only client links show image thumbnails, but stream video and audio
  from a one-hour signed URL, which a determined viewer could save.
- Private Vault scores audio and video through one model call (Gemini, or the
  account's own model) instead of the full audio/video analyzers, which also
  send audio to Replicate. Those scores are a little less detailed.

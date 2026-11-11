# Remix Studio: go-live checklist (production)

Prepared 2026-10-28 from the code and a local production build. **Nothing here has been done on production.** Production (`szyvbpmwuhpjivujuykj`) is untouched. Do the steps in order. Steps marked **(owner)** need Supabase or hosting admin rights.

---

## 0. Decisions before deploying

| # | Finding | Why it matters | Proposed fix |
|---|---|---|---|
| A | **Next.js 16.4.0 has critical security advisories** (`npm audit`: 3 critical, including unauthenticated remote code execution in the Image Optimization API with SVG (GHSA-2464-fhr4-w9xw) and in `use cache` (GHSA-673q-mjm6-r5xr); 8 advisories in total across production dependencies). The Next.js build also refuses to finish because of this. | A public deployment on this version is exposed. | Upgrade Next.js to a patched release in a separate step, then re-run the tests and the build. This changes `package.json` and the lock file, so it needs your approval. |
| B | **`package-lock.json` is not in git.** | The server may install different package versions from the ones tested here. `npm ci` needs the lock file. | Commit the lock file, after the upgrade in A. |
| C | **`/api/mcp` is not in the list of routes that bundle ffmpeg/ffprobe** (`next.config.ts`). The agent endpoint runs remix code that needs them: reference length, analysis, and the worker kick after `confirm_remix_job`. Locally the build picked them up automatically, but only for this machine's platform. | Agent uploads of video or audio, and analysis, could fail after deployment. | Add `"/api/mcp": FFMPEG_BINARIES` to `outputFileTracingIncludes`: one line, approval needed. |


**Status 2026-10-28:** **A done.** Next.js and eslint-config-next were upgraded to 16.4.3: `npm audit` no longer lists Next.js, and the full production build passes. **C done**: `/api/mcp` now bundles the ffmpeg/ffprobe binaries, confirmed in the build trace. **B open**: commit `package-lock.json`.

**Still in `npm audit` (other packages, not part of A):**
- Fix within the current major version: dompurify (critical), tar (critical, through the optional canvas toolchain), zod (high), @mapbox/node-pre-gyp (high).
- Needs a major-version upgrade: sharp, nodemailer, pdfjs-dist (high).

These need a separate decision and a test pass. They are not part of the Remix work.
---

## 1. Database: production (owner)

Supabase → production project → **SQL Editor**:

1. Run **`supabase/remix_studio_setup.sql`**. All 18 rows must show `ok = true`.
2. Run **`docs/remix_production_after_setup.sql`**. It contains, in order (17 parts):
   - output retention (30 days for unsaved results);
   - video (reference length, video prices);
   - audio (voice consent, audio price);
   - listing block (trigger);
   - the stems price row;
   - the Decision Layer suggested-price field (20261105);
   - price rows for upscaling, captions, voice cleanup, sound separation, dubbing, narration and the agent (20261106 → 20261113, all 0 until priced);
   - saved characters and products (20261107);
   - API keys limited to clients (20261114);
   - long-video price rows, 0 = not offered (20261115);
   - the Kaizora Agent memory table (20261116).

   Every part ends with its own check, and every check must show `ok = true`. For the listing block, `blocked_but_public` must also be `0`.
3. **Do not run** `20261103_marketplace_projects.sql`: the marketplace is parked.

Staging status (checked 2026-11-05): **everything above is applied**, up to 20261116.

## 2. App environment variables (owner, hosting)

These are names only; values are never put in chat or in git.

| Name | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Everything (production project) |
| `FAL_AI_KEY` | Image, video and music generation, and stems |
| `GEMINI_API_KEY` | Reference DNA and the AI checks |
| `KAIZORA_WORKER_SECRET` | The worker route. The **same value** goes in the Supabase Edge Function secrets. |
| `KAIZORA_REMIX_MAX_JOBS` (optional, default 3) | Jobs one server runs at once |
| `KAIZORA_SERVER_LOGS_ENABLED` | Leave unset or `true`. Setting it to `false` also switches off the **MCP audit log lines**. |
| `FFMPEG_PATH`, `FFPROBE_PATH` (optional) | Only if the bundled binaries can't run on the host |

## 3. Worker edge function + cron (owner)

As in `docs/remix-studio-supabase-setup.md` §2–3, on the **production** project:

- Edge Function `run-remix-worker`.
- Secrets `KAIZORA_WORKER_SECRET` and `APP_URL`. `APP_URL` is the production app URL.
- Cron job `* * * * *` running the function with `POST`.

## 4. Order of deployment

1. Finish the decisions in §0. At minimum, **A** (the security upgrade).
2. Production SQL (§1).
3. App environment variables (§2).
4. Deploy the app.
5. Edge function + secrets + cron (§3). The function calls the deployed app, so the app must be live first.

## 5. Smoke test after deployment (free first)

1. Sign in and open `/remix/studio/new`. Add an image, then **Analyse**. DNA must show **Ready**.
2. Review the plan. A price must be shown, and nothing charged.
3. Run one 1K image (about $0.15). It must reach **Ready**, with ratings and the credits charged.
4. Upload an audio file, then Analyse. Tempo and key show, or "not measured" with a reason.
5. Agency key check, optional:
   - `kaizora auth --url https://<site>`
   - `kaizora credits`
   - `kaizora remix projects`

   Paid agent jobs only with your approval.
6. Logs: `[remix/worker] run complete` appears after a job. `[mcp] remix tool call` appears for agent calls.

## 6. Long videos (20–30 s), before pricing them

- They run on Seedance 2.5 only (no backup model) and are refused until the superadmin sets a price per length in Credits & Usage (rows `remix_project_video_*_20s/25s/30s`, SQL 20261115; **0 means not offered**, not free).
- Before pricing: generate one 30 s video at 720p and at 1080p in the test round and time it. A job runs inside one web request; if a run takes longer than the hosting plan's function time limit, the job is retried, which pays the provider again. Price these lengths only if they finish well inside that limit.
- Provider cost: about $0.47 per second at 720p (a 30 s video is about $14).

## 7. Known limits to keep in mind

- **Unsaved results are deleted after 30 days.** That includes stems of unsaved results and of uploaded tracks. Stems of results saved to the Library are kept: they are copied next to the saved file. After 30 days, the studio may offer to split an unsaved result again, which is charged again.
- **The agent rate limit is per server instance**: 120 reads, 20 actions and 10 paid starts per key per minute. With several instances, a key can exceed it by that factor.
- MCP can't prove that a human approved a charge. It requires `confirm: true` with the exact estimated amount, and the tool text tells agents to ask their user first.
- The Library item page does not show stems yet. That page is shared with the parked marketplace.
- `test@yopmail.com` is an agency account on **staging** (it was set up for the agent test). It stays there unless you ask for it to be removed.

## 8. Studio automation round (2026-11-04)

What changed for the creator: one drop area (the analysis picks each image's role), Keep ticked from the roles, output type / shape / length taken from the references, ready-made prompt ideas, the price worked out by itself and shown on Generate (still the creator's click), a frosted-glass progress card with the real step and time, the result filling the canvas, and tools in one tab row. After every image or video result the thumbnail, poster, keyframes and the other shapes (16:9 · 9:16 · 1:1 · 4:5) are made automatically (free), and the version is named from the prompt. Captions, upscale and dubbing stay one click each (they can be priced; dubbing needs consent).

Before deploying this round:

- **New dependency:** `mediabunny@1.61.6` (pinned) shrinks big videos in the browser before upload (same resolution, frame rate and sound; only the bitrate drops; the original is used if it saves under 20% or anything fails). The deploy must run `npm install` so it is included.
- **No new SQL.** The image analysis now also returns `best_use` inside the stored DNA JSON (no column change).
- **Video check is fairer:** motion stability is rated on 3 pairs of frames a moment apart (15/18 %, 50/53 %, 85/88 %), with normal movement excluded. Six frames go to Gemini instead of three (a fraction of a cent more per video).
- **Time per video, measured on staging:** a 15 s Seedance 2.5 video took about 11½ minutes in total (≈ 10 min generation at fal, 49 s saving, 37 s checking). Confirm the hosting function time limit is above that **for 15 s videos too**, not only 20–30 s: a run cut off by the limit is retried, and the provider is paid again.
- **Staging only:** test prices were set for 20/25/30 s (scaled from the 15 s price: 720p 94 / 117 / 140) and 1,000 test credits were added to `test@yopmail.com`. Production still has 0 (not offered) for those lengths until the superadmin prices them.
- **Automatic retries** (default 2) are a superadmin setting in Remix billing. They re-run only for kept elements (face, identity, product…) rated below the minimum; small motion softness is shown, not retried; since 2026-11-05 a clear glitch (rated 50 or less) gets a fresh take, and an edited video is retried only for the people and products put in. The Generate button shows the most it can cost ("up to 210" for 70 + 2 retries); unused credits come back.

## 9. Consistency, agent and testing round (2026-11-05)

What changed: a remixed video is now the original **edited** (only the requested change); people in new videos go to Kling; the agent reads a playbook and its own memory; images are made two at a time (best shown); fairer ratings; the new studio UI. Details and every live run: `docs/remix-studio-acceptance-audit.md`.

Before deploying this round:

- **SQL:** part 17 of `docs/remix_production_after_setup.sql` (the agent memory table, 20261116). Without it the agent still works, but it does not remember earlier runs.
- **New provider models (all on fal, same key):** `kling/v4/video-to-video/edit` (video remixes, **always 1080p** since 2026-11-05 for sharper faces: $0.141/s, billed on input + output, so a 10 s edit is about $2.82; the creator's credit price still follows the length and resolution they chose — Charles may want to price this in), `kling/v4/reference-to-video` (people in new videos when Seedance refuses a face, $0.157/s at 720p), `fal-ai/kling-video/ai-avatar/v2/pro` (a photo + a consented voice → a talking video, $0.115/s). All three are on the superadmin AI-costs page.
- **The agent playbook** `agents/kaizora-agent.md` must ship with the app (`next.config.ts` traces it for `/api/remix/`; check it is in the build trace).
- **Prices (superadmin):** every tool is still 0 credits (free): narration, voice cleanup, sound separation, dubbing, captions, upscaling, agent chat. Image requests now make 2 images, so the price shown covers both (`candidateRules.ts`). A video length rounds up so the whole clip fits (a 26 s clip uses the 30 s price).
- **Time per job, measured on staging:** a 10 s video edit about 4–5 min; a 26 s edit about 7½ min; a talking video (Kling avatar) up to **12 min**. The hosting function time limit must be above that, or a cut-off run is retried and the provider paid again.
- **Cron still needed** (§3): the worker now starts the next queued job itself as one ends (up to 15 min per run), but the cron still recovers stalled jobs and anything left after that.
- **Sign-in:** a slow connection no longer signs users out as "session expired" (`lib/clientAuthFailure.ts`, shared with the whole site).
- **Smoke test after deploy** (one paid run, about $2): a 10 s video + a product photo, "swap the X for my product", through the agent. Check the result, the fidelity number, the refund of unused credits, and Save to Library.

## 10. Ad types, speech and automation round (2026-11-06 / 07)

What changed (client request: "remix to different types of ads, UGC, DTC…"):

- **Ad types** (`lib/remix/adFormatRules.ts`): UGC, DTC, Testimonial, Unboxing, Problem → Solution, Before / After. Each is a recipe (how it is filmed, the beats, usual shape and length). The agent picks it from the request; several types make one version each from the same files (a campaign set "Ad types", up to 6). Also a campaign-set axis ("ad type") and an `adFormat` field for MCP agents. Stored in the blueprint JSON: **no migration.**
- **Speech in videos:** the agent writes the exact words for a talking video (`spoken_lines`), and every video's own voice is listened to (`speech_clarity`); garbled words get a fresh take. Extra cost about $0.01 per video (one Gemini listening call).
- **No spending setting:** the "Auto-spend up to" dropdown is gone. The agent runs each request by itself up to **250 credits** (`AUTO_SPEND_DEFAULT`); a bigger one (e.g. a set of 6 ads) or one above the balance waits for a click on its price card. Charles may want a different amount: one constant.
- **Narration** is now an agent tool ("make a voiceover saying …").
- **Robustness:** a too-long AI description no longer fails a file's analysis (it is shortened); a failed analysis is retried and the agent re-runs it itself; file downloads for the checks retry 3 times; dropdown lists are dark (they were white on white).

Measured on staging (live, 2026-11-07): a 10–15 s ad takes about 6–11 min (up to ~22 min when the checks ask for 2 retries); scores 90–95. Real provider spend for the 6 ad types + one remake: about $20.

Before deploying this round: nothing extra beyond §9 (no new tables, no new models, no new keys). Smoke test: "make a UGC ad of this product" with a person photo + a product photo; check the card says "UGC ad · Video · 9:16 · 15 s", and that the speech is clear.

## 11. Quality switch and studio redesign (2026-11-07, Charles's feedback)

- **Budget / Standard / Premium** next to the prompt. Budget = Seedance 2.0 at 480p, Standard = Seedance 2.0 at 720p, Premium = Seedance 2.5 (unchanged). Budget images use Nano Banana 2.1. Videos over 15 s are always Premium.
- Price rows: `supabase/migrations/20261117_remix_quality_prices.sql` (part 18 of the production SQL). They start at 0 = free until the superadmin sets them in Credits & Usage. **Not yet applied on staging** (needs approval).
- Studio: one prompt bar under the result (Elements & Characters, quality, Generate), files panel renamed "Elements & Characters", the add button is always visible (rights asked in a pop-up when adding), drop files anywhere.
- Not done yet: Wan / Hailuo as cheaper video models (needs a small paid test, under $3, with approval).

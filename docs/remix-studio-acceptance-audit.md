# Remix Studio — acceptance audit (Phase 9, living)

**Updated 2026-11-05** after a full re-check (tests, type-check, lint, production build, every file this audit names, the staging database) and the live test round. **All nine workflows are now live-tested.** New since 2026-10-30: video remixes edit the original (absolute consistency), the Kaizora Agent does the work and learns (playbook + memory table), fairer AI ratings, two images per request, the new studio UI, and the fixes found while testing (listed in §1). The scope is Remix Studio plus the MCP/CLI agent access of Master Prompt §22. The Decision Layer was not modified. The environment is local dev against the **staging** Supabase project; production is untouched.

**Close to final.** What is still open is in §4: tools not yet run live, prices only the superadmin can set, and a signed-in visual pass of the older panels.

Statuses, as the spec defines them:
- **IT**: implemented and tested
- **INFT**: implemented but not fully tested
- **PI**: partially implemented
- **DEF**: deferred
- **BLK**: blocked or unsupported

"Tested" means automated tests (`node --test`, pure logic, plus real sharp and ffmpeg where noted). "Live" means a real provider run on staging.

## 1. Commands and actual results (re-checked 2026-11-07; see go-live checklist §10 for the ad-types round)

| Command / check | Result |
|---|---|
| Whole project: `node --experimental-strip-types --test tests/*.test.ts` | **725 / 725 pass (2026-11-07).** Was 707 / 707 on 11-05. The 2 older failures were Windows-only test-setup problems, fixed 11-05: the credits-reader scan built a `D:\D:\…` path (`.pathname` instead of `fileURLToPath`; the scan now runs and finds no offender), and the media-relay test server listened on 127.0.0.1 while `localhost` resolved to ::1 first. No app code changed. |
| `npx tsc --noEmit` (whole project) | **0 errors** |
| `npx eslint` on `app/remix`, `lib/remix`, `lib/agency`, `app/api/remix`, `cli` | **0 problems (0 errors, 0 warnings).** Fixed 11-05: the classic studio called helpers before they were defined and set state straight inside effects; unused imports removed; icons marked decorative; the plain `<img>` tags for short-lived signed links marked as intended; loose `any` types go through one documented alias, `app/remix/legacyTypes.ts`. |
| `next build` (production, Next.js 16.4.3, staging env) | **passes (re-run 2026-11-07)**: compiled, 204 pages generated; the same 2 old warnings about dynamic file tracing in the ffmpeg helper. |
| Unauthenticated calls (`/api/remix/projects`, `/api/remix/subjects`, `/api/remix/projects/[id]/agent`, `/api/mcp`) | **401** on all |
| Protected files | `lib/licenses.ts`, `lib/licenseEnforcement.ts`, `20260830_commercial_lineage_enforcement.sql` and `app/decision-layer/page.tsx`: last changed 2026-10-09, before this work. No Decision Layer file changed after 2026-10-23. |
| Files named in this audit | 98 of 98 source and SQL files exist; all 51 named test files exist. |
| Staging database | **All migrations applied**, up to 20261116 (agent memory). Checked: saved cast table, Decision Layer pricing column, agent memory table, every tool's price row. Still **0 credits (free) until the superadmin prices them:** voice cleanup, sound separation, dubbing, agent chat. |
| Staging jobs and credits | No job stuck. All 8 failed jobs since 2026-11-04 charged 0 (refunded). The stuck 20 s job of 2026-11-04 (282 credits, killed by dev-server restarts) was marked failed and refunded. |

### Fixes found while testing (2026-11-05)

| Found | Fixed |
|---|---|
| Kling redraws the whole frame, so a correct edit scored ~70 ("matches closely" with 74) | The checker names a difference level (none / minor / noticeable / major / missing / not visible) and the score comes from a fixed table; the same video went from ~80 to 90 overall |
| A face swap copied the likeness at ~72 | Kling gets a face close-up as well as the photo (`faceCrop.ts`); the checker compares close-ups at the same scale; face 72 → 89–90 |
| Retries could not fix scene drift in edits (2 wasted retries) | Edits retry only for the people and products put in (`editRetryElements`) |
| A face turned away scored "weak" and caused 2 wasted retries | "Not visible" is not rated and never retried; re-scored 92, passed |
| Seedance flagged its own output as a copy of the creator's AI-made song | One more take without sending the song, then the song is laid over the video |
| A video edit kept the original sound even when a song was given | The creator's track is used when there is one |
| A 26 s video came out 25 s (lengths are sold in 5 s steps) | The length rounds up so the whole clip fits (26 s at the 30 s price, approved) |
| Hands smeared in edits (motion 75) | The edit prompt asks for solid hands and held objects (next run: motion 90); a clear glitch (≤50) gets a fresh take |
| A slow page load signed users out ("session expired") | A network timeout is no longer treated as an expired session (`clientAuthFailure.ts`) |
| The best try lost ties to an earlier, lower-rated one | Ties go to the higher overall rating (`isBetterAttempt`) |
| A consented voice recording was always blocked (the plan never loaded `voice_consent`) | `blueprints.ts` loads it |
| Sound separation returned near-silence for drums (fast mode) | Quality mode (`sfxRules.ts`) |
| Seedance refuses every realistic person, so photo → video with a person failed | Photo + voice → a lip-synced talking video (Kling AI Avatar v2 Pro); any other likeness refusal → Kling 4.0 reference-to-video from the same references, song laid over (`klingRules.ts`) |
| The avatar model wrote fake text on clothing (caught by the checker) | The prompt forbids added text, letters and logos |
| A Decision Layer hand-off filled only the manual settings | Its first prompt also fills the agent box |
| §8 "no silent fallback" (scope re-check 11-06): a failed video edit fell back to generating with no record anywhere; model switches were only in the metadata file | Every fallback is recorded on the job step and the version metadata, and the result shows a plain note (`fallbackNotes.ts`, `versions.ts`, `CanvasView.tsx`) |
| Shots 4–6 of a 6-shot set stayed queued (3 run at a time; nothing started the next one without the cron) | The worker starts the next queued job as one ends (up to 15 min per run; the cron covers the rest) |
| The agent always upscaled videos to 4K (and said 1080p) | It passes the size asked for (`target`) |

### Live runs on staging

| Date | Run | Result | Cost |
|---|---|---|---|
| 10-27 | Image remix | ✅ checks pass, charged 20 of 60 reserved | ~$0.15 |
| 10-27 | Image → video | ✅ | ~$1.50 |
| 10-27 | Audio remix | ✅ listening check weak, 2 automatic retries, charged 30 of 30 | ~$0.01 |
| 10-27 | Image + song → video (×2, final after fixes) | ✅ face and identity pass, charged 30 of 90 | ~$3 |
| 10-28 | Video DNA (whole clip and 8-frame paths) | ✅ the frames path counted 2 shots correctly after a prompt fix | <$0.03 |
| 10-28 | Campaign set, 3 image variants (beach, cabin, Tokyo) | ✅ each charged 20 of 60; repeated start → same job; labels and metadata tag correct | ~$0.45 |
| 10-28 | "Fits the scene" re-check of those 3 | ✅ catches the pasted look: cabin 30, Tokyo 60 (weak); beach 85 (pass) | <$0.05 |
| 10-28 | Stems from a result (4 stems) | ✅ 28 s, charged 10 once; a repeat is free; the stems are genuinely different | <$0.01 |
| 10-28 | Stems: double-press marker | ✅ busy → 409, 0 charged; free → 10; repeat → 0 | <$0.01 |
| 10-28 | Stems from an uploaded track | ✅ charged once; a repeat is free | <$0.01 |
| 10-28 | Stems saved to the Library | ✅ 4 stem files copied and listed on the asset; a repeat save → no duplicates | free |
| 10-28 | Agent run through the CLI and MCP (image, our "KAIZO" bottle) | ✅ charged 20 of 60; checks 90–95 (scene 95); every refusal case passed; keys revoked | ~$0.15 |
| 10-28 | Agency library file as a reference | ✅ refusals, warnings, analysis and price; no generation | free |
| 11-05 | Face swap in a 10 s vlog (Kling edit) | ✅ same street, camera and timing; face 89, hair 92, clothing 90, identity 90 after the face close-up fix | ~$5.64 (3 takes, before the retry fix) |
| 11-05 | Image ad, man + sneaker (2 images per round) | ✅ round 1: both weak, not saved; round 2: one passed (90 on every element) and shown; charged 80 of 120 | ~$0.60 |
| 11-05 | Sneaker swap on a skate clip (Kling edit) | ✅ first try; only the shoes changed; 90–97; charged 50 of 150 | ~$1.88 |
| 11-05 | 26 s cooking vlog, woman → man (the client's long-video case) | ✅ the same man and kitchen from 0 to 24 s, no drift; 90–97, motion 75; first try; 117 of 351 | ~$4.70 |
| 11-05 | Coffee cup → can (after the hands fix) | ✅ first try; motion 90; check 28 s; 4 min 10 s in all; project named automatically; 50 of 150 | ~$1.88 |
| 11-05 | W6 audio → video (night market photo + song, Seedance 2.5) | ✅ after the copyright-refusal fix; 90; 50 of 150 | ~$1.50 |
| 11-05 | W8 video + audio → video (dance + song, "make it sunset", Kling edit) | ✅ same dancer and moves at sunset, with the song; first try; 50 of 150 | ~$1.88 |
| 11-05 | W9 image + video + audio (woman's photo + boardwalk + song, Kling edit) | ✅ she replaces the man, same walk, with the song; the face is turned away as in the original. Charged 150 (2 retries for the unseen face); with the "not visible" fix the same video scores 92 and passes | ~$5.64 |
| 11-05 | Tools on real results: narration, voice cleanup, dubbing (es), sound separation, upscaling (image ×2, video 1080p), saved cast, shot controls | ✅ all produced real files (checked: lengths, sizes, loudness); 0 credits (prices not set) | ~$1.50 |
| 11-05 | Talking video (man's photo + his consented voice, Kling AI Avatar) + captions | ✅ lip-synced; 90 on every element after one retry (fake text on the hoodie caught); captions word-perfect, burned in | ~$2.10 |
| 11-05 | Decision Layer hand-off, signed in | ✅ redirect, rights, project with photo, plan, first prompt and DL price | free |
| 11-05 | B-roll pack, 6 shots of the sneaker (real API, as the button) | ✅ one consistent ad: Seedance 2.5 for product shots, Kling 4.0 took over when the man appeared; a repeated press started nothing new; 270 of 540 charged. Found: shots 4–6 stayed queued (fixed: the worker starts the next job as one ends) | ~$5 |
| 11-05 | **Full creator flow** (latte-art clip + SUMMIT bag photo): upload → agent swaps the bag → "Upscale it to 1080p" → Save to Library | ✅ 90–97, first try, 50 of 150; the agent upscaled and offered a fix for a small smear; saved with the upscaled copy, the source list and the listing rules; the project was named automatically. Found: the agent upscaled to 4K while saying 1080p (fixed) | ~$2.50 |
| 11-05 | Real-song tempo and key (3 new instrumentals) | ✅ made at 95 / 122 / 110 BPM → measured 96 / 122 / 110; keys G minor and D major, one "no clear key" (stated, not guessed) | free |

## 2. Traceability matrix

"Dep" means a provider or infrastructure dependency. Test file names leave out the `tests/` prefix.

### Workflows (§4: all nine in final scope)

| ID | Requirement | Evidence | Tests | Live | Gap | Status |
|---|---|---|---|---|---|---|
| W1 | Image remix, 1–14 references | `falImageGenerator.ts`, `promptBuilder.ts` | remixGeneration, remixBlueprint, remixMultimodal | ✅ 10-27, 10-28 (×5) | — | **IT** |
| W2 | Video remix (a video as the main reference) | `falVideoGenerator.ts`: the source video is **edited** (Kling 4.0 Video Edit, `videoEditRules.ts`); generating (Seedance) is the fallback | remixVideoRules, remixVideoGeneration, remixVideoEdit | ✅ 11-03 (Seedance), 11-05 (edit, ×5) | — | **IT** |
| W3 | Audio remix | `falAudioGenerator.ts`, `audioPrompt.ts` | remixAudioRules, remixAudioGeneration | ✅ 10-27 | — | **IT** |
| W4 | Image → video | Seedance routing | remixVideoRules, remixMultimodal | ✅ 10-27 | — | **IT** |
| W5 | Video → video | the original edited, only the requested change (face swap, product swap, 26 s long video) | remixVideoEdit, remixFaceCrop | ✅ 11-05 (face swap, sneaker swap, cup → can, 26 s vlog) | — | **IT** |
| W6 | Audio → video | Seedance `audio_urls`; it needs a picture or clip (`audio_needs_visual` blocks audio alone); a "copy of the song" refusal gets one take without the song, which is then laid over | remixAudioRules, remixVideoEdit | ✅ 11-05 (night market + song) | — | **IT** |
| W7 | Image + audio → video | role-aware prompt | remixMultimodal | ✅ 10-27 (×2) | — | **IT** |
| W8 | Video + audio → video | the video edited; the creator's song replaces its sound | remixMultimodal, remixVideoEdit | ✅ 11-05 (dance + song, sunset) | — | **IT** |
| W9 | Multimodal (image + video + audio) | source map and priorities; the person from the photo put into the video, with the song | remixMultimodal (7-reference and conflicting setups) | ✅ 11-05 (photo + boardwalk + song) | — | **IT** |

### Engine

| ID | Requirement | Evidence | Tests | Gap | Status |
|---|---|---|---|---|---|
| E1 | Reference intake: library (image, video, **audio**), upload, Decision Layer, **agency library**; limits; rights; **creator-chosen order (priority)**; source label on every reference | `projects.ts` (incl. `agencyLibraryReference`, `reorderReferences`), `projectRules.ts`, `rights.ts`, `ReferenceStack.tsx` | remixProjects, remixRights, mcpRemixWriteTools, remixScopeGaps; live refusals; live reorder (swap, refusals, 401) | — | IT |
| E2b | v1.0 §24 analysis fields added 2026-10-31: image shadows and spatial relationships; audio rhythm, dynamics, melody, harmony and sound effects (tempo and key stay measured, never guessed). Editable by the creator; older analyses still load | `dnaSchema.ts`, `ReferenceStack.tsx` | remixDnaFields | Live 11-05: present on real files (image: shadows, spatial relationships; audio: rhythm, dynamics, melody, harmony, sound effects) | IT |
| E2 | Media DNA for every claimed type: image, **video**, audio | `dna.ts`, `dnaSchema.ts` (video: whole clip ≤19 MB with sound, else 8 frames, no sound, stated) | remixDna, remixVideoDna, remixAudioDna; live Gemini | — | IT |
| E2a | Audio tempo and key **measured** from the signal (only when stable; otherwise "not measured" with the reason) | `audioMeasure.ts` | remixTempoKey; synthetic bench: tempo 10 right / 0 wrong / 5 not reported, key 11 / 0 / 4; **live 11-05 on 3 real songs: 95 / 122 / 110 BPM → 96 / 122 / 110** | — | IT |
| E3a | Multi-model orchestration (v1.0 §28, §31 "Change model"): the router lists every model that can honour the plan, best first (video: Seedance 2.5, then Seedance 2.0; images: Nano Banana Pro, then Nano Banana 2.1); a run moves to the next model only on an outage, overload, timeout or that model's own input limits, never after a content or safety refusal or an account error. Studio plans stay within the backup's limits, so the backup can always take over. The switch is recorded on the job step and in the version metadata (`generation.fallbackFrom`). Music stays on ACE-Step (no other fal model remixes a reference track) | `orchestrationRules.ts`, `modelCatalog.ts`, `falVideoGenerator.ts`, `falImageGenerator.ts`, `worker.ts`, `metadataRules.ts` | remixOrchestration (5); live 11-05: Seedance 2.5 (W6), Kling 4.0 Video Edit (W2, W5, W8, W9), Nano Banana Pro edit (image ad) | The Nano Banana 2.1 backup has not had to take over in a live run yet | IT |
| E3c | Longer videos (Seedance 2.5): outputs of 20, 25 and 30 s and reference clips up to 30 s (each kind adds up to at most 30 s); plans over 15 s run on 2.5 only and say so. The long lengths are offered only once the superadmin prices them (0 = not offered, never free; the plan refuses them before any estimate); the studio greys them out until then. The price lookup no longer turns an unknown length into the 5 s tier | `blueprintRules.ts`, `videoLengthRules.ts`, `blueprints.ts`, `pricing.ts`, `modelCatalog.ts`, `projectRules.ts`, `IntentPanel.tsx`, `ReferenceStack.tsx`, `/api/remix/video-lengths`, SQL 20261115 | remixLongVideo (3) + updated length tests; live: lengths 5/10/15 offered, a 30 s plan refused while unpriced, 10 s still priced, 0 credits | Live 11-05: a 26 s video edited as one piece, consistent 0–24 s, 7.5 min. The length now rounds up so the whole clip fits (26 s at the 30 s price, approved 11-05; `autoVideoLength`) | IT |
| E3b | Image plans with more than 6 photos show a warning (never a block): Nano Banana Pro keeps about 6 at full detail out of the 14 it accepts (published guidance), so the creator is told to put the most important photos first | `blueprintRules.ts` (`many_image_references`) | remixOrchestration | — | IT |
| E3 | Keep / Change / Add → validated blueprint and cost estimate | `blueprintRules.ts`, `blueprints.ts` | remixBlueprint; live estimates (studio, MCP, CLI) | — | IT |
| E4 | Conflicts and locks handled honestly (block vs warn) | `detectConflicts` | remixBlueprint, remixMultimodal, remixAudioRules; live block ("Analyse every reference first") | — | IT |
| E5 | Role ↔ media rules | `roleFitsMedia` | remixMultimodal 6.1 | — | IT |
| E6 | Source map and priorities | `blueprint.sources` | remixMultimodal 6.2 | — | IT |
| E7 | Audio/video sync | sync conflicts | remixMultimodal 6.4 | Lip-sync accuracy is not measurable (stated) | IT |
| E8 | Real job progress (queue, claim, heartbeat, status) | `jobs.ts`, `worker.ts` | remixPipeline, remixResume; live status sequence running → checking → done | The cron edge function is per client; jobs start immediately on Generate | IT |
| E9 | Credits idempotent: reserve, settle, partial, refund | `credits.ts`; unique (owner, idempotency_key) | remixCredits, remixPipeline; **live**: partial settle 20 of 60, retry billing 30 of 30, same key → same job | — | IT |
| E10 | Consistency checks without fabricated scores, incl. **"fits the scene"** for subjects placed into a new scene | `consistency.ts`, `checkRules.ts` (`scene_integration`) | remixChecks, remixVideoChecks; live re-check | Face-match not used (decision: Gemini only). Since 11-05 the checker names a difference **level** and the score comes from a fixed table (`DIFFERENCE_SCORES`: none 97, minor 90, noticeable 75, major 50, missing 15); "not visible" is not rated. The check model is Gemini 4 Argon. | IT |
| E10a | Overall fidelity: the average is kept (user decision), with the **weakest element** shown beside it | `overallFidelity`, `weakestElement` | remixChecks; live (weakest clothing 85) | §10 asks for no averaging without a documented method. The average is kept by decision and labelled "average of AI ratings, not a measurement". Since 11-05 it is shown large and coloured (green 90+, amber 80+); the per-element ratings fold away unless one is weak; "weakest" shows only when it lags by 5+ | IT (by decision) |
| E11 | Bounded, cost-safe auto-correction | `correction.ts`, superadmin retry settings (max 2) | remixCorrection, remixPipeline, remixAllTries; live 2 retries | A weak "fits the scene" result does not retry (needs approval). Since 11-05: an edited video retries only for the people and products put in; a clear motion glitch (≤50) gets a fresh take, small softness is shown; ties go to the higher overall rating | IT |
| E12 | Failure recovery (names the reference; refund) | `failureRules.ts` | remixMultimodal 6.5 | — | IT |
| E13 | Versions keep earlier results; Make changes branches | `versions.ts` | remixVersions | — | IT |
| E14a | Marketplace integration points for saved remixes: the Library item page says "Made in Remix Studio" and shows the stems to the owner only (no more "Rotated: undefined°" on AI remixes); the listing price starts from the Decision Layer suggestion | `app/assets/[id]/page.tsx`, `app/creator/assets/[id]/page.tsx` | remixScopeGaps; no new lint errors | Visual check signed in | INFT |
| E14 | Saving keeps lineage and licensing; listing block | `saveVersion.ts`, `listingRules.ts`, trigger 20261102 | remixSave, remixListing; trigger verified on staging | — | IT |
| E15 | Output retention (30 days) | `retention.ts`, 20261030 | remixRetention | Unsaved stems expire too (stated) | IT |
| E16 | Face-match | slot returns null | — | User decision | DEF |
| E17 | Campaign sets (2–6 variants of one plan, one run each) | `campaignRules.ts`, `IntentPanel.tsx` | remixCampaign; live 3-variant set | — | IT |
| E17a | **B-roll pack** (Social, §14): a ready campaign set of 6 short supporting shots, no one talking to camera; editable; each an ordinary video run and charge | `BROLL_PACK` in `campaignRules.ts`, "Fill with a B-roll pack" in `IntentPanel.tsx` | remixBroll | Live 11-05: 6 shots, consistent product; idempotent | IT |
| E18 | Shot controls (camera move, framing, lens, lighting presets for visual outputs) | `shotPresets.ts`, `ShotControls.tsx` | remixShotControls; live 11-05: low angle, 24 mm, neon rim light reached the plan (`modify.camera`, `modify.lighting`) and the photo; 90–97 | IT |
| E19 | Saved cast: save a character or product (with extra angles) and add it to any project | `savedSubjects.ts`, `savedSubjectRules.ts`, `CastPanel.tsx`, `20261107_remix_saved_subjects.sql` | remixSavedSubjects | Live 11-05: the sneaker saved as a product and added to another project (free) | IT |
| E20 | **Absolute consistency for video** (client, 11-04): a remixed video is the original **edited**, only the requested change; the rest of every frame, motion, camera and timing stays. People and products from photos are elements; a person also gets a face close-up. The checker compares the scene with the original frame for frame and the subjects with their photos | `videoEditRules.ts`, `falVideoGenerator.ts` (`editVideo`), `faceCrop.ts`, `faceCropRules.ts`, `consistency.ts` (`checkEditedScene`, run in parallel) | remixVideoEdit, remixFaceCrop | ✅ 11-05 (5 runs, W5, W8, W9) | IT |
| E21 | **Several versions per request** (client): images are made two at a time, the best shown first; a weak or broken try is never saved; videos are made once (approved 11-05) and improved by retries. The price shown covers every image made | `candidateRules.ts`, `pipeline.ts`, `blueprints.ts`, `jobs.ts` (newest version = the one shown) | remixAllTries | ✅ 11-05 image ad | IT |
| E22 | **Agent direction file and memory** (client, 11-04): the agent reads a playbook (`agents/kaizora-agent.md`) and a memory table of its earlier runs (request, settings, outcome, fidelity, kept or not), and is given recent ones as context | `agentMemory.ts`, `agentMemoryRules.ts`, `agentChat.ts`, `20261116_remix_agent_memory.sql` | remixAgentMemory | ✅ 10 memory rows from the 11-05 runs | IT |
| E24 | **People in new videos** (Seedance refuses realistic faces): a photo + a consented voice becomes a lip-synced talking video (Kling AI Avatar v2 Pro, $0.115/s); any other video refused for a likeness is made by Kling 4.0 reference-to-video ($0.157/s at 720p) from the same references, with the song laid over | `klingRules.ts`, `falVideoGenerator.ts`, `genUsage.ts`, superadmin AI costs | remixKlingPeople | ✅ 11-05 talking video (90 on every element after one retry; the avatar took ~12 min) | IT |
| E23 | Projects are named from their first request (never replacing a chosen name) | `autoProjectTitle` in `versionLabel.ts`, `worker.ts` | remixAllTries | ✅ 11-05 | IT |

### Creator presets (§14: all in final scope)

| ID | Preset | Evidence | Tests | Gap | Status |
|---|---|---|---|---|---|
| P1–P11 | Photographer, Fashion, Product, Filmmaker, Music producer, Vocalist, Social, Advertiser, Game dev, Influencer, Multimodal | `presets.ts`; preset in the blueprint; guidance in the prompt; picker | remixPresets | Picker checked signed in 11-05 (Product). Updated limits: campaign sets now cover multi-view and variant needs; stems and measured tempo/key now exist. Captions, voice cleanup, dubbing (with voice consent, no lip-sync) and B-roll packs now exist and the preset limits say so. Still unsupported (stated): 3D, exact label text, lip-synced dubbing. | INFT |
| P12 | **Ad types** (client request 2026-11-07): UGC, DTC, Testimonial, Unboxing, Problem → Solution, Before / After | `adFormatRules.ts`; `adFormat` in the blueprint, the prompt recipe, the agent (`ad_formats`, one version per type), campaign axis "ad type", MCP plan field | remixAdFormats | Live 11-07, one of each through the screens: all look like their type, scores 90–95 (Testimonial unrated: network drop during the check, now retried). Headlines/ad copy are not drawn (stated). | INFT, live |
| P13 | **Speech in generated videos** | Agent `spoken_lines` → exact words in the prompt; `speech_clarity` listening check; garbled (≤ 75) → fresh take (`correction.ts`) | remixSpeech | Live 11-07: the first UGC ad's last 5 s were invented words; after the fix the transcript matched the script word for word, speech rated 90. | INFT, live |

### Canvas and UX (§13)

| ID | Requirement | Evidence | Tests | Gap | Status |
|---|---|---|---|---|---|
| U1 | Layout (client 11-04: "modern, minimal, exciting"): a full-screen stage with two slow lights behind it (off when the system asks for less motion), the controls on floating glass, no borders or icon backgrounds, a version strip with each version's fidelity, the result rising into view, a Back chevron; the studio slides over when the agent panel opens | `page.tsx`, `VersionList.tsx`, `AgentPrompt.tsx`, `CanvasView.tsx`, `globals.css` (`kz-*`) | a11y guards; studio 200 | ✅ signed-in screenshots 11-05 (desktop). Phone width not checked | IT (desktop) |
| U2 | Compare (single, side by side, split), linked playback | `CanvasView.tsx` | — | ✅ signed-in screenshots 11-05 on a real video (cup → can): side by side with linked playback, split with the divider, the timeline with the 3 check points | IT |
| U3 | Video and audio timelines | `MediaTimeline.tsx`, `waveform.ts` | remixTimeline | Visual check | INFT |
| U4 | Accessibility | studio components | remixSecurityAudit guards (contrast ≥4.5:1, text ≥10px); 11-05 accessibility-tree pass signed in (what a screen reader reads), 3 states (result, agent panel, manual settings): **0 unnamed controls** of up to 91 (buttons, fields, sliders, tabs, checkboxes); headings and landmarks present (Canvas, Files, Versions; the agent panel is a named dialog). The only unnamed image is the Next.js dev-tools logo (dev only) | A person using a real screen reader is still worth one pass | IT |
| U5 | **Kaizora Agent** (since 11-04 it does the work, not only advice: it plans from the files, starts jobs by itself within the creator's auto-spend limit, shows a card with the exact price above it, and reports back; live ✅ on every 11-05 run). Originally: Remix Agent chat (§13 optional, built on request): a collapsible panel reusing the classic studio's assistant (Gemini, same voice), with §13's fixes: real reference images and the selected result (an image, or 3 video frames) are attached; it says what it was not given (audio, video references); the last 12 messages / 12k characters are kept; the project is read on the server for its owner; data is fenced as not-instructions; advice only (it never changes the plan or spends). The classic assistant no longer claims to see images it isn't given | `agentChat.ts`, `agentChatRules.ts`, `AgentChat.tsx`, `app/api/creator-agent/route.ts` | remixAgentChat, remixStudioAgent; live: price, refusals, 404s, 401, and every 11-05 run started from one sentence | — | IT |
| U6 | New panels: video DNA editor, measured tempo/key, campaign set, stems, the weakest-element line | `ReferenceStack.tsx`, `IntentPanel.tsx`, `StemsBar.tsx`, `CanvasView.tsx` | contrast guard (caught and fixed one) | Visual check | INFT |

### Output packages (§15)

| ID | Requirement | Evidence | Tests | Gap | Status |
|---|---|---|---|---|---|
| O1 | Master output, private, checked by its bytes | `outputStorage.ts`, `fileSniff.ts` | remixOutputs, remixSecurityAudit; live | — | IT |
| O2 | Metadata JSON (incl. the campaign tag and weakest element; no secrets) | `metadataRules.ts` | remixOutputs 8.1; live campaign tag | — | IT |
| O3 | Aspect-ratio variants (crop, labelled, free), made automatically after each result | `variants.ts` (`autoShapes`) | remixOutputs 8.2 (real sharp and ffmpeg) | ✅ 11-05: 16:9, 1:1 and 4:5 made from a real result | IT |
| O4 | Poster and keyframes (extracted), made automatically after each result | `createStills`, `autoStills` | remixOutputs 8.3 (real extraction) | ✅ 11-05: stored for a real video result: `poster.jpg`, `thumbnail.jpg`, `keyframe-15/50/85.png`, plus `16x9`, `1x1`, `4x5` shapes | IT |
| O5 | Audio full mix | `falAudioGenerator.ts` | remixOutputs 8.4; live | — | IT |
| O6 | **Stems** (vocals, drums, bass, other, or 6 with guitar and piano), AI-separated and labelled so | `stems.ts`, `stemRules.ts` (fal-ai/demucs) | remixStems (10); live from results and uploads; double-charge guard live; Library copy live | Instrumental and voice-only exports are covered by the vocals and other stems, not separate files | IT |
| O7 | **Upscaling** of image and video results (Standard and Premium video, image); price set by the superadmin (0 until then) | `upscale.ts`, `upscaleRules.ts`, `UpscaleBar.tsx` (ByteDance upscaler; Topaz Starlight; Topaz image) | remixUpscale; live 11-05: image 768→1536 wide, video → 1080×1920 (Standard) | Premium (Topaz Starlight) live 11-05: a 5 s shot → 1080×1920 in 117 s, $0.61; price 0 until set | IT |
| O8 | **Captions** (Social, §14) for video results: AI transcription (fal-ai/whisper) → SRT + VTT, optional burned-in copy (bundled SIL OFL font); labelled "transcribed by AI" | `captions.ts`, `captionRules.ts`, `CaptionsBar.tsx` | remixCaptions; local burn check on a real clip (0.9 s, readable) | Live 11-05 on a talking video: SRT, VTT and a burned-in copy in 18 s; the words match the script exactly | IT |
| O9 | **Voice cleanup** (Vocalist, §14) of audio results and uploaded tracks: AI voice isolation (fal-ai/elevenlabs/audio-isolation); a cleaned copy, not a new voice; rights re-checked | `voiceCleanup.ts`, `voiceCleanRules.ts`, `VoiceCleanBar.tsx` | remixVoiceClean; live 11-05 on a narration (12 s) | Price 0 until set | IT |
| O10 | **Sound-effect separation**: the creator names a sound; AI (fal-ai/sam-audio/separate) returns the sound alone and the track without it | `sfx.ts`, `sfxRules.ts`, `SfxBar.tsx` | remixSfx; live 11-05: "drums" from a real song. Found: the fast mode returned near-silence (-64 dB); switched to quality mode (drums at -26 dB) | Price 0 until set | IT |
| O11 | **Dubbing** (Vocalist, §14 "translation/dubbing … consented"): 18 languages, audio or video, in a copy of the original voice (fal-ai/elevenlabs/dubbing); voice consent required on every request and stored beside each dub; no lip-sync (stated) | `dubbing.ts`, `dubRules.ts`, `DubBar.tsx` | remixDubbing; live 11-05: narration → Spanish in 26 s, consent record stored (`es.json`) | Price 0 until set | IT |
| O12 | **Narration** (Vocalist, §14 "narration … only where supported"): a script (≤5,000 characters) read by an ElevenLabs stock voice (fal-ai/elevenlabs/tts/eleven-v3), added to the project as an audio reference with the upload checks. The creator's own voice can't be cloned through fal, so it isn't offered (stated) | `narration.ts`, `narrationRules.ts`, `NarrationBar.tsx` | remixNarration | Live 11-05: a 9 s ad script read by "Roger", added as a reference. Own-voice narration not supported by the approved provider (stated) | IT |

### Security, rights, data integrity (§16)

| ID | Requirement | Evidence | Tests | Status |
|---|---|---|---|---|
| S1 | Auth on every route; worker secret; no user id from the body | `auth.ts`, 19 remix routes + `/api/mcp` | remixAuth, remixSecurityAudit; 401 | IT |
| S2 | Ownership and cross-user isolation | owner checks; `checkOwnStoragePath`; agent `upload_path` checked before lookup or deletion | remixProjects, remixRights, mcpRemixWriteTools; live 403 / 404 | IT |
| S3 | SSRF: no arbitrary URL fetch | `safeFetch.ts`, allowlists | remixSafeFetch, remixRights | IT |
| S4 | Safe FFmpeg | `ffmpeg.ts`, `audioFilters.ts` | remixAudioFilters, remixOutputs | IT |
| S5–S7 | No shared per-request state; no base64 outputs; rights on the server | as before | remixUsageTracking, remixSave, remixRights | IT |
| S8 | Voice consent | `voice_consent` (20261101 applied) | remixAudioRules | IT |
| S9 | Safe errors and logging | `projectErrorResponse`, `failureRules` | remixSecurityAudit | IT |
| S10 | Abuse limits | per-user one-at-a-time (429); a storage marker across servers for stems, upscaling, captions, voice cleanup, sound separation and dubbing (`storageLock.ts`) | remixSecurityAudit, remixStems, and the tests of each tool; live (stems) | IT (heavy-media limit per process) |
| S13 | A slow or dropped connection never signs a user out as "session expired"; real auth errors (401/403, bad session) still do | `lib/clientAuthFailure.ts` | clientAuthFailure | IT |
| S12 | Provider cost tracking for every Remix model (superadmin AI-costs page): captions, voice cleanup, sound separation, dubbing and narration now log each successful run at the price published on their fal page (dubbing per started minute, narration per 1,000 characters, Whisper at the published $0); the page names all 13 Remix models and files fal models under google/ and topaz/ as fal (they were shown as Replicate). A test scans the Remix code for every model it calls, so a new one can't go untracked | `genUsage.ts`, `captions.ts`, `voiceCleanup.ts`, `sfx.ts`, `dubbing.ts`, `narration.ts`, `app/superadmin/ai-costs/page.tsx` | remixCostTracking (5) | IT (rows appear on the first real runs in the test round) |
| S11 | No built-in prices for the new tools: each reads its row (0 until the superadmin sets it); reserve before the paid call, refund on any failure | `creditPricing.ts` (no fallbacks), SQL 20261104 → 20261112 | remixUpscale, remixCaptions, remixVoiceClean, remixSfx, remixDubbing, remixNarration | IT |

### Agents: MCP / CLI (§22)

| ID | Requirement | Evidence | Tests | Live | Status |
|---|---|---|---|---|---|
| M1 | MCP server with auth, an agency-only gate and scopes (`remix:read`, `remix:write` opt-in) | `lib/agency/mcpServer.ts`, `apiKeys.ts` | mcpRemixTools, mcpRemixWriteTools | ✅ missing scope refused | IT |
| M2 | 33 Remix tools over shared services (no duplicated logic) — every studio action is now reachable by agents (2026-11-03 also: change a reference's role or correct its analysis, rename a result, add photos to / delete a saved character; live 14 / 14); 2026-11-03 added the v1.0 §38 deliverables for agents (social size crops, thumbnail/poster/keyframes, list deliverables), save to Library (never lists), reorder and remove references — live 16 / 16; incl. stems, upscaling, saved cast, captions, voice cleanup, sound separation, dubbing (voice consent required) and narration; each paid tool is price first, then the exact price on confirm | `lib/remix/agentApi.ts` | remixAgentApi, mcpRemixWriteTools | ✅ | IT |
| M3 | Option A: free estimate, then explicit confirm of the exact amount; idempotent | `checkConfirmation`, `confirm_remix_job` | remixAgentApi, mcpRemixWriteTools | ✅ wrong amount and `confirm:false` refused; repeat → same job | IT |
| M4 | Uploads, Kaizora assets and **agency library** references | `create_reference_upload`, `add_remix_reference` | mcpRemixWriteTools | ✅ | IT |
| M5 | Rate limits and audit | in-memory limiter (120 / 20 / 10 per minute); `KAIZORA_LOG_MCP_AUDIT` log lines | mcpRemixTools | — | IT (per instance; logs, not a table, by decision) |
| M6 | CLI (`kaizora`) on the same endpoint: confirmation, `--json`, exit codes, no secrets printed | `cli/` | kaizoraCli (16) | ✅ full run | IT |
| M7 | Connection guide | `docs/remix-mcp-contract.md` §11, `cli/README.md` | — | — | IT |
| M7a | Keys limited by client (§23: access "scoped by workspace, client, and permitted action"): optional per key, chosen from the library's own clients. A limited key only reaches those clients' library files and Remix projects (each new project records its client); a library file used as a reference must be the project's client's; account-wide tools (overview, audit report, imports, agent feed, bulk import, saved cast) are refused; refusals read as "not found". All 34 tools go through the check (11 library tools in place, 23 Remix tools in the shared guard). Keys without a limit are unchanged | `clientScopeRules.ts`, `clientScope.ts`, `mcpServer.ts`, `api-keys/route.ts`, Agency → Settings, `20261114_agency_key_client_scope.sql` | agencyClientScope (8); live 2026-10-31 after the SQL: 27 / 27 (a key limited to client A sees A only; B and unassigned items read as not found; account-wide tools and saved cast refused; its projects are made for A; another client's file refused as a reference; an unlimited key sees everything; test data restored, keys revoked; 0 credits); unlimited keys still 34 / 34 | — | IT |
| M8 | Decision Layer results for agents | — | — | — | DEF (needs approval) |
| M9 | Customer-supplied model provider keys | — | — | — | DEF (§22.5 needs approval) |
| M10 | §22.5 client validation. Step 1 (2026-10-30): the official MCP client library (`@modelcontextprotocol/sdk` 1.32.2, used by Claude Desktop and Claude Code) over Streamable HTTP on staging: handshake; bad key refused; 34 tools with valid names and self-contained schemas; tool list 35.6 KB (about 9k tokens); read tools marked read-only; credit-spending tools labelled; readable tool errors; scope refusal; file transfer (signed upload, PUT bytes, rights required, someone else's path refused); price first and the exact price on confirm; job polling (about 1.4 s per poll, about 0.5 KB); results as links, not bytes; 5 calls in parallel; 0 credits moved; test keys revoked | `scratchpad/mcp-client-validate.mjs`; re-check 2026-11-06 against the 11-05 code (`mcp-check.mjs`): 44 tools listed (32 Remix); 11 free reads/prices on real 11-05 results answered (credits, projects, job status, versions, results, deliverables, saved cast, upscale "already made" not re-charged, captions price); an image estimate now prices 2 images (40 base, 120 max); wrong amount and `confirm:false` refused; unknown project → not found; 0 jobs, 0 credits, temporary key revoked | 34 / 34; re-check 14 / 14 | ✅ step 1 + re-check · step 2 (a real AI app such as Claude Desktop driving the tools) pending | INFT |

### Decision Layer hand-off

| ID | Requirement | Evidence | Gap | Status |
|---|---|---|---|---|
| DL1 | The DL contract is unchanged (`/remix/studio/regenerate/new`, `kaizora_remix_session`) | DL files identical to git HEAD | — | IT (by inspection) |
| DL3 | DL pricing context kept (§2C): `suggestedPrice` and `honestPricing.low` stored on the project, shown as a listing suggestion ("not a credit charge"), and copied to the saved asset's `remix_data.decisionLayerPricing` | `cleanDecisionLayerPricing`, `projects.ts`, `saveVersion.ts`, `20261105_remix_dl_pricing.sql` | Live 11-05: the DL "low" price ($15) kept and shown as a listing suggestion (the DL page sends no top-level suggested price) | IT |
| DL2 | The new studio accepts the DL session | redirect to `/remix/studio/new?from=decision-layer` → `createProject({source:"decision_layer"})`; 307 verified | Live 11-05 signed in: `/remix/studio/regenerate/new` → 307 → rights confirmation → project with the photo, plan, first prompt and the DL "low" price; the first prompt now also fills the agent box | IT |

## 3. Release gate (§20: "do not mark complete unless…")

| Condition | Met? |
|---|---|
| All nine workflows implemented or explicitly blocked | ✅ implemented · ✅ **live-tested 9 of 9** (W5, W6, W8, W9 on 2026-11-05) |
| Media DNA for claimed types | ✅ image, video, audio |
| Conflicts and locks handled honestly | ✅ |
| Blueprint and cost validated | ✅ automated and live |
| Job progress is real | ✅ live |
| Credits idempotent | ✅ automated and live |
| Scores not fabricated | ✅ AI ratings labelled as such; the average is kept by decision, with the weakest element shown |
| Correction bounded and cost-safe | ✅ live (at most 2 retries, within the reservation; unused credits refunded on every 11-05 run) |
| Versions keep earlier results | ✅ |
| Saving keeps lineage and licensing | ✅ (trigger enforces the listing block) |
| Decision Layer hand-off compatible | ✅ unchanged (no DL file changed) · ⚠️ signed-in run pending |
| Security regressions tested | ✅ |
| Every remaining gap disclosed | ✅ this document. A second scope re-check on 2026-10-28 found and fixed 5 gaps: reference order, the DL price, source labels, `alert()` in the classic pages, and library remixes opening the classic studio. |

**Verdict: all nine workflows built and live-tested; close to final.** Every requirement in scope is implemented. What remains is in §4: tools that have not had a live run yet, prices only the superadmin can set, and a few visual checks.

## 4. Needed to close

1. **Live runs:** none left. Every feature has had a live run (11-05), including a full creator flow from upload to Library.
2. **Prices (superadmin, Charles):** every tool run on 11-05 charged **0 credits** because its price is still 0: narration, voice cleanup, sound separation, dubbing, captions, upscaling, agent chat. Set them before go-live.
3. **Visual checks:** done; one pass with a real screen reader by a person is still worth doing (U4). Checked 11-05: phone width (the result now comes first), compare views and timeline, and the preset picker (Product → its description and Keep ticked automatically).
4. **Older pages:** lint errors fixed 11-05; their loose row types sit behind one alias (`legacyTypes.ts`) until decision b.
5. **Open decisions:**
   - (a) should a weak "fits the scene" result trigger an automatic retry;
   - (b) ~~remove the classic studio~~: **switched off 2026-11-05.** `/remix/studio/regenerate/<assetId>` redirects (307) to the Remix Studio for the same asset; its code is kept in the file, commented out, to restore; the "Classic studio" option is commented out of "Choose a mode". Kept on purpose: **Transform** (rotate, flip, resize — the only option for licenses that allow transforming but not AI remixing) and its review page. The Decision Layer hand-off (`/regenerate/new`) is unchanged (307 to `/remix/studio/new?from=decision-layer`, checked).
   - (c) face-match provider;
   - (d) Decision Layer results for agents;
   - (e) per-key spend limits for agents (Option B);
   - (f) commit `package-lock.json` (currently in `.gitignore`).
6. **Production:** follow `docs/remix-go-live-checklist.md` (it needs §8 updated with the 11-05 changes: `20261116_remix_agent_memory.sql` and the Kling 4.0 Video Edit model).

Noted, outside Remix scope: `npm audit` lists advisories in other packages (dompurify, tar, zod, sharp, nodemailer, pdfjs-dist). They are left for a separate decision.

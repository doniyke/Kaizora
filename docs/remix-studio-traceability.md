# Remix Studio — traceability overview

**Updated 2026-10-30.** This is a one-page status of every requirement area. The full matrix, with evidence, tests and live-run results per item, is in **`docs/remix-studio-acceptance-audit.md`**; this page and that one must agree.

Legend:
- **Done + live**: code, automated tests and a real provider run on staging.
- **Done, not live-tested**: code and tests pass; no real run yet.
- **Deferred** and **Needs you**: as named.

Live testing is **paused until the client replies** about the test round.

## Workflows (all nine in scope)

| # | Workflow | Model | Status |
|---|---|---|---|
| 1 | Image remix (1–14 refs) | Nano Banana Pro edit (2.1 backup) | Done + live (on Pro) |
| 2 | Video remix | Seedance 2.5 ref-to-video (2.0 backup) | Done, not live-tested |
| 3 | Audio remix | ACE-Step audio-to-audio | Done + live |
| 4 | Image → video | Seedance 2.5 (2.0 backup) | Done + live on 2.0; re-run on 2.5 in the test round |
| 5 | Video → video | Seedance 2.5 (2.0 backup) | Done, not live-tested |
| 6 | Audio → video (needs a picture or clip) | Seedance 2.5 (2.0 backup) | Done, not live-tested |
| 7 | Image + audio → video | Seedance 2.5 (2.0 backup) | Done + live on 2.0; re-run on 2.5 in the test round |
| 8 | Video + audio → video | Seedance 2.5 (2.0 backup) | Done, not live-tested |
| 9 | Multimodal | Seedance 2.5 (2.0 backup) (≤9 img, ≤3 vid, ≤3 audio, ≤12) | Done, not live-tested |

## Engine

| Area | Status | Notes |
|---|---|---|
| Reference intake: library, upload, Decision Layer, agency library | Done + live | Rights on the server; agency library files count as uploads |
| Reference DNA: image, video, audio | Done + live | Video: whole clip with sound (≤19 MB), else 8 frames without sound (stated) |
| Measured tempo and key | Done, not live-tested on real songs | Shown only when stable; otherwise "not measured" with the reason |
| Keep / Change / Add → blueprint, conflicts, roles, source map, sync | Done + live | Blocks or warns before any spend |
| Campaign sets (2–6 variants) | Done + live | One job and charge per variant |
| B-roll packs (6 supporting shots as a campaign set) | Done, not live-tested | Ordinary video runs |
| Shot controls (camera, framing, lens, lighting) | Done, not live-tested | |
| Saved cast (characters and products reused across projects) | Done, not live-tested | Needs its SQL on staging |
| Job, worker, progress | Done + live | Jobs start on Generate; the cron is the backup |
| Credits: reserve, settle, partial, refund, idempotency | Done + live | |
| Checks: AI visual and listening, "fits the scene", motion | Done + live | Ratings labelled as AI judgements |
| Overall fidelity | Done (by decision) | Average kept, weakest element shown beside it |
| Auto-correction (max 2, superadmin billing) | Done + live | A weak "fits the scene" doesn't retry (decision pending) |
| Versions, compare, rename, save with lineage, listing block | Done + live (save) | |
| Output retention (30 days) | Done | |
| Face-match | Deferred | User decision: Gemini only |
| Remix Agent chat (collapsible, real images attached, advice only) | Done, not live-tested | Optional in the spec; built on request |

## Presets (all 11)

Done, with tests. The picker hasn't been checked visually signed in. The shown limits are updated: campaign sets cover multi-view and variant needs, and stems, measured tempo/key, captions, voice cleanup, dubbing and B-roll packs exist.

## Outputs

| Output | Status |
|---|---|
| Master image, video and audio; metadata JSON | Done + live |
| Aspect-ratio crops; poster and keyframes | Done (real ffmpeg/sharp in tests); not recorded on a live result |
| Stems (4 or 6, AI-separated), from results and uploads, saved with the Library copy | Done + live |
| Upscaling (image; video Standard / Premium) | Done, not live-tested |
| Captions for video (SRT, VTT, optional burned-in copy) | Done, burn checked locally; transcription not live-tested |
| Voice cleanup (audio results and uploads) | Done, not live-tested |
| Sound-effect separation (named sound / track without it) | Done, not live-tested |
| Dubbing, 18 languages, with voice consent, no lip-sync | Done, not live-tested |
| Narration from a script (AI stock voices; own voice not supported), added as a reference | Done, not live-tested |

## Agents (MCP / CLI, §22)

| Area | Status |
|---|---|
| MCP server: auth, agency-only, scopes, rate limits, audit log lines | Done + live |
| 23 Remix tools with estimate → explicit confirm, incl. captions, voice cleanup, sound separation, dubbing and narration (live: prices and refusals; no paid run) | Done + live |
| References from uploads, Kaizora assets and the agency library | Done + live |
| Keys limited by client (optional) | Done + live (27 / 27) |
| `kaizora` CLI and connection guide | Done + live |
| A real third-party agent client connected | Not done (protocol calls made directly) |
| Decision Layer results for agents; customer model keys | Deferred (need approval) |

## Needs you

- Client reply on the test round, then the live runs of workflows 2, 5, 6, 8 and 9 and the real-song tempo/key check.
- About 300 test credits on `test@yopmail.com`.
- A signed-in screen review.
- Run `remix_staging_new_features.sql` on staging (one file, safe to run twice).
- Production: `docs/remix-go-live-checklist.md`.

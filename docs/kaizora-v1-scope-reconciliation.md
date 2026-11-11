# Kaizora v1.0 scope reconciliation (Marketplace + Remix Studio)

Date: 2026-10-27. Source of truth: Charles's *Feature Update Requirements Document v1.0 — Marketplace + Remix Studio*.
Compared against: the original Slack Remix Studio scope, project memory, the status report, and the code in this repository.

Status keys: **Built** (in code, tested) · **Partial** · **Missing** · **Changed** (requirement differs from what we built or decided)

---

## 1. What changed at the top level

| Item | Before | Now (v1.0) |
|---|---|---|
| Scope | Remix Studio only | **Marketplace + Remix Studio as one workflow** (brand → brief → matching → quote → production in Remix Studio → review → watermark → payment → rights → distribution) |
| Acceptance | Remix traceability matrix | **§57 end-to-end demo** (22 marketplace steps, 7 website-import steps, 14 Remix steps) + §63 Definition of Done (includes **production deployment**) |
| Decision Layer | Owned by another team, do not modify | Doc assigns matching, model selection, orchestration and correction to it — **ownership needs confirming** |

---

## 2. Remix Studio (§20–38): what remains valid

Almost all completed Remix work maps directly onto v1.0.

| § | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 21 | Nine creation types | **Built** (8 runnable). Audio → Video needs a picture or video too (model limit, explained to creators) | `workflowRules.ts`, live tests |
| 21 | Auto-identify workflow from uploads | **Built, not verified live** | `workflowRules.ts`, `blueprint.workflow`, studio auto-pick; tests pass; the live DB check was interrupted |
| 22–23 | Uploads (image/video/audio), multiple refs, Reference Stack | **Built** | 14 refs; image/video/audio; roles; T1 36/36 |
| 24 | Reference intelligence: image | **Built** | image DNA |
| 24 | Reference intelligence: **video** | **Missing** | video refs are used as-is; no video DNA (shots, camera movement, timing…) |
| 24 | Reference intelligence: **audio BPM / key** | **Changed** | we excluded BPM/key (AI can't measure them reliably); v1.0 lists them. Needs real measurement or a client decision |
| 25–26 | LOCK / MODIFY / CREATE, Keep/Change/Add | **Built** | |
| 27 | Remix Blueprint incl. duration, resolution, aspect | **Built**; **frame rate missing** | add fixed 24 fps (Seedance) to the blueprint |
| 28–29 | Hidden model orchestration, single Remix Job | **Built** (inside Remix code; doc says "Decision Layer architecture") | |
| 30 | Consistency **Score %** per element + overall fidelity | **Changed** | we show pass / weak / not evaluated; no fake % (no face-match, AWS declined). Option: AI-rated 0–100 clearly labelled as an AI rating. **Decision needed** |
| 30 | Motion checks (anatomy, temporal), audio BPM/timing | **Partial** | 3 frames checked; motion and lip-sync not measured |
| 31 | Correction against a **configured threshold** | **Partial** | bounded retries exist; a creator-set threshold does not |
| 32–34 | Canvas, locks, Reference Fidelity | **Built** | |
| 35 | Versions + branching + stored DNA/blueprint/params/models | **Built** | metadata file holds them |
| 36 | **Campaign DNA + multiple variations** | **Missing** | one output per run today |
| 37 | Multimodal incl. **text** references | **Partial** | image + video + audio built; text acts as direction only |
| 38 | Master, 16:9/9:16/1:1/4:5, keyframes, poster, metadata | **Built** (crops, extracted frames) | **thumbnail** = poster (rename/label only) |
| 38 | Audio: **instrumental, voice, SFX** | **Changed → Missing** | earlier "stems not now"; v1.0 requires them → needs a verified stem-separation model (cost) |
| 57 R13 | **Compare versions** | **Partial** | reference ↔ result compare exists; version ↔ version compare does not |
| 58 | Error handling for uploads, generation, model down, credits | **Built** | |

Also still valid: security hardening, credit reserve/settle/refund, retention, Decision Layer → new-studio hand-off, marketplace `listingBlocked` enforcement (code + database), live tests (image, video, audio, multimodal) and the 6 bug fixes.

---

## 3. Marketplace (§5–19, 39–51): almost entirely new

Reusable today: Stripe Connect payouts and `transfer-to-seller`, the platform-fee route, the `website_url` profile field, the agency module, and asset/license tables. **Not present:** brand projects, briefs, quotes, matching, project statuses, agent messaging, reviews, watermarking, rights records, distribution, website import.

| § | Requirement | Status | Notes |
|---|---|---|---|
| 6 | Brand submits concept + assets + budget/timeline | **Missing** | brand project intake |
| 7 | Brand Agent generates several briefs; approve/edit/regenerate/reject | **Missing** | Gemini, structured brief schema |
| 8 | Brief Lock (ID, version, approval date…) | **Missing** | versioned briefs table |
| 9–10 | Matching engine + top 3 + explanations | **Missing** | scoring on profile, price, rating, relevance |
| 11–12 | Creator agent outreach + portfolio retrieval | **Missing** | |
| 13 | Creator website import (review before use, never overwrite verified data) | **Missing** (field exists) | needs safe public-URL fetching (SSRF guard) and robots.txt respect |
| 14–16 | Selection → quote (versioned) → approve / modify / reject | **Missing** | |
| 17 | 17 project statuses | **Missing** | state machine |
| 18 | Brand/creator agent communication on the project | **Missing** | project thread + AI answers from project context |
| 19 | Launch Remix Studio from the project with brief context | **Missing** | link `remix_projects` ↔ marketplace project |
| 39–40 | Creator review → brand review, review history | **Missing** | |
| 41 | **Watermarked** preview, protected master | **Missing** | sharp/ffmpeg watermark; master stays private |
| 42–43 | Final approval → payment release (fee, creator amount, transaction ID) | **Partial** (Stripe Connect exists) | technical integration only: record payment state and use the existing Stripe Connect transfer; business rules come from the Kaizora team |
| 44 | Exclusive rights record | **Missing** | legal text defined by Kaizora separately |
| 45 | Social distribution | **Missing** → **integration point** (§61) | real posting needs platform API approvals |
| 46–48 | Creator profile, performance data, brand profile | **Missing** (basic profile exists) | |
| 49 | Project data model | **Missing** | new tables (one SQL file for the client) |
| 50 | Brand Agent / Creator Agent / Decision Layer roles | **Missing** | see decision D6 |
| 59–60 | Persistence, access control across brand/creator/public/licensed content | **Missing** for new data | RLS + server checks |

---

## 4. Prioritised implementation plan

Ordered by the §57 acceptance demo: each step leaves something demonstrable. M = marketplace, R = Remix, I = integration.

| # | Step | Delivers | Needs |
|---|---|---|---|
| 1 | **M1 Data model** | projects, briefs (versions), matches, quotes (versions), messages, reviews/approvals, deliverables, payment state, rights, distribution, creator/brand profile fields, website imports, performance; statuses; RLS | client runs 1 SQL file |
| 2 | **M2 Brief flow** | concept → 3 AI briefs → approve/edit/regenerate/reject → locked brief | Gemini (cents) |
| 3 | **M3 Creator profile + website import** | capability fields; import public site → creator reviews → approves | safe fetcher |
| 4 | **M4 Matching** | scoring + top 3 + "why matched" + portfolio examples | creator data to match against |
| 5 | **M5 Selection + quotes** | select → quote (versions) → approve/modify/reject → Production Approved | |
| 6 | **M6 Project thread + agents** | messages tied to the project; agents answer from the brief | Gemini |
| 7 | **I1 Studio from project** | "Open in Remix Studio" pre-loads brief, references, deliverables, format | |
| 8 | **M7 Reviews + watermark** | creator review → submit → brand review → watermarked preview; master protected | |
| 9 | **M8 Final approval → payment state → rights** | payment state recorded through the existing Stripe Connect integration; watermark removed; rights record | payment rules from the Kaizora team |
| 10 | **M9 Distribution integration point** | platform/format/caption plan from metadata; "connect account" placeholders | decision D5 |
| 11 | **R gaps** | version ↔ version compare, frame rate, thumbnail label, video DNA, threshold-based correction, score display (D1), campaign variations, BPM/key (D7), stems (D3) | decisions |
| 12 | **QA + deploy** | §57 demo end to end, live provider tests, production migrations and deploy | approval for live tests, production access |

---

## 5. Decisions needed from Charles / the client

| ID | Decision |
|---|---|
| **D0** | **Foundation vs fully working.** v1.0 is a large build (about 12 new tables, about 30 new routes and screens, 3 AI agents, watermarking, website import). Agree which items ship as "foundation / integration point" and which must fully work in the §57 demo. |
| D1 | Consistency Score %: show AI-rated 0–100 per element (clearly labelled "AI rating", not a measurement), or keep pass/weak? |
| D3 | Audio stems/instrumental/voice/SFX: approve a stem-separation model (I verify price and quality first)? |
| D4 | Approval to run the live media test round |
| D5 | Social distribution: integration point only now (recommended per §61), or which first channel? |
| D6 | **Decision Layer:** v1.0 gives it matching and orchestration, but another team owns it. Build the matching and orchestration inside Marketplace/Remix with clean interfaces (recommended), or coordinate with that team? |
| D7 | Audio BPM/key: allow a measurement library, or keep the AI description only? |
| D8 | Agent autonomy: agents draft, humans confirm actions involving money, approval or rights (recommended)? |
| D9 | Accounts: how does a user become a "brand" (new account type, or reuse agency/enterprise)? |
| D10 | Rights/licence legal text (doc says Kaizora defines it separately) |
| D11 | Website import: creator's own site only, respecting robots.txt (recommended)? |
| D12 | Old studio for library remixes: keep or replace |

## 6. Client-side items still open from before

Signed-in screen review; production setup (all remix SQL files on production, worker + cron, deploy); 30-second voice note for the consent test.

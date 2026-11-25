# Remix Studio for agents: MCP / CLI integration contract

Status: **BUILT and live-tested on staging (2026-10-28).** Sections 1–10 are the original proposal, kept for traceability. **Section 11 is the connection guide and records what was actually built**, including where the build differs from the proposal.
Date: 2026-10-28. Governing source: Master Prompt v2 §22 plus Charles's verbatim text in §23.

Decisions already made by the project owner (2026-10-28):
- MCP access is **agency-only** at first (the existing MCP server already requires an active agency account).
- Paid generation uses **Option A**: the agent first gets an estimate, then must make a separate, explicit confirm call before any credits are reserved.
- The Decision Layer is not modified. Marketplace code stays parked. All existing Remix Studio requirements stay in scope; this work is additional.

---

## 1. Classification of Charles's MCP/CLI text (§23)

| Statement (Source A unless noted) | Classification |
|---|---|
| Make Remix Studio agent-accessible: submit jobs, pass references, set supported parameters, retrieve outputs, track status (§8 "First") | **Explicit requirement** (his first priority) |
| Customers bring their preferred models/agents; Kaizora provides the tools (§2, §8 "Second") | **Explicit requirement**, delivered as "any MCP-compatible client"; no hosting of customer models |
| "Connecting a model is not the same as connecting an agent": needs auth, tools, asset access, submit/retrieve, status/errors/usage, approvals (§7) | **Explicit requirement** (acceptance checklist) |
| Workspace, client and action scoping; explicit approval for expensive generation and publishing (§7) | **Explicit requirement** |
| CLI for scripts and scheduled jobs, same operations (§1, §7) | **Explicit requirement**, after the API contract (§22.4) |
| Tool examples: `search_assets`, `get_decision_report`, `create_remix_job`, `get_remix_status` (§7) | **Illustrative example**. `get_decision_report` touches the Decision Layer → **unresolved decision** |
| Connect Decision Layer results to Remix workflows (§8 "Third") | **Recommended capability**, blocked by the Decision Layer boundary → **needs explicit approval** |
| "Review 200 images…", "500 images every Monday", the 6-step agency campaign | **Illustrative examples**. Their steps map to tools below where they exist |
| AI evaluates outputs against the brief (§3 Step 4) | **Proposed capability**. Today only our per-element consistency checks exist; brief-level evaluation is the agent's own job |
| Enterprise pricing, usage allowances, pilot metrics (§6) | **Commercial / unresolved** (not engineering scope) |
| Source B: agents handle discovery, matching, briefing, quoting, production, review, payment, licensing, distribution | **Vision / out of current scope** (marketplace parked) |

## 2. What exists today

| Piece | Where | Notes |
|---|---|---|
| MCP endpoint (Streamable HTTP, stateless, JSON responses) | `app/api/mcp/route.ts` → `lib/agency/mcpServer.ts` | Official `@modelcontextprotocol/sdk`. One server is built per request, scoped to the key's owner |
| API keys | `lib/agency/apiKeys.ts`, table `enterprise_api_keys`, `app/api/agency/api-keys/route.ts` | `kz_live_…`; only a SHA-256 hash is stored; revocable; scopes `library:read`, `library:write`, `decision:run`, `listings:write` |
| Agency-only gate | `lib/agency/mcpServer.ts` `authenticate()` | The key owner must have an **active** agency account |
| Existing tools | same file | `search_library`, `get_asset`, `get_library_overview`, `get_audit_report`, `list_imports`, `import_from_storage`, `rescore_asset`, `list_asset_on_marketplace`, `unlist_asset`, `set_asset_privacy`, `get_agent_activity`. **No Remix tools** |
| Remix services (shared by the web app) | `lib/remix/projects.ts`, `blueprints.ts`, `jobs.ts`, `versions.ts`, `variants.ts` | `createProject`, `loadProject`, `addReference`, `analyzeReference`, `createBlueprint` (returns the estimate, charges nothing), `createJob` (idempotency key, atomic reservation), `getJob`, `listVersions`, `getVersion`, `getVersionMetadata` |
| Credit balance | `lib/credits.ts` `getBalance(userId)` | Authoritative |
| Per-call audit log for MCP | — | **Missing** |
| Rate limiting for MCP | — | **Missing** |
| MCP tests | — | **Missing** |
| CLI | — | **Missing** |

## 3. Architecture (data flow)

```
Customer's agent / MCP client (Claude, ChatGPT, Gemini, in-house)
        │  HTTPS + "Authorization: Bearer kz_live_…"
        ▼
/api/mcp  (existing endpoint)
        │  authenticate(): key hash → active agency account → scopes
        │  NEW: per-call rate limit + audit record
        ▼
NEW lib/remix/agentApi.ts  (thin adapter: argument checks, output shaping; no business logic)
        │  calls the SAME services the web studio uses, as the key owner
        ▼
lib/remix/* services → remix_jobs queue → worker → fal.ai providers → Supabase Storage
        ▲
CLI (later) ──────────────┘  same endpoint, same key, same tools
```

The adapter acts as the key owner (the agency user). Every ID an agent sends (project, reference, job, version, asset) is checked by the existing services against that owner. Nothing is trusted from the caller.

## 4. Proposed new scopes

| Scope | Allows | Default on new keys |
|---|---|---|
| `remix:read` | Read projects, jobs, versions, results, credit balance | Proposed: yes |
| `remix:write` | Create projects, add references, request analysis, create plans (free), **confirm paid jobs**, request revisions | No; the agency must tick it |

Adding scopes changes `API_KEY_SCOPES` in `lib/agency/apiKeys.ts` and the scope picker in Agency settings. **No database change**: scopes are stored as text.

## 5. Proposed tools

All inputs are validated with zod, sizes are bounded, and errors are safe text (no stack traces, no storage paths, no secrets).
Signed links in results expire (1 hour, or 24 hours for outputs, matching the web app).

### Read-only (`remix:read`, `readOnlyHint: true`)

| Tool | Input | Output | Backed by |
|---|---|---|---|
| `list_remix_projects` | `limit?` (1–50) | id, title, workflow, updated, active job status | **Gap**: needs a small `listProjects(ownerId)` (no list function exists yet) |
| `get_remix_project` | `project_id` | Project, references (role, media, DNA status, DNA), active job | `loadProject` |
| `get_remix_status` | `job_id` | status (`queued`/`running`/`checking`/`correcting`/`done`/`failed`), status detail, reserved/charged credits, retries, version id when done | `getJob` |
| `list_remix_versions` | `project_id` | Version tree: number, label, parent, check summary | `listVersions` |
| `get_remix_result` | `project_id`, `version_id` | Signed output link, media type, per-element check results, limitations, metadata JSON | `getVersion` + `getVersionMetadata` |
| `get_usage_or_credit_status` | — | The caller's own credit balance | `getBalance` |

Charles's `search_assets` / `get_asset_details` already exist as `search_library` / `get_asset` (agency library).

### Actions (`remix:write`)

| Tool | Input | What it does | Spends credits? | Backed by |
|---|---|---|---|---|
| `create_remix_project` | `title?` | New empty project | No | `createProject({source:"upload"})` |
| `add_remix_reference` | `project_id`, one of: `library_asset_id` (agency library), `asset_id` (marketplace asset with remix rights), `upload` (see below); `role?`; `rights_confirmed` (required for uploads); `voice_consent?` | Adds a reference with the same checks as the web app | No | `addReference`. **Gap**: agency library items (`library_assets`, `agency-library` bucket) aren't accepted as references yet; this needs a small Remix-side adapter |
| `create_reference_upload` | `project_id`, `filename`, `content_type` | Returns a one-time signed upload URL in the caller's own folder; the agent PUTs the bytes, then calls `add_remix_reference` with `upload` | No | **Gap**: a new small helper (signed upload URL, as in Supabase) |
| `analyze_remix_reference` | `project_id`, `reference_id` | Runs Reference DNA (image/audio) | No (Gemini cost is ours, like the web app) | `analyzeReference` |
| `estimate_remix_job` | `project_id`, the same plan fields as the studio (keep/change/add/texts/instruction/fidelity/threshold/output/preset) | Builds and stores the plan; returns `plan_id`, a readable summary, conflicts, **estimated credits (maximum including retries)** and limitations | **No** | `createBlueprint` |
| `confirm_remix_job` | `plan_id`, `confirm: true`, `expected_max_credits` (must equal the estimate), `idempotency_key`, `parent_version_id?` | Reserves credits and queues the job; returns `job_id` and status `queued` (accepted, **not** finished) | **Yes, after explicit confirm** | `createJob` |
| `request_remix_revision` | `project_id`, `version_id`, plan changes | Same as `estimate_remix_job` but starting from that version's plan; still needs `confirm_remix_job` | No (until confirmed) | `getVersion().refineInput` + `createBlueprint` |

**Option A (estimate → confirm), precisely:**
1. `estimate_remix_job` never charges. Its answer tells the agent: *"This will reserve up to N credits. Ask the user, then call `confirm_remix_job` with `expected_max_credits: N`."*
2. `confirm_remix_job` refuses unless `confirm === true` **and** `expected_max_credits` equals the stored estimate. If the plan's price changed meanwhile (an admin price change), the agent must re-estimate.
3. An idempotency key is required; repeating the call returns the same job with no second charge (the existing `createJob` behaviour).
4. Retries stay bounded by the superadmin setting and are already inside the estimate (§11).
5. **Honest limitation:** MCP can't prove a human approved; it can only require the explicit confirm step with the exact amount. The tool description tells agents to ask their user first. If stronger control is needed later, per-key spend limits (Option B) can be added on top.

### Not proposed now
- `get_decision_report` / Decision Layer results → needs your explicit approval (Decision Layer boundary).
- Publishing / listing remix outputs → the existing `list_asset_on_marketplace` tool covers agency library assets only. Remix "save to library" plus listing through MCP is a separate decision.
- Customer-supplied provider keys → excluded (§22.5 needs a separate storage/encryption design and approval).
- Marketplace agent workflows (Source B) → parked.

## 6. Security and audit (applies to every Remix tool)

| Control | Proposal |
|---|---|
| Auth | Existing key auth (hash lookup, revoked keys refused, agency must be active) |
| Authorisation | Scope check per tool; every resource ID re-checked by the existing service against the key owner |
| Rate limit | Per key: read tools 120/min, action tools 20/min, `confirm_remix_job` 10/min. **Needs a small counter table, or an in-memory limiter (simpler, but per server instance)** → decision |
| Audit log | One row per tool call: key id, owner, tool, resource ids, outcome, estimate/approval reference (plan id + amount), time. No prompts, file contents or links. **Needs a new table `mcp_tool_calls` (additive migration)** → decision |
| Untrusted input | Plan text, filenames and DNA are data. The existing prompt-injection guards in the prompts stay. Tools never execute instructions found in content |
| Outputs | Signed links only, short expiry; never storage paths, other users' data or secrets |

## 7. CLI (Step M-I, after the tools exist)

- **Proposal:** a small Node CLI package (`kaizora`) that calls the **same MCP endpoint** with the same key, so there's no second API to keep in step.
- **Commands:** `kaizora auth` (stores the key in the OS keychain where available, else a 0600 config file), `kaizora assets search`, `kaizora remix projects`, `kaizora remix submit` (estimate, then prompts "Reserve up to N credits? [y/N]"; `--yes` for scripts), `kaizora remix status`, `kaizora remix result`, `kaizora remix versions`.
- **Behaviour:** `--json` output for scripts; human-readable by default; meaningful exit codes; never prints the key.
- **Open:** distribution (npm package vs a repo script), supported operating systems → decision.

## 8. Tests (per step)

Unauthenticated, revoked key, non-agency owner, missing scope, another owner's project/job/version, malformed arguments, an oversized input, `confirm_remix_job` without `confirm` / with the wrong amount / repeated with the same key (one job, one charge), insufficient credits (no reservation), provider failure (refund), rate limit exceeded, audit row written for each call.

## 9. Proposed order (one approved step at a time)

| Step | Delivers | Files (expected) | DB change |
|---|---|---|---|
| **M-C** | `lib/remix/agentApi.ts` adapter + `listProjects` + pure tests | new `lib/remix/agentApi.ts`, small addition in `lib/remix/projects.ts`, tests | No |
| **M-E** | Read-only Remix tools + `remix:read` scope + rate limit + audit + security tests | `lib/agency/mcpServer.ts`, `lib/agency/apiKeys.ts`, Agency settings scope list, tests | Yes, if the audit table is approved (one additive SQL file) |
| **M-G** | Action tools incl. estimate → confirm, upload helper, agency-library references | same files plus a Remix-side reference adapter | No |
| **M-I** | CLI | new package folder | No |
| **M-K** | Real client test on staging (e.g. Claude Desktop + CLI), setup guide, traceability update | docs | No |

## 10. Decisions needed before M-E / M-G

1. **Audit log storage:** a new additive table `mcp_tool_calls` (recommended, durable), or server logs only.
2. **Rate limiting:** a DB counter (works across servers) or in-memory (per instance, simpler).
3. **Agency library → Remix references:** allow agents (and the web studio?) to use agency library items as references. This is a small Remix-side change, with no change to the agency code.
4. **Default scopes:** should `remix:read` be on by default for new keys?
5. **CLI distribution:** npm package, or a script inside the repo first.
6. **Decision Layer results for agents** (Charles's third priority): stays out until you explicitly approve a read-only, existing interface.

---

## 11. Connection guide and what was built (M-C → M-K)

### What a customer can connect

Any **MCP-compatible agent or client** (for example Claude, ChatGPT or Gemini agent platforms, or an in-house agent) that can call a remote MCP server over Streamable HTTP and send a header. The customer brings their own model and agent; **Kaizora does not host or call the customer's model**. Customer-supplied model provider keys are **not** supported (§22.5 needs a separate storage and encryption design and approval).

Three different credentials are involved, and only one is Kaizora's:

| Credential | Belongs to | Where it lives |
|---|---|---|
| The customer's model or agent account (e.g. their Claude or OpenAI login or key) | Customer | In their agent platform; never sent to Kaizora |
| **Kaizora API key** (`kz_live_…`) | The agency, issued by Kaizora | In the agent's MCP connection settings or the CLI config; Kaizora stores only a SHA-256 hash |
| Generation and analysis providers (fal, Gemini) | Kaizora | Server-side only; never exposed |

### Connect in four steps

1. **Agency account.** The key owner must have an **active agency account**. Others are refused.
2. **Create a key** in MCP & CLI (`/connections`, in the side panel; any signed-in account), ticking only the permissions needed:
   - `remix:read`: projects, status, versions, results and the credit balance.
   - `remix:write`: create projects, add references, plan and revise, and start paid jobs. **Never on by default.**
   - `library:read`: search the agency library.
3. **Add the MCP server** in the agent platform:
   - URL: `https://<your-kaizora-site>/api/mcp`
   - Transport: Streamable HTTP (stateless, JSON responses)
   - Header: `Authorization: Bearer kz_live_…`
4. **Test safely first:**
   - Call a read-only tool, such as `get_usage_or_credit_status` or `list_remix_projects`.
   - Then call `estimate_remix_job`, which is free.
   - Only then call `confirm_remix_job`.

**For people, not agents:** the `kaizora` command line in `cli/` calls the same endpoint. See `cli/README.md` (install, `kaizora auth`, examples, exit codes).

### Tools (18 Remix tools, plus the existing library tools)

| Tool | Permission | Cost |
|---|---|---|
| `list_remix_projects`, `get_remix_project`, `get_remix_status`, `list_remix_versions`, `get_remix_result`, `get_usage_or_credit_status` | `remix:read` | Free |
| `create_remix_project`, `create_reference_upload`, `add_remix_reference`, `analyze_remix_reference` | `remix:write` | Free |
| `estimate_remix_job`, `request_remix_revision` | `remix:write` | **Free**: returns `plan_id` and `estimated_max_credits` |
| `confirm_remix_job` | `remix:write` | **Spends credits**, only with `confirm: true` and `expected_max_credits` equal to the estimate |
| `list_saved_cast` | `remix:read` | Free |
| `save_to_cast`, `add_cast_to_project` | `remix:write` | Free: save 1-5 image references as a named character or product, then add it to any project (rights re-checked) |
| Any tool, with a **client-limited key** | the key's scopes, plus its client limit | Only the key's clients' library files and Remix projects (`create_remix_project` takes `client`); account-wide tools (overview, audit report, imports, agent feed, bulk import, saved cast) are refused |
| `split_remix_stems`, `upscale_remix_result`, `caption_remix_video`, `clean_remix_voice`, `separate_remix_sound`, `dub_remix_media` (also needs `voice_consent: true`), `narrate_remix_script` | `remix:write` | **Spend credits only on confirm**: without `confirm` they return `estimated_credits`; then `confirm: true` + `expected_credits` equal to that price |

**Uploading a file:**

1. `create_reference_upload` returns a one-time `upload_url` in the agency's own private folder, under a random name.
2. `PUT` the bytes to that URL with the given `Content-Type`.
3. Call `add_remix_reference` with `upload_path` and `rights_confirmed: true`. A voice recording also needs `voice_consent`.

The limits are the studio's: 20MB for images and audio, 50MB for video. Every rights and consent check of the web studio applies, and rights are re-checked before money is reserved.

**Jobs:**

- `confirm_remix_job` means *accepted*, not finished. Poll `get_remix_status` (every 10–30 seconds) until `finished`, then call `get_remix_result`.
- Result links are signed and expire.
- Failed jobs and unused retry credits are refunded.
- Reusing an `idempotency_key` returns the same job with no second charge.

### Built differently from the proposal (decisions taken at build time)

| Proposal item | As built |
|---|---|
| Audit table `mcp_tool_calls` | **Server logs** (`KAIZORA_LOG_MCP_AUDIT`). Each line holds key id, owner, tool, resource ids, the approved amount and the outcome, never prompts, files or links. No migration. |
| Rate-limit counter in the database | **In memory, per server instance**: 120 reads, 20 actions and 10 confirms per key per minute. A key spread across several instances can exceed this by that factor. |
| CLI key in the OS keychain | **Owner-only config file** (`~/.config/kaizora/config.json` or `%APPDATA%\kaizora\config.json`), or the `KAIZORA_API_KEY` environment variable. No native dependencies. |
| CLI distribution | A **folder in the repo** (`npm install -g ./cli`), not published to npm. |
| CLI idempotency | The key is derived from **project + plan content**, so re-running the same `submit` returns the first job. `--new-run` deliberately starts another. |
| Agency library items as references | **Built 2026-10-28.** `add_remix_reference` takes `library_asset_id`, and the CLI has `kaizora remix add-library`. It accepts only the caller's own library, only files that are ready, and only image, video or audio within the studio limits. It needs `rights_confirmed`, the same as an upload, so remixes of it are never listed, and it returns the library's usage-rights warnings. Live-checked on staging (free): no rights flag → refused, still processing → refused, unknown id → not found, ready file → added with its warning, then analysed and priced. |
| Decision Layer results for agents | **Not built**, as decided (Decision Layer boundary). |

### Live test on staging (2026-10-28)

The live test used a temporary agency account flag on the staging test login and two test keys, which were revoked afterwards. The steps, all through the `kaizora` CLI and raw MCP calls:

1. New project.
2. Upload of an owned test product image (the fictional "KAIZO" bottle).
3. Reference DNA.
4. Estimate (60 credits maximum).
5. Confirm, running to done: **20 credits charged** (no retries needed, 40 refunded), with checks at 90–95, including "fits the scene" 95.
6. Download.
7. Revision estimate, declined, with nothing charged.
8. Versions.

| Check | Result |
|---|---|
| Key without `remix:write` creates a project | Refused, exit 3 |
| `add` without `--rights-confirmed` | Refused locally, exit 2 |
| Confirm with the wrong amount (59 for 60) | Refused: "The plan's estimate is 60 credits, not 59" |
| `confirm: false` | Refused by input validation |
| Made-up plan / another user's project | "Plan not found" / "Project not found" |
| Another user's `upload_path`, or a `..` path | Refused before any lookup or deletion |
| Same `submit` twice | Same job, **no second charge** |
| Script without `--yes` | Stops before confirming, exit 5 |
| Revoked key | Refused, exit 3 |

Known limits (honest): MCP can't prove a human approved a charge; it can only require the explicit confirm with the exact amount (Option B, per-key spend limits, can be added). The rate limit is per server instance. No real third-party agent platform (Claude Desktop etc.) was connected in this test. The protocol calls were made directly, which is what those clients send.

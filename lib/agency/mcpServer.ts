// Kaizora's MCP server — how an enterprise's own agents (Claude, ChatGPT,
// Gemini, in-house) work with its library: search it, read assets and audit
// reports, start imports, re-score and list assets.
//
// Stateless Streamable HTTP with JSON responses: every request builds a
// server scoped to the API key's owner and scopes, which suits a horizontally
// scaled app with no session store.

import { after } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { OPEN_API_KEY_SCOPES, apiKeyFromHeaders, effectiveScopes, hashApiKey, type ApiKeyScope } from "@/lib/agency/apiKeys";
import { agentsOverview } from "@/lib/agency/agents";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { kickWorker } from "@/lib/agency/kick";
import {
  auditReport,
  createImport,
  getLibraryAsset,
  libraryOverview,
  listImports,
  requestPaidAnalysis,
  requestListing,
  searchLibrary,
  setPrivacy,
  unlistAssets,
} from "@/lib/agency/library";
import { createRateLimiter, MCP_LIMITS } from "@/lib/agency/mcpRateLimit";
import { serverLog } from "@/lib/debugLogs";
import { ProjectError } from "@/lib/remix/projects";
import { assetsInClientScope, remixClientRefusal } from "@/lib/agency/clientScope";
import { ACCOUNT_WIDE_TOOLS, LIMITED_KEY_REFUSAL, clientScopeFrom, searchClientFilter, type ClientScope } from "@/lib/agency/clientScopeRules";
import { runRemixWorker } from "@/lib/remix/worker";
import {
  agentAddCastToProject,
  agentAddCastAngles,
  agentDeleteCast,
  agentRenameVersion,
  agentUpdateReference,
  agentListDeliverables,
  agentMakeStills,
  agentMakeVariant,
  agentRemoveReference,
  agentReorderReferences,
  agentSaveVersion,
  agentListCast,
  agentSaveToCast,
  agentStems,
  agentUpscale,
  agentCaptions,
  agentDub,
  agentNarration,
  agentSfx,
  agentVoiceClean,
  agentAddReference,
  agentAnalyzeReference,
  agentConfirmJob,
  agentCreateProject,
  agentCreateReferenceUpload,
  agentEstimateJob,
  agentRequestRevision,
  agentCreditStatus,
  agentGetProject,
  agentGetResult,
  agentGetStatus,
  agentListProjects,
  agentListVersions,
} from "@/lib/remix/agentApi";

interface McpAuth {
  ownerId: string;
  keyId: string;
  scopes: Set<string>;
  /** An agency account: the library tools are open to its keys. Other accounts' keys reach the Remix Studio. */
  agency: boolean;
  /** The clients this key is limited to (lib/agency/clientScopeRules.ts). */
  clientScope: ClientScope;
}

async function authenticate(headers: Headers): Promise<McpAuth | null> {
  const key = apiKeyFromHeaders(headers);
  if (!key) return null;

  const { data } = await supabaseAdmin
    .from("enterprise_api_keys")
    // "*" so the endpoint keeps working before client_names exists (20261114): no column, no limit.
    .select("*")
    .eq("key_hash", hashApiKey(key))
    .maybeSingle();
  if (!data || data.revoked_at) return null;

  // Every account may use its keys (Charles 2026-11-26: regular users get MCP and CLI too); a suspended
  // agency account may not.
  const account = await loadAgencyAccount(data.owner_id);
  if (account && account.status !== "active") return null;
  const agency = Boolean(account);

  // Bounded write traffic: last-used moves at most every five minutes.
  const lastUsed = data.last_used_at ? new Date(data.last_used_at).getTime() : 0;
  if (Date.now() - lastUsed > 5 * 60_000) {
    void supabaseAdmin
      .from("enterprise_api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
  }

  return {
    ownerId: data.owner_id,
    keyId: data.id,
    scopes: effectiveScopes(data.scopes, agency),
    agency,
    // A limit only ever narrows a key, so it stays even if the account loses agency access.
    clientScope: clientScopeFrom(data.client_names),
  };
}

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function failure(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

function buildServer(auth: McpAuth): McpServer {
  const server = new McpServer({ name: "kaizora", version: "1.0.0" });
  const allowed = (scope: ApiKeyScope) => auth.scopes.has(scope);
  const denied = (scope: ApiKeyScope) =>
    failure(
      !auth.agency && !OPEN_API_KEY_SCOPES.includes(scope)
        ? "The asset library is part of KAIZORA's Agency and Enterprise plans (kaizora.ai/enterprise). This key can use the Remix Studio tools."
        : `This API key does not have the "${scope}" scope. Create a key with it in Kaizora → MCP & CLI.`,
    );
  // Client-limited keys: account-wide tools are refused; single files must be one of the key's clients.
  const accountWide = (tool: string) => (auth.clientScope.limited && ACCOUNT_WIDE_TOOLS.has(tool) ? failure(LIMITED_KEY_REFUSAL) : null);
  const inScope = (assetIds: string[]) => assetsInClientScope(auth.ownerId, auth.clientScope, assetIds);

  server.registerTool(
    "search_library",
    {
      title: "Search the asset library",
      description:
        "Search the agency's asset library by text and filters. Returns assets with their Decision Layer score (0-100), content type, tags, usage-rights flags, audit health, listing status, whether they are private (client work, never listed), their client and campaign, and format tags (motion/still/audio, shape such as 9:16, resolution such as 4k).",
      inputSchema: {
        query: z.string().optional().describe("Free text: title, description, tags, folder names"),
        modality: z.enum(["image", "video", "audio", "text", "document", "other"]).optional(),
        content_type: z.string().optional().describe("e.g. 'product photo', 'b-roll'"),
        tag: z.string().optional().describe("A style or subject tag"),
        rights_flag: z
          .enum(["any", "none", ...(Object.keys(USAGE_RIGHTS_FLAGS) as [string, ...string[]])])
          .optional()
          .describe("'any' for assets with any usage-rights flag, 'none' for clean ones, or one flag"),
        folder: z.string().optional().describe("A folder name from the original archive or drive"),
        min_score: z.number().min(0).max(100).optional(),
        health: z.enum(["unchecked", "ok", "repaired", "flagged"]).optional(),
        listing: z.enum(["not_listed", "listed", "unlisted", "blocked", "failed"]).optional(),
        visibility: z
          .enum(["private", "listable"])
          .optional()
          .describe("'private' for client work that is never listed, 'listable' for the rest"),
        client: z.string().optional().describe("Exact client or brand name"),
        campaign: z.string().optional().describe("Exact campaign or project name"),
        format: z
          .string()
          .optional()
          .describe("A format tag: motion, still, audio, 9:16, 16:9, 1:1, 4:5, 4k, 1080p, 720p"),
        sort: z.enum(["newest", "score", "name"]).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      if (!allowed("library:read")) return denied("library:read");
      const clientFilter = searchClientFilter(auth.clientScope, args.client);
      if (!clientFilter.ok) return failure("This API key can't search that client.");
      const result = await searchLibrary(auth.ownerId, {
        q: args.query,
        modality: args.modality,
        contentType: args.content_type,
        tag: args.tag,
        rightsFlag: args.rights_flag,
        folder: args.folder,
        minScore: args.min_score,
        health: args.health,
        listingStatus: args.listing,
        visibility: args.visibility,
        client: clientFilter.client,
        clients: clientFilter.clients,
        campaign: args.campaign,
        format: args.format,
        sort: args.sort,
        limit: args.limit ?? 25,
        offset: args.offset,
      });
      return json(result);
    },
  );

  server.registerTool(
    "get_asset",
    {
      title: "Get one asset",
      description:
        "Full details for one library asset: classification, score breakdown by axis, audit issues and history, listing status, and short-lived download and preview URLs.",
      inputSchema: { asset_id: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ asset_id }) => {
      if (!allowed("library:read")) return denied("library:read");
      if (!(await inScope([asset_id]))) return failure("No asset with that id in this library.");
      const detail = await getLibraryAsset(auth.ownerId, asset_id);
      return detail ? json(detail) : failure("No asset with that id in this library.");
    },
  );

  server.registerTool(
    "get_library_overview",
    {
      title: "Library overview",
      description: "Totals for the library: assets by type, scoring, audit health, listings, and the latest imports.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!allowed("library:read")) return denied("library:read");
      const refusal = accountWide("get_library_overview");
      if (refusal) return refusal;
      return json(await libraryOverview(auth.ownerId));
    },
  );

  server.registerTool(
    "get_audit_report",
    {
      title: "Audit report",
      description:
        "What the 24/7 audit agent found and fixed: problems by type (corrupt, truncated, bad codec, missing metadata, duplicates…), repairs made, and the assets that still need a person.",
      inputSchema: { days: z.number().int().min(1).max(365).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ days }) => {
      if (!allowed("library:read")) return denied("library:read");
      const refusal = accountWide("get_audit_report");
      if (refusal) return refusal;
      return json(await auditReport(auth.ownerId, { days }));
    },
  );

  server.registerTool(
    "list_imports",
    {
      title: "List imports",
      description: "Recent bulk imports and their progress: files found, ingested, duplicates, failures.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      if (!allowed("library:read")) return denied("library:read");
      const refusal = accountWide("list_imports");
      if (refusal) return refusal;
      return json(await listImports(auth.ownerId, limit ?? 20));
    },
  );

  server.registerTool(
    "import_from_storage",
    {
      title: "Import from connected storage",
      description:
        "Start a bulk import of a whole folder from a Dropbox or S3 account the agency already connected in Kaizora. Every file is de-duplicated, classified, scored and audited. Google Drive imports can't be started here: the files are chosen by a person in Google's file picker on the Kaizora import page.",
      inputSchema: {
        connector_id: z.string().uuid().describe("A connection id from the Kaizora import page"),
        provider: z.enum(["dropbox", "s3"]),
        location: z
          .string()
          .optional()
          .describe("Dropbox folder path or S3 key prefix. Empty for everything."),
        label: z.string().max(120).optional(),
        keep_private: z
          .boolean()
          .optional()
          .describe("Client or NDA work: every file from this import is private and never listed"),
        client: z.string().max(80).optional().describe("Client or brand for every file in the import"),
        campaign: z.string().max(80).optional().describe("Campaign or project for every file in the import"),
      },
    },
    async ({ connector_id, provider, location, label, keep_private, client, campaign }) => {
      if (!allowed("library:write")) return denied("library:write");
      const refusal = accountWide("import_from_storage");
      if (refusal) return refusal;
      const sourceConfig = provider === "dropbox" ? { path: location ?? "" } : { prefix: location ?? "" };
      try {
        const created = await createImport(auth.ownerId, {
          source: provider,
          connectorId: connector_id,
          sourceConfig,
          label: label ?? null,
          keepPrivate: keep_private ?? false,
          clientName: client ?? null,
          campaignName: campaign ?? null,
        });
        kickWorker();
        return json({ import: created, next: "Poll list_imports for progress." });
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );

  server.registerTool(
    "rescore_asset",
    {
      title: "Re-run analysis on an asset",
      description:
        "SPENDS CREDITS: the same price as the Decision Layer in the app for this kind of file (a video, an image, audio or text; the reply says how many). Queue an asset to be re-classified and re-scored by the Decision Layer. Runs in the background; read the result with get_asset. The credits are kept only when a score comes back; a file that can't be scored is refunded. Asking again while one is waiting for the same file charges nothing.",
      inputSchema: { asset_id: z.string().uuid() },
    },
    async ({ asset_id }) => {
      if (!allowed("decision:run")) return denied("decision:run");
      if (!(await inScope([asset_id]))) return failure("No asset with that id in this library.");
      // Charles 2026-11-27: "MCP/CLI can't be free" → the Decision Layer's own credits (rescoreBillingRules.ts).
      const request = await requestPaidAnalysis(auth.ownerId, asset_id);
      if (!request.ok) return failure(request.error);
      if (!request.queued) {
        return json({ queued: true, asset_id, credits_charged: 0, note: "A re-score of this file is already waiting; it gives the new score. Nothing more was charged.", next: "Call get_asset in a minute or two for the new score." });
      }
      kickWorker();
      return json({
        queued: true,
        asset_id,
        credits_charged: request.credits,
        credits_remaining: Number.isFinite(request.remaining) ? request.remaining : null,
        note: "Credits are kept when the score comes back and refunded if the file can't be scored.",
        next: "Call get_asset in a minute or two for the new score.",
      });
    },
  );

  server.registerTool(
    "list_asset_on_marketplace",
    {
      title: "List an asset on the marketplace",
      description:
        "Create a marketplace listing for a library asset: the Commerce Intake Agent writes the title, description and price, then it goes through moderation. An asset that was unlisted is shown again instead. Refused, with the reason, for private assets, when Private Vault is on, and for assets with usage-rights flags, unresolved audit problems or duplicates.",
      inputSchema: { asset_id: z.string().uuid() },
    },
    async ({ asset_id }) => {
      if (!allowed("listings:write")) return denied("listings:write");
      if (!(await inScope([asset_id]))) return failure("No asset with that id in this library.");
      const outcome = await requestListing(auth.ownerId, asset_id);
      if (!outcome.ok) return failure(outcome.error);
      kickWorker();
      return json({ queued: true, asset_id, next: "Call get_asset shortly; listing_status and listing_note show the outcome." });
    },
  );

  server.registerTool(
    "unlist_asset",
    {
      title: "Take an asset off the marketplace",
      description:
        "Hide an asset's marketplace listing. The listing is kept, so list_asset_on_marketplace shows it again later. The auto-list agent won't relist it on its own.",
      inputSchema: { asset_id: z.string().uuid() },
    },
    async ({ asset_id }) => {
      if (!allowed("listings:write")) return denied("listings:write");
      if (!(await inScope([asset_id]))) return failure("That asset isn't listed.");
      const count = await unlistAssets(auth.ownerId, [asset_id]);
      return count > 0 ? json({ unlisted: true, asset_id }) : failure("That asset isn't listed.");
    },
  );

  server.registerTool(
    "set_asset_privacy",
    {
      title: "Mark assets private or listable",
      description:
        "Private assets are client or NDA work: never listed, and taken off the marketplace if they are listed now. Listable assets go back to the normal auto-list rules.",
      inputSchema: {
        asset_ids: z.array(z.string().uuid()).min(1).max(500),
        private: z.boolean(),
      },
    },
    async ({ asset_ids, private: isPrivate }) => {
      if (!allowed("library:write")) return denied("library:write");
      if (!(await inScope(asset_ids))) return failure("One or more of those assets aren't in this library.");
      const updated = await setPrivacy(auth.ownerId, asset_ids, isPrivate);
      return json({ updated, private: isPrivate });
    },
  );

  server.registerTool(
    "get_agent_activity",
    {
      title: "What the agents are doing",
      description:
        "Status of the library's agents (import, Decision Layer, audit, listing): what is running and queued now, what finished in the last 24 hours, and a feed of recent results and failures.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!allowed("library:read")) return denied("library:read");
      const refusal = accountWide("get_agent_activity");
      if (refusal) return refusal;
      return json(await agentsOverview(auth.ownerId));
    },
  );

  registerWorkspaceTools(server, auth, { allowed, denied });
  registerRemixReadTools(server, auth);
  registerRemixWriteTools(server, auth);

  return server;
}

// ── The Enterprise workspace: clients, Decision Layer runs, approvals, campaigns ──
// (build order step 4: "Campaigns and Decision Layer tools on MCP"). A client-limited key sees its clients only.

function registerWorkspaceTools(
  server: McpServer,
  auth: McpAuth,
  scope: { allowed: (s: ApiKeyScope) => boolean; denied: (s: ApiKeyScope) => ReturnType<typeof failure> },
) {
  const inClients = (name: string | null | undefined) => !auth.clientScope.limited || (Boolean(name) && auth.clientScope.clients.includes(name as string));

  server.registerTool(
    "list_clients",
    {
      title: "List clients and brands",
      description: "Every client (or brand) in the workspace with its files, Decision Layer scores, Studio projects, campaigns and client links. Use a client's id with get_client_workspace.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!scope.allowed("library:read")) return scope.denied("library:read");
      const { listClients } = await import("@/lib/enterprise/clients");
      return json((await listClients(auth.ownerId)).filter((c) => inClients(c.name)).map((c) => ({ ...c, logo_url: undefined })));
    },
  );

  server.registerTool(
    "get_client_workspace",
    {
      title: "One client's workspace",
      description: "A client's brand kit (voice, audience, colors, fonts, guidelines), totals, campaigns, newest files, Studio projects, Campaigns, Decision Layer runs and client links. Optionally one campaign of it.",
      inputSchema: { client_id: z.string().uuid(), campaign: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client_id, campaign }) => {
      if (!scope.allowed("library:read")) return scope.denied("library:read");
      const { clientWorkspace } = await import("@/lib/enterprise/clients");
      const workspace = await clientWorkspace(auth.ownerId, client_id, { campaign: campaign ?? null });
      if (!workspace || !inClients(workspace.client.name)) return failure("No client with that id in this workspace.");
      return json(workspace);
    },
  );

  server.registerTool(
    "list_decision_layer_runs",
    {
      title: "Decision Layer runs",
      description: "Decision Layer evaluations, newest first: the verdict, readiness score, biggest weakness and the client each is filed under.",
      inputSchema: { client: z.string().max(80).optional(), limit: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client, limit }) => {
      if (!scope.allowed("library:read")) return scope.denied("library:read");
      if (client && !inClients(client)) return json([]);
      let query = supabaseAdmin
        .from("decision_layer_evaluations")
        .select("id, media_type, content_name, decision, headline, readiness_score, confidence, top_pain_point, key_recommendations, client_name, created_at")
        .eq("user_id", auth.ownerId)
        .order("created_at", { ascending: false })
        .limit(limit ?? 20);
      if (client) query = query.eq("client_name", client);
      else if (auth.clientScope.limited) query = query.in("client_name", [...auth.clientScope.clients]);
      const { data, error } = await query;
      return error ? failure(error.message) : json(data ?? []);
    },
  );

  server.registerTool(
    "get_decision_layer_run",
    {
      title: "One Decision Layer run",
      description: "The full Decision Layer evaluation: every axis score, the frame notes, the coaching roadmap and the exact edits it recommends.",
      inputSchema: { run_id: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ run_id }) => {
      if (!scope.allowed("library:read")) return scope.denied("library:read");
      const { data } = await supabaseAdmin
        .from("decision_layer_evaluations")
        .select("id, media_type, content_name, decision, headline, readiness_score, readiness_axes, evaluation, client_name, created_at")
        .eq("id", run_id)
        .eq("user_id", auth.ownerId)
        .maybeSingle();
      if (!data || !inClients(data.client_name as string | null)) return failure("No Decision Layer run with that id.");
      return json(data);
    },
  );

  server.registerTool(
    "list_approvals",
    {
      title: "Approvals",
      description: "Work sent for approval: its status (in review, changes requested, approved), the step it's at and the client.",
      inputSchema: { status: z.enum(["in_review", "changes_requested", "approved", "cancelled"]).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ status }) => {
      if (!scope.allowed("library:read")) return scope.denied("library:read");
      let query = supabaseAdmin
        .from("enterprise_approvals")
        .select("id, title, client_name, campaign_name, status, steps, current_step, created_by_label, created_at, updated_at, decided_at")
        .eq("owner_id", auth.ownerId)
        .order("updated_at", { ascending: false })
        .limit(100);
      if (status) query = query.eq("status", status);
      if (auth.clientScope.limited) query = query.in("client_name", [...auth.clientScope.clients]);
      const { data, error } = await query;
      return error ? failure(error.message) : json(data ?? []);
    },
  );

  const brandNames = async () => {
    const { data } = await supabaseAdmin.from("campaign_brands").select("id, name").eq("owner_id", auth.ownerId);
    return new Map((data ?? []).map((b) => [b.id as string, b.name as string]));
  };

  server.registerTool(
    "list_campaigns",
    {
      title: "List campaigns",
      description: "The account's campaigns with their brand (client), goal, status, budget and due date, newest first.",
      inputSchema: { client: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client }) => {
      if (!scope.allowed("campaigns:read")) return scope.denied("campaigns:read");
      const brands = await brandNames();
      const { data, error } = await supabaseAdmin
        .from("campaigns")
        .select("id, name, brand_id, goal, status, budget_cents, currency, due_date, created_at, updated_at")
        .eq("owner_id", auth.ownerId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) return failure(error.message);
      return json(
        (data ?? [])
          .map((c) => ({ ...c, client: c.brand_id ? brands.get(c.brand_id as string) ?? null : null }))
          .filter((c) => (!client || c.client === client) && inClients(c.client)),
      );
    },
  );

  server.registerTool(
    "get_campaign",
    {
      title: "One campaign",
      description: "A campaign's brief, deliverables and their review status, and its posts with the views and engagement the platforms report.",
      inputSchema: { campaign_id: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      if (!scope.allowed("campaigns:read")) return scope.denied("campaigns:read");
      const { data: campaign } = await supabaseAdmin
        .from("campaigns")
        .select("id, name, brand_id, goal, product, status, status_detail, brief, budget_cents, currency, due_date, platforms, deliverable_plan, created_at, delivered_at")
        .eq("id", campaign_id)
        .eq("owner_id", auth.ownerId)
        .maybeSingle();
      if (!campaign) return failure("No campaign with that id.");
      const client = campaign.brand_id ? (await brandNames()).get(campaign.brand_id as string) ?? null : null;
      if (!inClients(client)) return failure("No campaign with that id.");
      const [{ data: deliverables }, { data: posts }] = await Promise.all([
        supabaseAdmin.from("campaign_deliverables").select("id, format, modality, status, approved_at").eq("campaign_id", campaign_id),
        supabaseAdmin.from("campaign_posts").select("id, platform, status, scheduled_for, posted_at, permalink, metrics, metrics_at").eq("campaign_id", campaign_id),
      ]);
      return json({ ...campaign, client, deliverables: deliverables ?? [], posts: posts ?? [] });
    },
  );
}

// ── Remix Studio tools (docs/remix-mcp-contract.md) ─────────────────────────
// Thin wrappers over lib/remix/agentApi.ts: scope check, per-key rate limit,
// one audit log line per call, and only safe error text back to the agent.

const remixReadLimiter = createRateLimiter(MCP_LIMITS.read, 60_000);
const remixActionLimiter = createRateLimiter(MCP_LIMITS.action, 60_000);
const remixConfirmLimiter = createRateLimiter(MCP_LIMITS.confirm, 60_000);

type RemixToolAccess = { scope: "remix:read" | "remix:write"; limiter: typeof remixReadLimiter };
const READ_ACCESS: RemixToolAccess = { scope: "remix:read", limiter: remixReadLimiter };

type ToolResult = ReturnType<typeof json> | ReturnType<typeof failure>;

async function runRemixTool(
  auth: McpAuth,
  tool: string,
  args: Record<string, unknown>,
  run: () => Promise<unknown>,
  access: RemixToolAccess = READ_ACCESS,
): Promise<ToolResult> {
  const started = Date.now();
  // Ids and the approved amount only: never prompts, file contents or links.
  const resources = Object.fromEntries(
    ["project_id", "job_id", "version_id", "plan_id", "reference_id", "asset_id", "library_asset_id", "subject_id", "expected_max_credits", "expected_credits"]
      .filter((k) => typeof args[k] === "string" || typeof args[k] === "number")
      .map((k) => [k, args[k]]),
  );
  const audit = (outcome: string, extra: Record<string, unknown> = {}) =>
    serverLog("KAIZORA_LOG_MCP_AUDIT", outcome === "ok" ? "info" : "warn", "[mcp] remix tool call", {
      keyId: auth.keyId, ownerId: auth.ownerId, tool, resources, outcome, ms: Date.now() - started, ...extra,
    });

  if (!auth.scopes.has(access.scope)) {
    audit("denied_scope");
    return failure(`This API key does not have the "${access.scope}" scope. Create a key with it in Kaizora → MCP & CLI.`);
  }
  const limit = access.limiter.take(auth.keyId);
  if (!limit.ok) {
    audit("rate_limited");
    return failure(`Too many requests for this API key. Try again in ${limit.retryAfterSeconds} seconds.`);
  }
  try {
    const clientRefusal = await remixClientRefusal(auth.ownerId, auth.clientScope, tool, args);
    if (clientRefusal) {
      audit("denied_client");
      return failure(clientRefusal);
    }
    const result = await run();
    audit("ok");
    return json(result);
  } catch (error) {
    // Service errors (not found, invalid input) are written for people; anything else stays generic.
    if (error instanceof ProjectError) {
      audit("refused", { status: error.status });
      return failure(error.message);
    }
    audit("error", { message: (error as Error)?.message?.slice(0, 200) });
    return failure("Something went wrong. Please try again.");
  }
}

function registerRemixReadTools(server: McpServer, auth: McpAuth) {
  const read = { readOnlyHint: true, openWorldHint: false } as const;
  const id = (what: string) => z.string().uuid().describe(what);

  server.registerTool(
    "list_remix_projects",
    {
      title: "List Remix Studio projects",
      description: "Your Remix Studio projects, newest first, with any job still in progress. Read-only; costs nothing.",
      inputSchema: { limit: z.number().int().min(1).max(50).optional() },
      annotations: read,
    },
    async (args: { limit?: number }) => runRemixTool(auth, "list_remix_projects", args, () => agentListProjects(auth.ownerId, args, auth.clientScope)),
  );

  server.registerTool(
    "get_remix_project",
    {
      title: "Get a Remix Studio project",
      description:
        "One project: its references (role, media type, Reference DNA status and content, a short-lived preview link) and any job in progress. Read-only.",
      inputSchema: { project_id: id("Project id from list_remix_projects") },
      annotations: read,
    },
    async (args: { project_id: string }) => runRemixTool(auth, "get_remix_project", args, () => agentGetProject(auth.ownerId, args)),
  );

  server.registerTool(
    "get_remix_status",
    {
      title: "Get a remix job's status",
      description:
        "Truthful job state (queued, running, checking, correcting, done, failed), credits reserved and charged, automatic retries, the version id once done, and what to do next. Read-only.",
      inputSchema: { job_id: id("Job id") },
      annotations: read,
    },
    async (args: { job_id: string }) => runRemixTool(auth, "get_remix_status", args, () => agentGetStatus(auth.ownerId, args)),
  );

  server.registerTool(
    "list_remix_versions",
    {
      title: "List a project's versions",
      description: "Every version of a project as a branch tree, with check summaries. Read-only.",
      inputSchema: { project_id: id("Project id") },
      annotations: read,
    },
    async (args: { project_id: string }) => runRemixTool(auth, "list_remix_versions", args, () => agentListVersions(auth.ownerId, args)),
  );

  server.registerTool(
    "get_remix_result",
    {
      title: "Get a remix result",
      description:
        "One version's output: a short-lived download link, media type, per-element AI check results, limitations and the metadata record. Read-only.",
      inputSchema: { project_id: id("Project id"), version_id: id("Version id from get_remix_status or list_remix_versions") },
      annotations: read,
    },
    async (args: { project_id: string; version_id: string }) => runRemixTool(auth, "get_remix_result", args, () => agentGetResult(auth.ownerId, args)),
  );

  server.registerTool(
    "list_remix_deliverables",
    {
      title: "List a result's deliverables",
      description:
        "The social size crops (16:9, 9:16, 1:1, 4:5) and stills (thumbnail, poster, keyframes) already made for one result, with short-lived links. Crops and stills are cut from the result, not regenerated. Read-only.",
      inputSchema: { project_id: id("Project id"), version_id: id("A result (version) id") },
      annotations: read,
    },
    async (args: { project_id: string; version_id: string }) =>
      runRemixTool(auth, "list_remix_deliverables", args, () => agentListDeliverables(auth.ownerId, args)),
  );

  server.registerTool(
    "get_usage_or_credit_status",
    {
      title: "Credit balance",
      description: "Your own available Kaizora credits. Read-only.",
      inputSchema: {},
      annotations: read,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "get_usage_or_credit_status", args, () => agentCreditStatus(auth.ownerId)),
  );

  server.registerTool(
    "list_saved_cast",
    {
      title: "List saved characters and products",
      description: "Characters, products and styles you saved to reuse across projects (name, kind, number of photos, a short-lived thumbnail link). Read-only.",
      inputSchema: {},
      annotations: read,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "list_saved_cast", args, () => agentListCast(auth.ownerId)),
  );
}

// ── Remix actions (remix:write). Free except confirm_remix_job, which only
// reserves credits after an explicit confirm of the exact estimate (Option A).
function registerRemixWriteTools(server: McpServer, auth: McpAuth) {
  const action: RemixToolAccess = { scope: "remix:write", limiter: remixActionLimiter };
  const confirmAccess: RemixToolAccess = { scope: "remix:write", limiter: remixConfirmLimiter };
  const free = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
  const id = (what: string) => z.string().uuid().describe(what);
  // Plan fields are validated by the same rules as the studio; described here for the agent.
  const plan = z
    .record(z.string(), z.unknown())
    .describe(
      'The remix plan: { keep: ["face","hair",...], change: { location: "...", lighting: "..." }, add: ["..."], texts: [{label, content}], instruction: "...", fidelity: 0-100, threshold: 50-100, output: { type: "image"|"video"|"audio", aspectRatio, resolution, duration, quality?: "budget"|"standard"|"premium" (cheaper models first below premium; budget video is 480p) }, preset?, adFormat?: "ugc"|"dtc"|"testimonial"|"unboxing"|"problem_solution"|"before_after" (an ad type: how it is filmed and its beats; one plan per type) }',
    );

  server.registerTool(
    "create_remix_project",
    {
      title: "Create a Remix Studio project",
      description:
        "A new, empty project. Free. Add references next. client: the agency client it is for; required when this API key is limited to several clients (one client is used by default).",
      inputSchema: { title: z.string().max(200).optional(), client: z.string().max(80).optional() },
      annotations: free,
    },
    async (args: { title?: string; client?: string }) =>
      runRemixTool(auth, "create_remix_project", args, () => agentCreateProject(auth.ownerId, args, auth.clientScope), action),
  );

  server.registerTool(
    "create_reference_upload",
    {
      title: "Get an upload link for a reference file",
      description:
        "A one-time link to PUT one image, video or audio file into your own private folder (images and audio up to 20MB, video up to 50MB). Free. Then call add_remix_reference with the returned upload_path.",
      inputSchema: {
        project_id: id("Project id"),
        content_type: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "audio/mpeg", "audio/wav", "audio/mp4"]),
      },
      annotations: free,
    },
    async (args: { project_id: string; content_type: string }) =>
      runRemixTool(auth, "create_reference_upload", args, () => agentCreateReferenceUpload(auth.ownerId, args), action),
  );

  server.registerTool(
    "add_remix_reference",
    {
      title: "Add a reference to a project",
      description:
        "Adds exactly one of: a Kaizora asset you own or have remix rights to (asset_id); a file from your agency library (library_asset_id, from search_library), with rights_confirmed: true; or a file you uploaded (upload_path), with rights_confirmed: true. rights_confirmed means the user owns the file or has the rights (and any consent from people in it). Library files return the library's rights_warnings: show them to the user. A voice recording needs voice_consent. Free. Rights are checked again before any paid job.",
      inputSchema: {
        project_id: id("Project id"),
        asset_id: id("A Kaizora asset id").optional(),
        library_asset_id: id("An agency library file id from search_library").optional(),
        upload_path: z.string().max(300).optional().describe("upload_path from create_reference_upload"),
        rights_confirmed: z.boolean().optional(),
        role: z
          .enum(["character", "product", "clothing", "environment", "style", "motion", "music", "voice", "other"])
          .optional(),
        voice_consent: z.enum(["self", "written_consent"]).optional(),
      },
      annotations: free,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "add_remix_reference", args, () => agentAddReference(auth.ownerId, args), action),
  );

  server.registerTool(
    "analyze_remix_reference",
    {
      title: "Analyse a reference (Reference DNA)",
      description:
        "Describes what is in an image, video or audio reference so plans can say exactly what to keep. Analysis starts automatically when a reference is added; call this to re-analyse or to wait for it. Free. It is a description, not a guarantee (correct it with update_remix_reference).",
      inputSchema: { project_id: id("Project id"), reference_id: id("Reference id") },
      annotations: free,
    },
    async (args: { project_id: string; reference_id: string }) =>
      runRemixTool(auth, "analyze_remix_reference", args, () => agentAnalyzeReference(auth.ownerId, args), action),
  );

  server.registerTool(
    "estimate_remix_job",
    {
      title: "Plan a remix and get its price (charges nothing)",
      description:
        "Validates the plan exactly like the studio and returns plan_id, conflicts, limitations and estimated_max_credits (the most it can cost, including automatic retries). Nothing is charged. Show the estimate to your user and get their approval before confirm_remix_job.",
      inputSchema: { project_id: id("Project id"), plan },
      annotations: free,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "estimate_remix_job", args, () => agentEstimateJob(auth.ownerId, args), action),
  );

  server.registerTool(
    "request_remix_revision",
    {
      title: "Plan a revision of a result (charges nothing)",
      description:
        "Starts from a finished version's plan, applies your changes (any of keep, change, add, texts, instruction, fidelity, threshold, output, preset, adFormat) and returns a new estimate like estimate_remix_job. Nothing is charged until confirm_remix_job with parent_version_id.",
      inputSchema: { project_id: id("Project id"), version_id: id("The version to revise"), changes: plan },
      annotations: free,
    },
    async (args: Record<string, unknown>) =>
      runRemixTool(auth, "request_remix_revision", args, () => agentRequestRevision(auth.ownerId, args), action),
  );

  server.registerTool(
    "confirm_remix_job",
    {
      title: "Start a paid remix job (after the user approved the estimate)",
      description:
        "SPENDS CREDITS. Only call this after your user approved the estimate. Reserves up to expected_max_credits (must equal the plan's estimate) and queues the job; unused retry credits and failed jobs are refunded. Repeating with the same idempotency_key returns the same job with no second charge. The job is accepted, not finished: poll get_remix_status.",
      inputSchema: {
        project_id: id("Project id"),
        plan_id: id("plan_id from estimate_remix_job or request_remix_revision"),
        confirm: z.literal(true),
        expected_max_credits: z.number().int().min(0),
        idempotency_key: z.string().min(16).max(100).describe("16–100 letters, digits, - or _; reuse it when retrying this same call"),
        parent_version_id: id("For a revision: the version it revises").optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) =>
      runRemixTool(
        auth,
        "confirm_remix_job",
        args,
        async () => {
          const result = await agentConfirmJob(auth.ownerId, args);
          // Start right away, as the studio does, instead of waiting for the cron.
          if (result.newly_created) {
            after(async () => {
              try {
                await runRemixWorker({ budgetMs: 55_000 });
              } catch (error) {
                console.error("[mcp] immediate remix worker run failed", error);
              }
            });
          }
          return result;
        },
        confirmAccess,
      ),
  );

  server.registerTool(
    "save_to_cast",
    {
      title: "Save references as a character or product",
      description:
        "Saves 1-5 image references of a project (e.g. several angles of one person or product) under a name, to reuse in other projects with add_cast_to_project. Free.",
      inputSchema: {
        project_id: id("Project id"),
        reference_ids: z.array(z.string().uuid()).min(1).max(5),
        name: z.string().min(1).max(60),
        kind: z.enum(["character", "product", "clothing", "environment", "style", "other"]).optional(),
      },
      annotations: free,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "save_to_cast", args, () => agentSaveToCast(auth.ownerId, args), action),
  );

  server.registerTool(
    "add_cast_to_project",
    {
      title: "Add a saved character or product to a project",
      description:
        "Adds the saved photos as ready references with their analysis (nothing is re-analysed). Library assets are re-checked for remix rights. Free.",
      inputSchema: { project_id: id("Project id"), subject_id: id("Saved character or product id from list_saved_cast") },
      annotations: free,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "add_cast_to_project", args, () => agentAddCastToProject(auth.ownerId, args), action),
  );

  server.registerTool(
    "add_cast_angles",
    {
      title: "Add photos to a saved character or product",
      description: "Adds 1-5 image references of a project (e.g. other angles) to a saved character or product (up to 5 photos in all). Free.",
      inputSchema: { subject_id: id("Saved character or product id"), project_id: id("Project the photos come from"), reference_ids: z.array(z.string().uuid()).min(1).max(5) },
      annotations: free,
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "add_cast_angles", args, () => agentAddCastAngles(auth.ownerId, args), action),
  );

  server.registerTool(
    "delete_saved_cast",
    {
      title: "Delete a saved character or product",
      description: "Deletes a saved character or product. Projects it was added to keep working (their photos are kept). Library assets are untouched. Free.",
      inputSchema: { subject_id: id("Saved character or product id") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "delete_saved_cast", args, () => agentDeleteCast(auth.ownerId, args), action),
  );

  server.registerTool(
    "make_remix_variant",
    {
      title: "Crop a result to a social size",
      description:
        "Crops an image or video result to 16:9, 9:16, 1:1 or 4:5 (a crop of the result, not a new generation; labelled so). Free. Making the same size again replaces it.",
      inputSchema: { project_id: id("Project id"), version_id: id("An image or video result"), ratio: z.enum(["16:9", "9:16", "1:1", "4:5"]) },
      annotations: free,
    },
    async (args: { project_id: string; version_id: string; ratio: string }) =>
      runRemixTool(auth, "make_remix_variant", args, () => agentMakeVariant(auth.ownerId, args), action),
  );

  server.registerTool(
    "make_remix_stills",
    {
      title: "Extract a result's thumbnail, poster and keyframes",
      description:
        "Video: thumbnail, full-size poster and three keyframes extracted from the result. Image: a thumbnail. Extracted, never regenerated. Free.",
      inputSchema: { project_id: id("Project id"), version_id: id("An image or video result") },
      annotations: free,
    },
    async (args: { project_id: string; version_id: string }) =>
      runRemixTool(auth, "make_remix_stills", args, () => agentMakeStills(auth.ownerId, args), action),
  );

  server.registerTool(
    "save_remix_version",
    {
      title: "Save a result to the Library",
      description:
        "Saves a result privately to the Library, keeping its lineage and licensing (and its stems, if split). Says whether it may be listed on the marketplace and, if not, why. It does NOT list or publish anything. Free; saving again returns the same asset.",
      inputSchema: { project_id: id("Project id"), version_id: id("A result (version) id") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: { project_id: string; version_id: string }) =>
      runRemixTool(auth, "save_remix_version", args, () => agentSaveVersion(auth.ownerId, args), action),
  );

  server.registerTool(
    "reorder_remix_references",
    {
      title: "Reorder a project's references",
      description:
        "Sets the priority order of the project's references: list every reference id exactly once, most important first (the first of each role leads). Free.",
      inputSchema: { project_id: id("Project id"), order: z.array(z.string().uuid()).min(1).max(14) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: { project_id: string; order: string[] }) =>
      runRemixTool(auth, "reorder_remix_references", args, () => agentReorderReferences(auth.ownerId, args), action),
  );

  server.registerTool(
    "remove_remix_reference",
    {
      title: "Remove a reference from a project",
      description:
        "Takes a reference out of the project. Earlier results keep their record; the uploaded file itself is not deleted. Free.",
      inputSchema: { project_id: id("Project id"), reference_id: id("The reference to remove") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: { project_id: string; reference_id: string }) =>
      runRemixTool(auth, "remove_remix_reference", args, () => agentRemoveReference(auth.ownerId, args), action),
  );

  server.registerTool(
    "update_remix_reference",
    {
      title: "Change a reference's role or correct its analysis",
      description:
        "Sets a reference's role (character, product, clothing, environment, style, motion, music, voice, other — it must fit the media), corrects its analysis (dna: the corrected object from get_remix_project; validated like the AI's own, measured tempo/key are kept), or records voice consent (self | written_consent, only if your user confirmed it). Free.",
      inputSchema: {
        project_id: id("Project id"),
        reference_id: id("The reference to change"),
        role: z.string().max(40).optional(),
        dna: z.record(z.string(), z.unknown()).optional(),
        voice_consent: z.enum(["self", "written_consent"]).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) =>
      runRemixTool(auth, "update_remix_reference", args, () => agentUpdateReference(auth.ownerId, args), action),
  );

  server.registerTool(
    "rename_remix_version",
    {
      title: "Rename a result",
      description: "Gives a result (version) a name, shown in the studio and used in the Library title when saved. Empty to clear. Free.",
      inputSchema: { project_id: id("Project id"), version_id: id("A result (version) id"), label: z.string().max(80) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: { project_id: string; version_id: string; label: string }) =>
      runRemixTool(auth, "rename_remix_version", args, () => agentRenameVersion(auth.ownerId, args), action),
  );

  server.registerTool(
    "split_remix_stems",
    {
      title: "Split audio into stems (price first; SPENDS CREDITS on confirm)",
      description:
        "Separates a finished audio result (version_id) or an audio reference (reference_id) into vocals, drums, bass and other (mode six adds guitar and piano), by AI separation. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with confirm: true and expected_credits. Refunded on failure; a result is split once.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("An audio result").optional(),
        reference_id: id("An audio reference").optional(),
        mode: z.enum(["four", "six"]).optional(),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "split_remix_stems", args, () => agentStems(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "upscale_remix_result",
    {
      title: "Upscale an image or video result (price first; SPENDS CREDITS on confirm)",
      description:
        "AI upscaling of a result, never a new generation. Image: factor 2 or 4. Video (up to 15 s): level standard (fast) or premium (most detail) and target 1080p or 4k. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with the same options, confirm: true and expected_credits. Refunded on failure; each option is made once.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("An image or video result"),
        factor: z.union([z.literal(2), z.literal(4)]).optional(),
        level: z.enum(["standard", "premium"]).optional(),
        target: z.enum(["1080p", "4k"]).optional(),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "upscale_remix_result", args, () => agentUpscale(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "caption_remix_video",
    {
      title: "Caption a video result (price first; SPENDS CREDITS on confirm)",
      description:
        "Transcribes the speech of a video result by AI into caption files (SRT and VTT) and, with burn (default true), a copy of the video with the captions drawn on it. Check the words before publishing. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with the same options, confirm: true and expected_credits. Making captions again replaces them. Refunded on failure.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("A video result"),
        language: z.string().max(5).optional().describe("Spoken language (ISO 639-1) or 'auto' (default)"),
        burn: z.boolean().optional(),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "caption_remix_video", args, () => agentCaptions(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "clean_remix_voice",
    {
      title: "Clean the voice of audio (price first; SPENDS CREDITS on confirm)",
      description:
        "AI voice isolation of an audio result (version_id) or an audio reference (reference_id): keeps the voice, removes background noise, music and room sound. A cleaned copy, not a new voice. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with confirm: true and expected_credits. Made once; refunded on failure.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("An audio result").optional(),
        reference_id: id("An audio reference").optional(),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "clean_remix_voice", args, () => agentVoiceClean(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "separate_remix_sound",
    {
      title: "Separate a named sound from audio (price first; SPENDS CREDITS on confirm)",
      description:
        "AI separation of the sound you name (2-80 characters, e.g. 'dog barking') from an audio result (version_id) or audio reference (reference_id): returns the sound alone and the track without it. Not regenerated: some leftover sound is normal. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with the same options, confirm: true and expected_credits. A new separation replaces the last; refunded on failure.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("An audio result").optional(),
        reference_id: id("An audio reference").optional(),
        sound: z.string().min(2).max(80),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "separate_remix_sound", args, () => agentSfx(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "dub_remix_media",
    {
      title: "Dub audio or video into another language (needs voice consent; price first; SPENDS CREDITS on confirm)",
      description:
        "AI dubbing of the speech in an audio or video result (version_id) or reference (reference_id) into one language, spoken in a copy of the original voice. Lips are NOT re-synced. Set voice_consent: true ONLY if your user confirmed it is their voice or they have the speaker's permission; the consent is recorded with the dub. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with the same options, confirm: true and expected_credits. Each language is made once; refunded on failure.",
      inputSchema: {
        project_id: id("Project id"),
        version_id: id("An audio or video result").optional(),
        reference_id: id("An audio or video reference").optional(),
        language: z.string().length(2).describe("Target language (ISO 639-1), e.g. es, fr, de, hi, ja"),
        voice_consent: z.literal(true),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "dub_remix_media", args, () => agentDub(auth.ownerId, args), confirmAccess),
  );

  server.registerTool(
    "narrate_remix_script",
    {
      title: "Narrate a script with a stock voice (price first; SPENDS CREDITS on confirm)",
      description:
        "Reads a script (up to 5,000 characters) aloud with an AI stock voice (ElevenLabs: Aria, Roger, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Bill) and adds the audio to the project as a reference (up to 5 minutes). The user's own voice can't be used. Without confirm it only returns estimated_credits. Only after your user approved that price, call again with the same options, confirm: true and expected_credits. Refunded on failure.",
      inputSchema: {
        project_id: id("Project id"),
        script: z.string().min(1).max(5000),
        voice: z.string().max(20),
        language: z.string().max(5).optional().describe("ISO 639-1, or 'auto' (default: the script's language)"),
        confirm: z.literal(true).optional(),
        expected_credits: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => runRemixTool(auth, "narrate_remix_script", args, () => agentNarration(auth.ownerId, args), confirmAccess),
  );
}

export async function handleMcpRequest(request: Request): Promise<Response> {
  const auth = await authenticate(request.headers);
  if (!auth) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Missing or invalid Kaizora API key. Send it as 'Authorization: Bearer kz_live_…'." },
        id: null,
      }),
      {
        status: 401,
        headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="kaizora"' },
      },
    );
  }

  const server = buildServer(auth);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    void transport.close();
    void server.close();
  }
}

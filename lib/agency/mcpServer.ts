// Kaizora's MCP server — how an enterprise's own agents (Claude, ChatGPT,
// Gemini, in-house) work with its library: search it, read assets and audit
// reports, start imports, re-score and list assets.
//
// Stateless Streamable HTTP with JSON responses: every request builds a
// server scoped to the API key's owner and scopes, which suits a horizontally
// scaled app with no session store.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { apiKeyFromHeaders, hashApiKey, type ApiKeyScope } from "@/lib/agency/apiKeys";
import { agentsOverview } from "@/lib/agency/agents";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { kickWorker } from "@/lib/agency/kick";
import {
  auditReport,
  createImport,
  getLibraryAsset,
  libraryOverview,
  listImports,
  requestAnalysis,
  requestListing,
  searchLibrary,
  setPrivacy,
  unlistAssets,
} from "@/lib/agency/library";

interface McpAuth {
  ownerId: string;
  keyId: string;
  scopes: Set<string>;
}

async function authenticate(headers: Headers): Promise<McpAuth | null> {
  const key = apiKeyFromHeaders(headers);
  if (!key) return null;

  const { data } = await supabaseAdmin
    .from("enterprise_api_keys")
    .select("id, owner_id, scopes, revoked_at, last_used_at")
    .eq("key_hash", hashApiKey(key))
    .maybeSingle();
  if (!data || data.revoked_at) return null;

  const account = await loadAgencyAccount(data.owner_id);
  if (!account || account.status !== "active") return null;

  // Bounded write traffic: last-used moves at most every five minutes.
  const lastUsed = data.last_used_at ? new Date(data.last_used_at).getTime() : 0;
  if (Date.now() - lastUsed > 5 * 60_000) {
    void supabaseAdmin
      .from("enterprise_api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
  }

  return { ownerId: data.owner_id, keyId: data.id, scopes: new Set(data.scopes ?? []) };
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
    failure(`This API key does not have the "${scope}" scope. Create a key with it in Kaizora → Agency → Settings.`);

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
        client: args.client,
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
        "Queue an asset to be re-classified and re-scored by the Decision Layer. Runs in the background; read the result with get_asset.",
      inputSchema: { asset_id: z.string().uuid() },
    },
    async ({ asset_id }) => {
      if (!allowed("decision:run")) return denied("decision:run");
      const queued = await requestAnalysis(auth.ownerId, asset_id);
      if (queued) kickWorker();
      return queued
        ? json({ queued: true, asset_id, next: "Call get_asset in a minute or two for the new score." })
        : failure("No asset with that id in this library.");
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
      return json(await agentsOverview(auth.ownerId));
    },
  );

  return server;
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

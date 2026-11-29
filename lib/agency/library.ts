// The agency library's read and action layer, shared by the web API and the
// MCP server so an enterprise's agents see exactly what its people see.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { enqueueJobs, JOB_PRIORITY, type NewJob } from "@/lib/agency/jobs";
import { decideAutoList } from "@/lib/agency/listingRules";
import { LIBRARY_ASSET_COLUMNS, routeToAutoList, type LibraryAssetRow } from "@/lib/agency/analyze";
import { removeObjects, signedUrl, signedUrls } from "@/lib/agency/storage";
import { RESCORE_RESERVATION_KEY, rescoreAction } from "@/lib/agency/rescoreBillingRules";
import { getActionCost, refundCreditReservation, reserveCredits } from "@/lib/credits";

export const LIBRARY_LIST_COLUMNS =
  "id, title, file_name, modality, content_type, style_tags, subject_tags, folder_tags, usage_rights_flags, score, score_verdict, health, listing_status, listing_note, listed_asset_id, is_private, client_name, campaign_name, format_tags, status, status_detail, thumbnail_path, size_bytes, width, height, duration_seconds, source, source_path, import_id, audit_acknowledged_at, created_at";

export interface LibraryFilters {
  q?: string | null;
  modality?: string | null;
  contentType?: string | null;
  tag?: string | null;
  rightsFlag?: string | null;
  folder?: string | null;
  minScore?: number | null;
  maxScore?: number | null;
  health?: string | null;
  listingStatus?: string | null;
  status?: string | null;
  importId?: string | null;
  /** private: client work only; listable: everything else. */
  visibility?: "private" | "listable" | null;
  /** Exact client / campaign name, or UNASSIGNED for files without one. */
  client?: string | null;
  /** Only files of these clients (a client-limited API key); files without a client are left out. */
  clients?: readonly string[] | null;
  campaign?: string | null;
  /** A format tag: motion, still, audio, 9:16, 16:9, 4k… */
  format?: string | null;
  /** Approval status (20261130): none, in_review, changes_requested, approved. */
  review?: string | null;

  sort?: "newest" | "score" | "name" | null;
  limit?: number | null;
  offset?: number | null;
}

/** The client/campaign filter value for files that don't have one yet. */
export const UNASSIGNED = "__unassigned__";

const MODALITIES = new Set(["image", "video", "audio", "text", "document", "other"]);
const HEALTH = new Set(["unchecked", "ok", "repaired", "flagged"]);
const LISTING = new Set(["not_listed", "listed", "unlisted", "blocked", "failed"]);
const STATUS = new Set(["queued", "processing", "ready", "failed"]);

/** PostgREST array literals need quoting when a value has commas, braces or quotes. */
function arrayLiteral(value: string): string {
  return `{"${value.replace(/["\\]/g, (char) => `\\${char}`)}"}`;
}

export async function searchLibrary(ownerId: string, filters: LibraryFilters) {
  const limit = Math.min(Math.max(Math.trunc(filters.limit ?? 48), 1), 100);
  const offset = Math.max(Math.trunc(filters.offset ?? 0), 0);

  let query = supabaseAdmin
    .from("library_assets")
    .select(LIBRARY_LIST_COLUMNS, { count: "exact" })
    .eq("owner_id", ownerId);

  const q = filters.q?.trim();
  if (q) query = query.textSearch("search", q, { type: "websearch", config: "simple" });
  if (filters.modality && MODALITIES.has(filters.modality)) {
    query = filters.modality === "text"
      ? query.in("modality", ["text", "document"])
      : query.eq("modality", filters.modality);
  }
  if (filters.contentType) query = query.eq("content_type", filters.contentType.toLowerCase());
  if (filters.tag) {
    const tag = arrayLiteral(filters.tag.toLowerCase());
    query = query.or(`style_tags.cs.${tag},subject_tags.cs.${tag}`);
  }
  if (filters.rightsFlag === "any") query = query.neq("usage_rights_flags", "{}");
  else if (filters.rightsFlag === "none") query = query.eq("usage_rights_flags", "{}");
  else if (filters.rightsFlag && filters.rightsFlag in USAGE_RIGHTS_FLAGS) {
    query = query.contains("usage_rights_flags", [filters.rightsFlag]);
  }
  if (filters.folder) query = query.contains("folder_tags", [filters.folder.toLowerCase()]);
  if (filters.minScore != null && Number.isFinite(filters.minScore)) query = query.gte("score", filters.minScore);
  if (filters.maxScore != null && Number.isFinite(filters.maxScore)) query = query.lte("score", filters.maxScore);
  if (filters.health && HEALTH.has(filters.health)) query = query.eq("health", filters.health);
  if (filters.listingStatus && LISTING.has(filters.listingStatus)) query = query.eq("listing_status", filters.listingStatus);
  if (filters.status && STATUS.has(filters.status)) query = query.eq("status", filters.status);
  if (filters.importId) query = query.eq("import_id", filters.importId);
  if (filters.visibility === "private") query = query.eq("is_private", true);
  else if (filters.visibility === "listable") query = query.eq("is_private", false);
  if (filters.client === UNASSIGNED) query = query.is("client_name", null);
  else if (filters.client) query = query.eq("client_name", filters.client);
  if (filters.clients) query = query.in("client_name", [...filters.clients]);
  if (filters.campaign === UNASSIGNED) query = query.is("campaign_name", null);
  else if (filters.campaign) query = query.eq("campaign_name", filters.campaign);
  if (filters.format) query = query.contains("format_tags", [filters.format.toLowerCase()]);
  if (filters.review) query = query.eq("review_status", filters.review);

  if (filters.sort === "score") query = query.order("score", { ascending: false, nullsFirst: false }).order("id");
  else if (filters.sort === "name") query = query.order("title", { ascending: true }).order("id");
  else query = query.order("created_at", { ascending: false }).order("id");

  const { data, error, count } = await query.range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as Array<Record<string, unknown> & { thumbnail_path: string | null }>;
  const thumbnails = await signedUrls(rows.map((row) => row.thumbnail_path ?? "").filter(Boolean));

  return {
    assets: rows.map((row) => ({
      ...row,
      thumbnail_url: row.thumbnail_path ? thumbnails.get(row.thumbnail_path) ?? null : null,
    })),
    total: count ?? rows.length,
    limit,
    offset,
  };
}

export interface ClientCampaigns {
  client: string | null;
  campaigns: Array<{ campaign: string | null; files: number }>;
  files: number;
}

/** Each client with its campaigns and file counts — the library's Client > Campaign view. */
export async function listClientCampaigns(ownerId: string): Promise<ClientCampaigns[]> {
  const { data, error } = await supabaseAdmin.rpc("library_client_campaigns", { p_owner: ownerId });
  if (error) throw new Error(error.message);
  const byClient = new Map<string | null, ClientCampaigns>();
  for (const row of (data ?? []) as Array<{ client_name: string | null; campaign_name: string | null; files: number }>) {
    const entry = byClient.get(row.client_name) ?? { client: row.client_name, campaigns: [], files: 0 };
    entry.campaigns.push({ campaign: row.campaign_name, files: Number(row.files) });
    entry.files += Number(row.files);
    byClient.set(row.client_name, entry);
  }
  return [...byClient.values()];
}

export async function getLibraryAsset(ownerId: string, assetId: string) {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select(LIBRARY_ASSET_COLUMNS)
    .eq("id", assetId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!data) return null;
  const asset = data as unknown as LibraryAssetRow;

  const [downloadUrl, originalUrl, thumbnailUrl, events] = await Promise.all([
    signedUrl(asset.storage_path, 3600).catch(() => null),
    asset.original_storage_path ? signedUrl(asset.original_storage_path, 3600).catch(() => null) : null,
    asset.thumbnail_path ? signedUrl(asset.thumbnail_path, 3600).catch(() => null) : null,
    supabaseAdmin
      .from("library_audit_events")
      .select("id, issue, severity, action, detail, repair, created_at")
      .eq("library_asset_id", asset.id)
      .order("created_at", { ascending: false })
      .limit(20)
      .then(({ data: rows }) => rows ?? []),
  ]);

  return {
    asset,
    download_url: downloadUrl,
    original_url: originalUrl,
    thumbnail_url: thumbnailUrl,
    audit_events: events,
  };
}

export async function libraryOverview(ownerId: string) {
  const [stats, imports, recentEvents, collections, apiKeys] = await Promise.all([
    supabaseAdmin.rpc("agency_library_stats", { p_owner: ownerId }).then(({ data }) => data ?? {}),
    listImports(ownerId, 5),
    supabaseAdmin
      .from("library_audit_events")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
      .then(({ count }) => count ?? 0),
    supabaseAdmin
      .from("library_collections")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .then(({ count }) => count ?? 0),
    supabaseAdmin
      .from("enterprise_api_keys")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .is("revoked_at", null)
      .then(({ count }) => count ?? 0),
  ]);
  return {
    stats,
    imports,
    audit_events_last_7_days: recentEvents,
    collections,
    api_keys: apiKeys,
  };
}

export interface ImportProgress {
  total: number;
  ready: number;
  in_progress: number;
  failed: number;
  audited: number;
}

/** Recent imports, each with how far its files have got: analyzed, audited. */
export async function listImports(ownerId: string, limit = 20) {
  const { data } = await supabaseAdmin
    .from("library_imports")
    .select("id, source, label, status, keep_private, files_discovered, files_ingested, files_duplicate, files_skipped, files_failed, bytes_ingested, error, created_at, completed_at, connector_id, source_config")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100));
  const imports = data ?? [];
  if (imports.length === 0) return [];

  const { data: counts } = await supabaseAdmin.rpc("library_import_asset_counts", {
    p_owner: ownerId,
    p_import_ids: imports.map((row) => row.id),
  });
  const byImport = new Map<string, ImportProgress>(
    ((counts ?? []) as Array<ImportProgress & { import_id: string }>).map((row) => [
      row.import_id,
      {
        total: Number(row.total),
        ready: Number(row.ready),
        in_progress: Number(row.in_progress),
        failed: Number(row.failed),
        audited: Number(row.audited),
      },
    ]),
  );
  return imports.map((row) => ({
    ...row,
    progress: byImport.get(row.id) ?? { total: 0, ready: 0, in_progress: 0, failed: 0, audited: 0 },
  }));
}

const REPORT_EVENT_LIMIT = 5000;

export async function auditReport(ownerId: string, options: { days?: number; flaggedLimit?: number } = {}) {
  const days = Math.min(Math.max(Math.trunc(options.days ?? 30), 1), 365);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();

  const [{ data: events }, { data: flagged }, stats] = await Promise.all([
    supabaseAdmin
      .from("library_audit_events")
      .select("issue, severity, action, created_at")
      .eq("owner_id", ownerId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(REPORT_EVENT_LIMIT),
    supabaseAdmin
      .from("library_assets")
      .select("id, title, file_name, modality, thumbnail_path, audit_issues, last_audited_at, source_path")
      .eq("owner_id", ownerId)
      .eq("health", "flagged")
      .is("audit_acknowledged_at", null)
      .order("last_audited_at", { ascending: false })
      .limit(Math.min(Math.max(options.flaggedLimit ?? 50, 1), 200)),
    supabaseAdmin.rpc("agency_library_stats", { p_owner: ownerId }).then(({ data }) => data ?? {}),
  ]);

  const byIssue: Record<string, { repaired: number; flagged: number }> = {};
  const byDay: Record<string, { repaired: number; flagged: number }> = {};
  for (const event of events ?? []) {
    byIssue[event.issue] ??= { repaired: 0, flagged: 0 };
    byIssue[event.issue][event.action as "repaired" | "flagged"] += 1;
    const day = String(event.created_at).slice(0, 10);
    byDay[day] ??= { repaired: 0, flagged: 0 };
    byDay[day][event.action as "repaired" | "flagged"] += 1;
  }

  const thumbnails = await signedUrls((flagged ?? []).map((row) => row.thumbnail_path ?? "").filter(Boolean));

  return {
    days,
    stats,
    by_issue: byIssue,
    by_day: Object.entries(byDay)
      .map(([day, counts]) => ({ day, ...counts }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    events_truncated: (events ?? []).length >= REPORT_EVENT_LIMIT,
    needs_attention: (flagged ?? []).map((row) => ({
      ...row,
      thumbnail_url: row.thumbnail_path ? thumbnails.get(row.thumbnail_path) ?? null : null,
    })),
  };
}

async function ownsAsset(ownerId: string, assetId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select("id")
    .eq("id", assetId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return Boolean(data);
}

export async function requestAnalysis(ownerId: string, assetId: string): Promise<boolean> {
  if (!(await ownsAsset(ownerId, assetId))) return false;
  await supabaseAdmin
    .from("library_assets")
    .update({ status: "queued", status_detail: null })
    .eq("id", assetId)
    .neq("status", "processing");
  // Asked for by a person (or their agent): ahead of the bulk analysis queue.
  await enqueueJobs([
    { owner_id: ownerId, kind: "analyze", library_asset_id: assetId, priority: JOB_PRIORITY.analyze - 10 },
  ]);
  return true;
}

export type PaidAnalysisRequest =
  | { ok: true; queued: true; credits: number; action: string; remaining: number }
  | { ok: true; queued: false; credits: 0; reason: "already_queued" }
  | { ok: false; reason: "not_found" | "not_scorable" | "insufficient_credits"; error: string };

/**
 * A re-score asked for through MCP or the CLI, at the Decision Layer's price for the file type
 * (rescoreBillingRules.ts). The credits are held now; the worker keeps them when a score comes back
 * and refunds them otherwise. An analysis already waiting for this file is not charged twice.
 */
export async function requestPaidAnalysis(ownerId: string, assetId: string): Promise<PaidAnalysisRequest> {
  const { data: asset } = await supabaseAdmin
    .from("library_assets")
    .select("id, modality, file_name")
    .eq("id", assetId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!asset) return { ok: false, reason: "not_found", error: "No asset with that id in this library." };
  const action = rescoreAction(asset.modality);
  if (!action) return { ok: false, reason: "not_scorable", error: "This kind of file can't be scored by the Decision Layer." };

  const credits = await getActionCost(action);
  const reservation = await reserveCredits(ownerId, action, credits, `Decision Layer re-score through MCP: ${String(asset.file_name ?? "").slice(0, 80)}`);
  if (!reservation.success) return { ok: false, reason: "insufficient_credits", error: reservation.error };

  await supabaseAdmin
    .from("library_assets")
    .update({ status: "queued", status_detail: null })
    .eq("id", assetId)
    .neq("status", "processing");
  let queued = 0;
  try {
    queued = await enqueueJobs([
      {
        owner_id: ownerId,
        kind: "analyze",
        library_asset_id: assetId,
        priority: JOB_PRIORITY.analyze - 10,
        payload: reservation.reservationId ? { [RESCORE_RESERVATION_KEY]: reservation.reservationId } : {},
      },
    ]);
  } catch (error) {
    await refundCreditReservation(reservation.reservationId, "re-score could not be queued");
    throw error;
  }
  if (queued === 0) {
    // One is already waiting for this file: it gives the new score, and nothing more is charged.
    await refundCreditReservation(reservation.reservationId, "re-score already queued");
    return { ok: true, queued: false, credits: 0, reason: "already_queued" };
  }
  return { ok: true, queued: true, credits: reservation.reservationId ? credits : 0, action, remaining: reservation.remaining };
}

export async function requestAudit(ownerId: string, assetId: string): Promise<boolean> {
  if (!(await ownsAsset(ownerId, assetId))) return false;
  await enqueueJobs([
    { owner_id: ownerId, kind: "audit", library_asset_id: assetId, priority: JOB_PRIORITY.analyze },
  ]);
  return true;
}

export type ListingRequest =
  | { ok: true; queued: true }
  | { ok: false; reason: "not_found" | "not_allowed"; error: string };

/**
 * "List on marketplace", asked for by a person or their agent. Private Vault
 * and private files are refused here, with the reason, rather than queued
 * and quietly skipped.
 */
export async function requestListing(ownerId: string, assetId: string): Promise<ListingRequest> {
  const [{ data }, account] = await Promise.all([
    supabaseAdmin
      .from("library_assets")
      .select(LIBRARY_ASSET_COLUMNS)
      .eq("id", assetId)
      .eq("owner_id", ownerId)
      .maybeSingle(),
    loadAgencyAccount(ownerId),
  ]);
  if (!data || !account) return { ok: false, reason: "not_found", error: "Asset not found." };

  const asset = data as unknown as LibraryAssetRow;
  const decision = decideAutoList(asset, {
    auto_list_enabled: true,
    auto_list_threshold: 0,
    vault_mode: account.vault_mode,
    manual: true,
  });
  if (decision.action !== "list") return { ok: false, reason: "not_allowed", error: decision.reason };

  await enqueueJobs([
    { owner_id: ownerId, kind: "auto_list", library_asset_id: assetId, payload: { manual: true }, priority: JOB_PRIORITY.auto_list - 10 },
  ]);
  return { ok: true, queued: true };
}

/**
 * Take listings off the marketplace. The listing itself is kept (hidden),
 * so listing again later shows it again rather than creating a second one.
 */
export async function unlistAssets(
  ownerId: string,
  assetIds: string[] | "all",
  note = "Unlisted. It's off the marketplace; list it again any time.",
): Promise<number> {
  if (assetIds !== "all" && assetIds.length === 0) return 0;
  const listed = () => {
    const query = supabaseAdmin
      .from("library_assets")
      .select("id, listed_asset_id")
      .eq("owner_id", ownerId)
      .eq("listing_status", "listed");
    return (assetIds === "all" ? query : query.in("id", assetIds)).limit(500);
  };

  let unlisted = 0;
  for (;;) {
    const { data, error } = await listed();
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (rows.length === 0) break;

    const listingIds = rows.map((row) => row.listed_asset_id).filter((id): id is string => Boolean(id));
    if (listingIds.length > 0) {
      const { error: hideError } = await supabaseAdmin
        .from("assets")
        .update({ is_public: false })
        .eq("owner_id", ownerId)
        .in("id", listingIds);
      if (hideError) throw new Error(`Could not hide the listings: ${hideError.message}`);
    }
    await supabaseAdmin
      .from("library_assets")
      .update({ listing_status: "unlisted", listing_note: note })
      .eq("owner_id", ownerId)
      .in("id", rows.map((row) => row.id));
    unlisted += rows.length;
    // The query keeps matching "listed" rows, so the next round gets the next 500.
    if (assetIds !== "all" || rows.length < 500) break;
  }
  return unlisted;
}

/** Mark files private (client work: never listed) or listable again. */
export async function setPrivacy(ownerId: string, assetIds: string[], isPrivate: boolean): Promise<number> {
  if (assetIds.length === 0) return 0;
  const { data, error } = await supabaseAdmin
    .from("library_assets")
    .update({ is_private: isPrivate })
    .eq("owner_id", ownerId)
    .in("id", assetIds)
    .select(LIBRARY_ASSET_COLUMNS);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as LibraryAssetRow[];

  if (isPrivate) {
    // Private means off the marketplace too, not only "don't list it again".
    await unlistAssets(
      ownerId,
      rows.filter((row) => row.listing_status === "listed").map((row) => row.id),
      "Marked private, so it was taken off the marketplace.",
    );
  } else {
    // Listable again: auto-list may now pick up the ones that qualify.
    for (const row of rows.filter((asset) => asset.status === "ready")) await routeToAutoList(row);
  }
  return rows.length;
}

const BACKLOG_PAGE = 500;

// Enough to cover a typical library at once; the daily sweep reaches the rest.
const REAUDIT_BATCH = 5000;

/** The delivery specs changed: queue an audit for every analyzed file, so the checks reflect them now. */
export async function queueReaudit(ownerId: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("status", "ready")
    .order("last_audited_at", { ascending: true, nullsFirst: true })
    .limit(REAUDIT_BATCH);
  if (!data || data.length === 0) return 0;
  return enqueueJobs(data.map((row) => ({ owner_id: ownerId, kind: "audit" as const, library_asset_id: row.id })));
}

/**
 * Auto-list was just turned on, or its threshold lowered: queue everything
 * already in the library that now qualifies, not only new files.
 */
export async function queueAutoListBacklog(ownerId: string): Promise<number> {
  const account = await loadAgencyAccount(ownerId);
  if (!account || !account.auto_list_enabled || account.vault_mode) return 0;

  let queued = 0;
  for (let offset = 0; ; offset += BACKLOG_PAGE) {
    const { data, error } = await supabaseAdmin
      .from("library_assets")
      .select("id, status, modality, score, usage_rights_flags, health, duplicate_of, listing_status, audit_acknowledged_at, is_private")
      .eq("owner_id", ownerId)
      .eq("status", "ready")
      .eq("is_private", false)
      .in("listing_status", ["not_listed", "failed"])
      .gte("score", account.auto_list_threshold)
      .order("id")
      .range(offset, offset + BACKLOG_PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<Parameters<typeof decideAutoList>[0] & { id: string }>;

    const jobs: NewJob[] = rows
      .filter((row) => decideAutoList(row, account).action === "list")
      .map((row) => ({ owner_id: ownerId, kind: "auto_list" as const, library_asset_id: row.id }));
    if (jobs.length > 0) queued += await enqueueJobs(jobs);
    if (rows.length < BACKLOG_PAGE) break;
  }
  return queued;
}

export async function acknowledgeAudit(ownerId: string, assetId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .update({ audit_acknowledged_at: new Date().toISOString() })
    .eq("id", assetId)
    .eq("owner_id", ownerId)
    .select(LIBRARY_ASSET_COLUMNS)
    .maybeSingle();
  if (!data) return false;

  // Accepted flags no longer hold the asset back from auto-listing.
  const asset = data as unknown as LibraryAssetRow;
  if (asset.status === "ready") await routeToAutoList(asset);
  return true;
}

export async function deleteLibraryAsset(ownerId: string, assetId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select("id, storage_path, original_storage_path, thumbnail_path")
    .eq("id", assetId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!data) return false;

  await supabaseAdmin.from("library_assets").delete().eq("id", assetId).eq("owner_id", ownerId);
  await removeObjects(
    [data.storage_path, data.original_storage_path, data.thumbnail_path].filter(
      (path): path is string => Boolean(path),
    ),
  );
  return true;
}

export interface NewImport {
  source: "upload" | "google_drive" | "dropbox" | "s3" | "figma";
  label?: string | null;
  /** Client work: every file from this import is private. */
  keepPrivate?: boolean;
  /** Applied to every file in the import. */
  clientName?: string | null;
  campaignName?: string | null;
  connectorId?: string | null;
  sourceConfig?: Record<string, unknown>;
}

/** A client or campaign name as typed: trimmed, single-spaced, capped; empty means none. */
export function cleanProjectName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\s+/g, " ").trim().slice(0, 80) || null;
}

/** Create an import. Connector imports start listing straight away; uploads wait for their files. */
export async function createImport(ownerId: string, input: NewImport) {
  if (input.source !== "upload") {
    const { data: connector } = await supabaseAdmin
      .from("library_connectors")
      .select("id, provider, status")
      .eq("id", input.connectorId ?? "")
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (!connector || connector.provider !== input.source) {
      throw new Error("Choose a connected storage account for this import.");
    }
    if (connector.status !== "active") {
      throw new Error("That storage connection needs to be reconnected first.");
    }
  }

  const { data, error } = await supabaseAdmin
    .from("library_imports")
    .insert({
      owner_id: ownerId,
      source: input.source,
      connector_id: input.source === "upload" ? null : input.connectorId,
      label: input.label?.trim() || null,
      keep_private: input.keepPrivate ?? false,
      client_name: cleanProjectName(input.clientName),
      campaign_name: cleanProjectName(input.campaignName),
      source_config: input.sourceConfig ?? {},
      status: input.source === "upload" ? "pending" : "processing",
    })
    .select("id, source, label, status, keep_private, created_at")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create the import.");

  if (input.source !== "upload") {
    await enqueueJobs([
      {
        owner_id: ownerId,
        import_id: data.id,
        kind: "connector_sync",
        payload: { connector_id: input.connectorId },
      },
    ]);
  }
  return data;
}

export interface UploadedFile {
  object_path: string;
  file_name: string;
  folder_path?: string | null;
  mime_type?: string | null;
}

/** The browser finished uploading these into the bucket — queue them for ingest. */
export async function registerUploads(ownerId: string, importId: string, files: UploadedFile[]) {
  const { data: importRow } = await supabaseAdmin
    .from("library_imports")
    .select("id, source, status")
    .eq("id", importId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!importRow || importRow.source !== "upload") throw new Error("Upload import not found.");

  const prefix = `${ownerId}/${importId}/`;
  const valid = files.filter(
    (file) => typeof file.object_path === "string" && file.object_path.startsWith(prefix) && !file.object_path.includes(".."),
  );
  if (valid.length === 0) return 0;

  await enqueueJobs(
    valid.map((file) => ({
      owner_id: ownerId,
      import_id: importId,
      kind: "ingest_upload" as const,
      payload: {
        object_path: file.object_path,
        file_name: String(file.file_name ?? "").slice(0, 300),
        folder_path: String(file.folder_path ?? "").slice(0, 500),
        mime_type: file.mime_type ?? null,
      },
    })),
  );

  await supabaseAdmin
    .from("library_imports")
    .update({ status: "processing", completed_at: null })
    .eq("id", importId)
    .in("status", ["pending", "processing", "completed", "completed_with_errors"]);
  return valid.length;
}

// ── Bulk actions ────────────────────────────────────────────────────────────

/**
 * Set the client and/or campaign on files by hand. A field left undefined is
 * unchanged; an empty one clears it. Returns how many files changed.
 */
export async function setClientCampaign(
  ownerId: string,
  assetIds: string[],
  values: { client?: unknown; campaign?: unknown },
): Promise<number> {
  const update: Record<string, string | null> = {};
  if (values.client !== undefined) update.client_name = cleanProjectName(values.client);
  if (values.campaign !== undefined) update.campaign_name = cleanProjectName(values.campaign);
  const ids = Array.from(new Set(assetIds)).slice(0, BULK_LIMIT);
  if (Object.keys(update).length === 0 || ids.length === 0) return 0;
  const { data, error } = await supabaseAdmin
    .from("library_assets")
    .update(update)
    .eq("owner_id", ownerId)
    .in("id", ids)
    .select("id");
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

export const BULK_ACTIONS = ["private", "listable", "reanalyze", "list", "unlist", "delete"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export const BULK_LIMIT = 500;

export interface BulkResult {
  action: BulkAction;
  /** How many of the chosen files it applied to. */
  done: number;
  /** Chosen files it didn't apply to, with why (at most a few reasons). */
  skipped: number;
  reasons: string[];
}

/** One action over many files, from the library's select mode or an agent. */
export async function bulkAction(ownerId: string, action: BulkAction, assetIds: string[]): Promise<BulkResult> {
  const ids = Array.from(new Set(assetIds)).slice(0, BULK_LIMIT);
  const result: BulkResult = { action, done: 0, skipped: 0, reasons: [] };
  const skip = (reason: string) => {
    result.skipped += 1;
    if (!result.reasons.includes(reason) && result.reasons.length < 3) result.reasons.push(reason);
  };

  switch (action) {
    case "private":
    case "listable":
      result.done = await setPrivacy(ownerId, ids, action === "private");
      result.skipped = ids.length - result.done;
      break;
    case "unlist":
      result.done = await unlistAssets(ownerId, ids);
      result.skipped = ids.length - result.done;
      if (result.skipped > 0) result.reasons.push("Only listed files can be unlisted.");
      break;
    case "list":
      for (const id of ids) {
        const outcome = await requestListing(ownerId, id);
        if (outcome.ok) result.done += 1;
        else skip(outcome.error);
      }
      break;
    case "reanalyze":
      for (const id of ids) {
        if (await requestAnalysis(ownerId, id)) result.done += 1;
        else skip("Asset not found.");
      }
      break;
    case "delete":
      for (const id of ids) {
        if (await deleteLibraryAsset(ownerId, id)) result.done += 1;
        else skip("Asset not found.");
      }
      break;
  }
  return result;
}

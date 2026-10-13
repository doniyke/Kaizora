// The agency library's read and action layer, shared by the web API and the
// MCP server so an enterprise's agents see exactly what its people see.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { enqueueJobs, JOB_PRIORITY } from "@/lib/agency/jobs";
import { LIBRARY_ASSET_COLUMNS, routeToAutoList, type LibraryAssetRow } from "@/lib/agency/analyze";
import { removeObjects, signedUrl, signedUrls } from "@/lib/agency/storage";

export const LIBRARY_LIST_COLUMNS =
  "id, title, file_name, modality, content_type, style_tags, subject_tags, folder_tags, usage_rights_flags, score, score_verdict, health, listing_status, listing_note, listed_asset_id, status, status_detail, thumbnail_path, size_bytes, width, height, duration_seconds, source, source_path, import_id, audit_acknowledged_at, created_at";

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
  sort?: "newest" | "score" | "name" | null;
  limit?: number | null;
  offset?: number | null;
}

const MODALITIES = new Set(["image", "video", "audio", "text", "document", "other"]);
const HEALTH = new Set(["unchecked", "ok", "repaired", "flagged"]);
const LISTING = new Set(["not_listed", "listed", "blocked", "failed"]);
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
  const [stats, imports, recentEvents] = await Promise.all([
    supabaseAdmin.rpc("agency_library_stats", { p_owner: ownerId }).then(({ data }) => data ?? {}),
    listImports(ownerId, 5),
    supabaseAdmin
      .from("library_audit_events")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
      .then(({ count }) => count ?? 0),
  ]);
  return { stats, imports, audit_events_last_7_days: recentEvents };
}

export async function listImports(ownerId: string, limit = 20) {
  const { data } = await supabaseAdmin
    .from("library_imports")
    .select("id, source, label, status, files_discovered, files_ingested, files_duplicate, files_skipped, files_failed, bytes_ingested, error, created_at, completed_at, connector_id, source_config")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100));
  return data ?? [];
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

export async function requestAudit(ownerId: string, assetId: string): Promise<boolean> {
  if (!(await ownsAsset(ownerId, assetId))) return false;
  await enqueueJobs([
    { owner_id: ownerId, kind: "audit", library_asset_id: assetId, priority: JOB_PRIORITY.analyze },
  ]);
  return true;
}

export async function requestListing(ownerId: string, assetId: string): Promise<boolean> {
  if (!(await ownsAsset(ownerId, assetId))) return false;
  await enqueueJobs([
    { owner_id: ownerId, kind: "auto_list", library_asset_id: assetId, payload: { manual: true } },
  ]);
  return true;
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
  source: "upload" | "google_drive" | "dropbox" | "s3";
  label?: string | null;
  connectorId?: string | null;
  sourceConfig?: Record<string, unknown>;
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
      source_config: input.sourceConfig ?? {},
      status: input.source === "upload" ? "pending" : "processing",
    })
    .select("id, source, label, status, created_at")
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

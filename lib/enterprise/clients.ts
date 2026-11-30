// The enterprise workspace by client and brand: the data behind /agency/clients and the client pages.
// Rules (names, brand kit, filing) are in clientRules.ts; every query here is scoped to the owner.

import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { EnterpriseError } from "@/lib/enterprise/errors";
import { removeObjects, signedUrl, signedUrls, uploadBuffer } from "@/lib/agency/storage";
import { listClientCampaigns, searchLibrary, type LibraryFilters } from "@/lib/agency/library";
import { cleanBrand } from "@/lib/campaigns/manage";
import { createCollection } from "@/lib/agency/collections";
import { createProject } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { DEFAULT_PROJECT_TITLE } from "@/lib/remix/versionLabel";
import {
  cleanBrandKit,
  cleanClientName,
  LOGO_SIZE,
  MAX_LOGO_BYTES,
  removalRefusal,
  sniffLogo,
  sortClients,
  workspaceCampaigns,
  type AssignKind,
  type AssignRequest,
} from "@/lib/enterprise/clientRules";

export class ClientError extends EnterpriseError {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BRAND_COLUMNS =
  "id, owner_id, name, website, industry, description, audience, voice, logo_path, colors, fonts, guidelines, created_at, updated_at";

export interface ClientRecord {
  id: string;
  owner_id: string;
  name: string;
  website: string | null;
  industry: string | null;
  description: string | null;
  audience: string | null;
  voice: string | null;
  logo_path: string | null;
  colors: string[];
  fonts: string[];
  guidelines: string | null;
  created_at: string;
  updated_at: string;
}

interface ClientCounts {
  client_name: string;
  files: number;
  scored: number;
  avg_score: number | null;
  ready: number;
  close: number;
  not_yet: number;
  rights_flagged: number;
  health_flagged: number;
  listed: number;
  private_files: number;
  projects: number;
  decisions: number;
  links: number;
  last_activity: string | null;
}

const ZERO_COUNTS: Omit<ClientCounts, "client_name"> = {
  files: 0,
  scored: 0,
  avg_score: null,
  ready: 0,
  close: 0,
  not_yet: 0,
  rights_flagged: 0,
  health_flagged: 0,
  listed: 0,
  private_files: 0,
  projects: 0,
  decisions: 0,
  links: 0,
  last_activity: null,
};

/** Campaigns that are still running (the rest are completed or cancelled). */
const CLOSED_CAMPAIGN = new Set(["completed", "cancelled"]);

async function clientCounts(ownerId: string): Promise<Map<string, ClientCounts>> {
  const { data, error } = await supabaseAdmin.rpc("enterprise_client_counts", { p_owner: ownerId });
  if (error) throw new Error(error.message);
  const byName = new Map<string, ClientCounts>();
  for (const row of (data ?? []) as ClientCounts[]) {
    byName.set(row.client_name, {
      ...row,
      files: Number(row.files),
      scored: Number(row.scored),
      ready: Number(row.ready),
      close: Number(row.close),
      not_yet: Number(row.not_yet),
      rights_flagged: Number(row.rights_flagged),
      health_flagged: Number(row.health_flagged),
      listed: Number(row.listed),
      private_files: Number(row.private_files),
      projects: Number(row.projects),
      decisions: Number(row.decisions),
      links: Number(row.links),
    });
  }
  return byName;
}

/** Live API keys limited to each client (a client a key is limited to can't be removed). */
async function keysLimitedByClient(ownerId: string): Promise<Map<string, number>> {
  const { data } = await supabaseAdmin
    .from("enterprise_api_keys")
    .select("client_names")
    .eq("owner_id", ownerId)
    .is("revoked_at", null)
    .not("client_names", "is", null);
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ client_names: string[] | null }>) {
    for (const name of row.client_names ?? []) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** Every client of the account, with its totals. Client names already in use get a record first. */
export async function listClients(ownerId: string) {
  const { error: syncError } = await supabaseAdmin.rpc("enterprise_sync_clients", { p_owner: ownerId });
  if (syncError) console.warn("[enterprise] client sync failed (run 20261129_enterprise_workspace.sql)", syncError.message);

  const [{ data: brands, error }, counts, { data: campaigns }, keys] = await Promise.all([
    supabaseAdmin.from("campaign_brands").select(BRAND_COLUMNS).eq("owner_id", ownerId).order("created_at"),
    clientCounts(ownerId),
    supabaseAdmin.from("campaigns").select("brand_id, status, updated_at").eq("owner_id", ownerId).not("brand_id", "is", null),
    keysLimitedByClient(ownerId),
  ]);
  if (error) throw new Error(error.message);

  // One client per name: a second record of the same name (made before names were unique) is folded in.
  const records = new Map<string, ClientRecord>();
  const nameOfBrand = new Map<string, string>();
  for (const brand of (brands ?? []) as ClientRecord[]) {
    nameOfBrand.set(brand.id, brand.name);
    if (!records.has(brand.name)) records.set(brand.name, brand);
  }

  const campaignStats = new Map<string, { total: number; active: number; last: string | null }>();
  for (const row of (campaigns ?? []) as Array<{ brand_id: string; status: string; updated_at: string }>) {
    const name = nameOfBrand.get(row.brand_id);
    if (!name) continue;
    const stat = campaignStats.get(name) ?? { total: 0, active: 0, last: null };
    stat.total += 1;
    if (!CLOSED_CAMPAIGN.has(row.status)) stat.active += 1;
    if (!stat.last || row.updated_at > stat.last) stat.last = row.updated_at;
    campaignStats.set(name, stat);
  }

  const logos = await signedUrls([...records.values()].map((r) => r.logo_path ?? "").filter(Boolean));

  const rows = [...records.values()].map((brand) => {
    const count = counts.get(brand.name) ?? { client_name: brand.name, ...ZERO_COUNTS };
    const campaign = campaignStats.get(brand.name) ?? { total: 0, active: 0, last: null };
    const last = [count.last_activity, campaign.last].filter((v): v is string => Boolean(v)).sort().at(-1) ?? null;
    return {
      id: brand.id,
      name: brand.name,
      industry: brand.industry,
      website: brand.website,
      logo_url: brand.logo_path ? logos.get(brand.logo_path) ?? null : null,
      colors: brand.colors ?? [],
      fonts: brand.fonts ?? [],
      files: count.files,
      scored: count.scored,
      avg_score: count.avg_score,
      ready: count.ready,
      rights_flagged: count.rights_flagged,
      projects: count.projects,
      decisions: count.decisions,
      links: count.links,
      campaigns: campaign.total,
      active_campaigns: campaign.active,
      limited_keys: keys.get(brand.name) ?? 0,
      last_activity: last,
      created_at: brand.created_at,
    };
  });
  return sortClients(rows);
}

export async function getClientRecord(ownerId: string, clientId: string): Promise<ClientRecord | null> {
  if (!UUID.test(clientId)) return null;
  const { data } = await supabaseAdmin
    .from("campaign_brands")
    .select(BRAND_COLUMNS)
    .eq("id", clientId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return (data as ClientRecord | null) ?? null;
}

async function requireClient(ownerId: string, clientId: string): Promise<ClientRecord> {
  const client = await getClientRecord(ownerId, clientId);
  if (!client) throw new ClientError(404, "Client not found.");
  return client;
}

/** The ids of every record with this client's name (normally one). */
async function recordIds(ownerId: string, name: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from("campaign_brands").select("id").eq("owner_id", ownerId).eq("name", name);
  return (data ?? []).map((row) => row.id as string);
}

/** One client's workspace: its brand, totals, campaigns, and the latest of everything filed under it. */
export async function clientWorkspace(ownerId: string, clientId: string, options: { campaign?: string | null } = {}) {
  const client = await getClientRecord(ownerId, clientId);
  if (!client) return null;
  const name = client.name;
  const campaign = cleanClientName(options.campaign);
  const ids = await recordIds(ownerId, name);

  const fileFilters: LibraryFilters = { client: name, campaign, limit: 12, sort: "newest" };
  let projectQuery = supabaseAdmin
    .from("remix_projects")
    .select("id, title, campaign_name, created_at, updated_at")
    .eq("owner_id", ownerId)
    .eq("client_name", name)
    .order("updated_at", { ascending: false })
    .limit(24);
  if (campaign) projectQuery = projectQuery.eq("campaign_name", campaign);
  let campaignQuery = supabaseAdmin
    .from("campaigns")
    .select("id, name, status, goal, budget_cents, currency, due_date, created_at, updated_at")
    .eq("owner_id", ownerId)
    .in("brand_id", ids)
    .order("updated_at", { ascending: false })
    .limit(50);
  if (campaign) campaignQuery = campaignQuery.eq("name", campaign);

  const [counts, library, files, { data: projects }, { data: allProjectCampaigns }, { data: campaigns }, { data: allCampaignNames }, { data: decisions }, { data: collections }, keys, logoUrl] =
    await Promise.all([
      clientCounts(ownerId),
      listClientCampaigns(ownerId),
      searchLibrary(ownerId, fileFilters),
      projectQuery,
      supabaseAdmin.from("remix_projects").select("campaign_name").eq("owner_id", ownerId).eq("client_name", name).not("campaign_name", "is", null).limit(1000),
      campaignQuery,
      supabaseAdmin.from("campaigns").select("name").eq("owner_id", ownerId).in("brand_id", ids).limit(500),
      supabaseAdmin
        .from("decision_layer_evaluations")
        .select("id, media_type, content_name, decision, headline, readiness_score, top_pain_point, created_at")
        .eq("user_id", ownerId)
        .eq("client_name", name)
        .order("created_at", { ascending: false })
        .limit(20),
      supabaseAdmin
        .from("library_collections")
        .select("id, name, description, updated_at")
        .eq("owner_id", ownerId)
        .eq("client_name", name)
        .order("updated_at", { ascending: false })
        .limit(50),
      keysLimitedByClient(ownerId),
      client.logo_path ? signedUrl(client.logo_path, 3600).catch(() => null) : Promise.resolve(null),
    ]);

  const projectRows = (projects ?? []) as Array<{ id: string; title: string; campaign_name: string | null; created_at: string; updated_at: string }>;
  const previews = await projectPreviews(ownerId, projectRows.map((p) => p.id));
  const links = await collectionLinks(ownerId, ((collections ?? []) as Array<{ id: string }>).map((c) => c.id));

  const libraryCampaigns = library.find((row) => row.client === name)?.campaigns ?? [];
  const totals = counts.get(name) ?? { client_name: name, ...ZERO_COUNTS };
  const campaignRows = (campaigns ?? []) as Array<{ id: string; name: string; status: string }>;

  return {
    client: { ...client, logo_url: logoUrl },
    campaign,
    campaigns: workspaceCampaigns(
      libraryCampaigns,
      (allProjectCampaigns ?? []) as Array<{ campaign_name: string | null }>,
      (allCampaignNames ?? []) as Array<{ name: string }>,
    ),
    totals: {
      ...totals,
      unscored: Math.max(0, totals.files - totals.scored),
      campaigns: ((allCampaignNames ?? []) as unknown[]).length,
      active_campaigns: campaignRows.filter((c) => !CLOSED_CAMPAIGN.has(c.status)).length,
    },
    files: files.assets,
    files_total: files.total,
    projects: projectRows.map((p) => ({ ...p, versions: previews.get(p.id)?.versions ?? 0, latest: previews.get(p.id)?.latest ?? null })),
    campaigns_run: campaigns ?? [],
    decisions: decisions ?? [],
    links: ((collections ?? []) as Array<{ id: string; name: string; description: string | null; updated_at: string }>).map((c) => ({
      ...c,
      ...(links.get(c.id) ?? { items: 0, active_links: 0, protected_links: 0, views: 0 }),
    })),
    limited_keys: keys.get(name) ?? 0,
  };
}

/** Each project's version count and newest result, with a short-lived preview URL. */
async function projectPreviews(ownerId: string, projectIds: string[]) {
  const out = new Map<string, { versions: number; latest: { media_type: string; preview_url: string | null } | null }>();
  if (projectIds.length === 0) return out;
  const { data } = await supabaseAdmin
    .from("remix_versions")
    .select("project_id, media_type, output_path, created_at")
    .eq("owner_id", ownerId)
    .in("project_id", projectIds)
    .order("created_at", { ascending: false })
    .limit(2000);
  const newest = new Map<string, { media_type: string; output_path: string }>();
  for (const v of (data ?? []) as Array<{ project_id: string; media_type: string; output_path: string }>) {
    const entry = out.get(v.project_id) ?? { versions: 0, latest: null };
    entry.versions += 1;
    out.set(v.project_id, entry);
    if (!newest.has(v.project_id)) newest.set(v.project_id, v);
  }
  await Promise.all(
    [...newest.entries()].map(async ([projectId, v]) => {
      const entry = out.get(projectId)!;
      entry.latest = { media_type: v.media_type, preview_url: await storageFileUrl(REMIX_OUTPUTS_BUCKET, v.output_path).catch(() => null) };
    }),
  );
  return out;
}

/** Per collection: how many files, how many live links, how many of those need a password, total views. */
async function collectionLinks(ownerId: string, collectionIds: string[]) {
  const out = new Map<string, { items: number; active_links: number; protected_links: number; views: number }>();
  if (collectionIds.length === 0) return out;
  const [{ data: items }, { data: links }] = await Promise.all([
    supabaseAdmin.from("library_collection_items").select("collection_id").eq("owner_id", ownerId).in("collection_id", collectionIds).limit(10_000),
    supabaseAdmin
      .from("library_share_links")
      .select("collection_id, password_hash, expires_at, revoked_at, view_count")
      .eq("owner_id", ownerId)
      .in("collection_id", collectionIds),
  ]);
  const entry = (id: string) => {
    let row = out.get(id);
    if (!row) {
      row = { items: 0, active_links: 0, protected_links: 0, views: 0 };
      out.set(id, row);
    }
    return row;
  };
  for (const item of (items ?? []) as Array<{ collection_id: string }>) entry(item.collection_id).items += 1;
  const now = Date.now();
  for (const link of (links ?? []) as Array<{ collection_id: string; password_hash: string | null; expires_at: string | null; revoked_at: string | null; view_count: number }>) {
    const row = entry(link.collection_id);
    row.views += link.view_count ?? 0;
    const live = !link.revoked_at && (!link.expires_at || Date.parse(link.expires_at) > now);
    if (!live) continue;
    row.active_links += 1;
    if (link.password_hash) row.protected_links += 1;
  }
  return out;
}

// ── Creating and changing clients ───────────────────────────────────────────

const PROFILE_FIELDS = ["website", "industry", "description", "audience", "voice"] as const;

async function nameTaken(ownerId: string, name: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("campaign_brands").select("id").eq("owner_id", ownerId).eq("name", name).limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** { name, website?, industry?, description?, audience?, voice?, colors?, fonts?, guidelines? } */
export async function createClient(ownerId: string, input: Record<string, unknown>): Promise<ClientRecord> {
  const name = cleanClientName(input.name);
  if (!name) throw new ClientError(400, "Give the client a name.");
  const profile = cleanBrand({ ...input, name });
  const kit = cleanBrandKit(input);
  if (!kit.ok) throw new ClientError(400, kit.error);
  const taken = await nameTaken(ownerId, name);
  if (taken) throw new ClientError(409, `A client called "${name}" already exists.`, "NAME_TAKEN");

  const { data, error } = await supabaseAdmin
    .from("campaign_brands")
    .insert({ owner_id: ownerId, ...profile, name, ...kit.kit })
    .select(BRAND_COLUMNS)
    .single();
  if (error?.code === "23505") throw new ClientError(409, `A client called "${name}" already exists.`, "NAME_TAKEN");
  if (error || !data) throw new Error(error?.message ?? "Could not create the client.");
  return data as ClientRecord;
}

/**
 * Change a client's profile and brand kit; `name` renames it everywhere. Renaming to another client's
 * name needs `merge: true`, and then this client's files, projects, runs, links, campaigns and key
 * limits move to that one and this record goes.
 */
export async function updateClient(ownerId: string, clientId: string, input: Record<string, unknown>) {
  const client = await requireClient(ownerId, clientId);

  const kit = cleanBrandKit(input);
  if (!kit.ok) throw new ClientError(400, kit.error);
  // A new name is checked before anything is saved, so a refused rename changes nothing.
  const newName = input.name === undefined ? client.name : cleanClientName(input.name);
  if (!newName) throw new ClientError(400, "Give the client a name.");
  const target = newName === client.name ? null : await nameTaken(ownerId, newName);
  if (target && input.merge !== true) {
    throw new ClientError(409, `A client called "${newName}" already exists. Merge "${client.name}" into it?`, "NAME_TAKEN");
  }
  const cleaned = cleanBrand({ ...client, ...input, name: client.name }) ?? {};
  const profile: Record<string, string | null> = {};
  for (const field of PROFILE_FIELDS) {
    if (input[field] !== undefined) profile[field] = (cleaned as Record<string, string | null>)[field] ?? null;
  }
  if (Object.keys(profile).length || Object.keys(kit.kit).length) {
    const { error } = await supabaseAdmin
      .from("campaign_brands")
      .update({ ...profile, ...kit.kit })
      .eq("owner_id", ownerId)
      .eq("name", client.name);
    if (error) throw new Error(error.message);
  }

  if (newName === client.name) return { id: client.id, result: "updated" as const };
  const { data, error } = await supabaseAdmin.rpc("enterprise_rename_client", { p_owner: ownerId, p_from: client.name, p_to: newName });
  if (error) throw new Error(error.message);
  if (data === "merged") {
    if (client.logo_path) await removeObjects([client.logo_path]).catch(() => undefined);
    return { id: target!, result: "merged" as const };
  }
  return { id: client.id, result: "renamed" as const };
}

/** Remove a client. What was filed under it stays, filed under no client. */
export async function removeClient(ownerId: string, clientId: string): Promise<void> {
  const client = await requireClient(ownerId, clientId);
  const { error } = await supabaseAdmin.rpc("enterprise_remove_client", { p_owner: ownerId, p_name: client.name });
  if (error) {
    const refusal = removalRefusal(error.message);
    if (refusal) throw new ClientError(409, refusal, "REFUSED");
    throw new Error(error.message);
  }
  if (client.logo_path) await removeObjects([client.logo_path]).catch(() => undefined);
}

/** A new logo: checked by its bytes, re-encoded as a PNG (no metadata, nothing but pixels). */
export async function setClientLogo(ownerId: string, clientId: string, bytes: Buffer): Promise<string | null> {
  const client = await requireClient(ownerId, clientId);
  if (bytes.length > MAX_LOGO_BYTES) throw new ClientError(413, "The logo can be up to 2 MB.");
  if (!sniffLogo(bytes)) throw new ClientError(415, "Use a PNG, JPEG or WebP logo.");
  const png = await sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(LOGO_SIZE, LOGO_SIZE, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer()
    .catch(() => {
      throw new ClientError(415, "That logo couldn't be read. Try another PNG, JPEG or WebP file.");
    });
  const path = `${ownerId}/brand-kit/${client.id}/logo-${randomBytes(6).toString("hex")}.png`;
  await uploadBuffer(path, png, "image/png");
  const { error } = await supabaseAdmin.from("campaign_brands").update({ logo_path: path }).eq("id", client.id).eq("owner_id", ownerId);
  if (error) {
    await removeObjects([path]).catch(() => undefined);
    throw new Error(error.message);
  }
  if (client.logo_path) await removeObjects([client.logo_path]).catch(() => undefined);
  return signedUrl(path, 3600).catch(() => null);
}

export async function removeClientLogo(ownerId: string, clientId: string): Promise<void> {
  const client = await requireClient(ownerId, clientId);
  if (!client.logo_path) return;
  await supabaseAdmin.from("campaign_brands").update({ logo_path: null }).eq("id", client.id).eq("owner_id", ownerId);
  await removeObjects([client.logo_path]).catch(() => undefined);
}

// ── Filing work under a client ──────────────────────────────────────────────

const FILED: Record<AssignKind, { table: string; owner: string; campaign?: string }> = {
  files: { table: "library_assets", owner: "owner_id", campaign: "campaign_name" },
  projects: { table: "remix_projects", owner: "owner_id", campaign: "campaign_name" },
  decisions: { table: "decision_layer_evaluations", owner: "user_id" },
  links: { table: "library_collections", owner: "owner_id" },
};

/**
 * File the account's own items under this client (or take them out of it). Only rows the owner has are
 * touched; taking out only touches rows filed under this client. Returns how many changed.
 */
export async function fileUnderClient(ownerId: string, clientId: string, request: Extract<AssignRequest, { ok: true }>, remove = false): Promise<number> {
  const client = await requireClient(ownerId, clientId);
  const target = FILED[request.kind];
  const update: Record<string, string | null> = { client_name: remove ? null : client.name };
  if (!remove && target.campaign && request.campaign !== undefined) update[target.campaign] = request.campaign;
  let query = supabaseAdmin.from(target.table).update(update).eq(target.owner, ownerId).in("id", request.ids);
  if (remove) query = query.eq("client_name", client.name);
  const { data, error } = await query.select("id");
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

/** Items filed under no client yet, for the workspace's "Add" pickers (newest first). */
export async function unfiledItems(ownerId: string, kind: AssignKind) {
  // Library files with no client yet, newest first, with their thumbnails (Add files on a client's page).
  if (kind === "files") {
    const { data } = await supabaseAdmin
      .from("library_assets")
      .select("id, title, file_name, modality, score, thumbnail_path, created_at")
      .eq("owner_id", ownerId)
      .is("client_name", null)
      .order("created_at", { ascending: false })
      .limit(120);
    const rows = (data ?? []) as Array<{ id: string; title: string | null; file_name: string | null; modality: string; score: number | null; thumbnail_path: string | null; created_at: string }>;
    const thumbs = await signedUrls(rows.map((r) => r.thumbnail_path ?? "").filter(Boolean));
    return rows.map((r) => ({
      id: r.id,
      title: r.title || r.file_name || "File",
      at: r.created_at,
      detail: `${r.modality}${r.score != null ? ` · ${r.score}/100` : ""}`,
      preview: r.thumbnail_path ? { media_type: "image", preview_url: thumbs.get(r.thumbnail_path) ?? null } : null,
    }));
  }
  if (kind === "projects") {
    const { data } = await supabaseAdmin
      .from("remix_projects")
      .select("id, title, updated_at")
      .eq("owner_id", ownerId)
      .is("client_name", null)
      .order("updated_at", { ascending: false })
      .limit(60);
    const rows = (data ?? []) as Array<{ id: string; title: string; updated_at: string }>;
    const previews = await projectPreviews(ownerId, rows.map((r) => r.id));
    // Each "New project" visit makes an empty draft: only work that has a result or a name of its own.
    return rows
      .filter((r) => (previews.get(r.id)?.versions ?? 0) > 0 || (r.title && r.title !== DEFAULT_PROJECT_TITLE))
      .slice(0, 30)
      .map((r) => ({ id: r.id, title: r.title, at: r.updated_at, detail: `${previews.get(r.id)?.versions ?? 0} results`, preview: previews.get(r.id)?.latest ?? null }));
  }
  if (kind === "decisions") {
    const { data } = await supabaseAdmin
      .from("decision_layer_evaluations")
      .select("id, content_name, media_type, readiness_score, decision, created_at")
      .eq("user_id", ownerId)
      .is("client_name", null)
      .order("created_at", { ascending: false })
      .limit(30);
    return ((data ?? []) as Array<{ id: string; content_name: string; media_type: string; readiness_score: number | null; decision: string | null; created_at: string }>).map((r) => ({
      id: r.id,
      title: r.content_name,
      at: r.created_at,
      detail: `${r.media_type}${r.readiness_score != null ? ` · ${r.readiness_score}/100` : ""}`,
      preview: null,
    }));
  }
  const { data } = await supabaseAdmin
    .from("library_collections")
    .select("id, name, updated_at")
    .eq("owner_id", ownerId)
    .is("client_name", null)
    .order("updated_at", { ascending: false })
    .limit(50);
  return ((data ?? []) as Array<{ id: string; name: string; updated_at: string }>).map((r) => ({ id: r.id, title: r.name, at: r.updated_at, detail: "Client link collection", preview: null }));
}

/** A new Remix Studio project already filed under the client (and campaign). */
export async function createClientProject(ownerId: string, clientId: string, input: { title?: unknown; campaign?: unknown }) {
  const client = await requireClient(ownerId, clientId);
  const campaign = cleanClientName(input.campaign);
  const title = typeof input.title === "string" && input.title.trim() ? input.title : `${client.name}${campaign ? ` · ${campaign}` : ""}`;
  const { project } = await createProject(ownerId, { source: "upload", title, clientName: client.name });
  if (campaign) {
    await supabaseAdmin.from("remix_projects").update({ campaign_name: campaign }).eq("id", project.id).eq("owner_id", ownerId);
  }
  return { id: project.id as string };
}

/** A new client-link collection for the client; files and links are added on its page. */
export async function createClientCollection(ownerId: string, clientId: string, input: { name?: unknown }) {
  const client = await requireClient(ownerId, clientId);
  const name = typeof input.name === "string" && input.name.trim() ? input.name : `${client.name} review`;
  const collection = await createCollection(ownerId, { name, clientName: client.name });
  return { id: collection.id as string };
}

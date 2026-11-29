// Collections and private client links.
//
// An agency gathers library files into a collection ("Acme spring
// campaign") and sends the client a private link to it: no Kaizora account,
// nothing on the marketplace, optionally a password, an expiry and
// downloads. Each link can be revoked on its own, and every view and
// download is logged for the agency.

import { createHmac } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { appBaseUrl } from "@/lib/agency/connectors/types";
import { decryptSecret, derivedSigningKey, encryptSecret } from "@/lib/agency/secrets";
import {
  createAttemptLimiter,
  expiryFromDays,
  generateShareToken,
  hashSharePassword,
  hashShareToken,
  looksLikeShareToken,
  shareLinkState,
  verifySharePassword,
} from "@/lib/agency/shareLinks";
import { LIBRARY_BUCKET, signedUrl, signedUrls } from "@/lib/agency/storage";

export const COLLECTION_ITEM_LIMIT = 1000;
const PREVIEW_TTL_SECONDS = 3600;
const BROWSER_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const DOWNLOAD_TTL_SECONDS = 300;

const ITEM_ASSET_COLUMNS =
  "id, title, file_name, modality, thumbnail_path, storage_path, storage_bucket, mime_type, size_bytes, width, height, duration_seconds, score, is_private, listing_status, status";

interface ItemAsset {
  id: string;
  title: string | null;
  file_name: string;
  modality: string;
  thumbnail_path: string | null;
  storage_path: string;
  storage_bucket: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  score: number | null;
  is_private: boolean;
  listing_status: string;
  status: string;
}

interface ShareLinkRow {
  id: string;
  owner_id: string;
  collection_id: string;
  label: string;
  token_hash: string;
  token_encrypted: string;
  password_hash: string | null;
  allow_download: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
  /** The client may comment and approve on the link (20261130). */
  allow_feedback?: boolean;
  /** The approval the client decides on through this link (20261130). */
  approval_id?: string | null;
}

// "*" so links keep working before 20261130 adds allow_feedback and approval_id.
const LINK_COLUMNS = "*";

export function shareUrl(token: string): string {
  return `${appBaseUrl()}/share/${token}`;
}

/** The link's URL from its stored (encrypted) token; null if it can't be read any more. */
export function shareUrlFor(tokenEncrypted: string): string | null {
  try {
    return shareUrl(decryptSecret(tokenEncrypted));
  } catch {
    return null;
  }
}

/** What the agency sees about a link: never the hashes. */
function publicLink(row: ShareLinkRow) {
  let url: string | null = null;
  try {
    url = shareUrl(decryptSecret(row.token_encrypted));
  } catch {
    // KAIZORA_SECRETS_KEY changed: the link still works, but can't be shown again.
  }
  return {
    id: row.id,
    collection_id: row.collection_id,
    label: row.label,
    url,
    has_password: Boolean(row.password_hash),
    allow_download: row.allow_download,
    allow_feedback: Boolean(row.allow_feedback),
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    state: shareLinkState(row),
    view_count: row.view_count,
    last_viewed_at: row.last_viewed_at,
    created_at: row.created_at,
  };
}

// ── Collections ─────────────────────────────────────────────────────────────

export async function listCollections(ownerId: string) {
  const { data: collections } = await supabaseAdmin
    .from("library_collections")
    .select("id, name, description, created_at, updated_at")
    .eq("owner_id", ownerId)
    .order("updated_at", { ascending: false })
    .limit(200);
  const rows = collections ?? [];
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);

  const [{ data: items }, { data: links }] = await Promise.all([
    supabaseAdmin
      .from("library_collection_items")
      .select("collection_id, position, library_assets(thumbnail_path)")
      .in("collection_id", ids)
      .order("position", { ascending: true })
      .limit(20_000),
    supabaseAdmin
      .from("library_share_links")
      .select("collection_id, expires_at, revoked_at, view_count")
      .in("collection_id", ids),
  ]);

  const counts = new Map<string, number>();
  const covers = new Map<string, string[]>();
  for (const item of (items ?? []) as unknown as Array<{
    collection_id: string;
    library_assets: { thumbnail_path: string | null } | null;
  }>) {
    counts.set(item.collection_id, (counts.get(item.collection_id) ?? 0) + 1);
    const thumb = item.library_assets?.thumbnail_path;
    const cover = covers.get(item.collection_id) ?? [];
    if (thumb && cover.length < 4) covers.set(item.collection_id, [...cover, thumb]);
  }
  const thumbnails = await signedUrls(Array.from(covers.values()).flat());

  const linkStats = new Map<string, { active: number; views: number }>();
  for (const link of links ?? []) {
    const stat = linkStats.get(link.collection_id) ?? { active: 0, views: 0 };
    if (shareLinkState(link) === "active") stat.active += 1;
    stat.views += Number(link.view_count ?? 0);
    linkStats.set(link.collection_id, stat);
  }

  return rows.map((row) => ({
    ...row,
    item_count: counts.get(row.id) ?? 0,
    cover_urls: (covers.get(row.id) ?? []).map((path) => thumbnails.get(path)).filter(Boolean),
    active_links: linkStats.get(row.id)?.active ?? 0,
    total_views: linkStats.get(row.id)?.views ?? 0,
  }));
}

export async function createCollection(
  ownerId: string,
  input: { name: string; description?: string | null; assetIds?: string[]; clientName?: string | null },
) {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error("Give the collection a name.");
  const { data, error } = await supabaseAdmin
    .from("library_collections")
    .insert({
      owner_id: ownerId,
      name,
      description: input.description?.trim().slice(0, 1000) || null,
      // The enterprise client the links are for (20261129); only sent when set.
      ...(input.clientName ? { client_name: input.clientName } : {}),
    })
    .select("id, name, description, created_at, updated_at")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create the collection.");
  if (input.assetIds?.length) await addToCollection(ownerId, data.id, input.assetIds);
  return data;
}

async function ownsCollection(ownerId: string, collectionId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_collections")
    .select("id")
    .eq("id", collectionId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return Boolean(data);
}

export async function getCollection(ownerId: string, collectionId: string) {
  const { data: collection } = await supabaseAdmin
    .from("library_collections")
    .select("id, name, description, created_at, updated_at")
    .eq("id", collectionId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!collection) return null;

  const [items, { data: links }] = await Promise.all([
    collectionAssets(collectionId),
    supabaseAdmin
      .from("library_share_links")
      .select(LINK_COLUMNS)
      .eq("collection_id", collectionId)
      .order("created_at", { ascending: false }),
  ]);
  const linkRows = (links ?? []) as ShareLinkRow[];

  const { data: events } = linkRows.length
    ? await supabaseAdmin
        .from("library_share_events")
        .select("id, link_id, event, library_asset_id, created_at, ip_hash")
        .in("link_id", linkRows.map((link) => link.id))
        .order("created_at", { ascending: false })
        .limit(50)
    : { data: [] };

  // What clients said on links that take feedback (20261130; none before it is run).
  const { data: feedback } = linkRows.length
    ? await supabaseAdmin
        .from("library_share_feedback")
        .select("id, link_id, library_asset_id, kind, name, email, body, created_at")
        .in("link_id", linkRows.map((link) => link.id))
        .order("created_at", { ascending: false })
        .limit(200)
    : { data: [] };

  const thumbnails = await signedUrls(items.map((item) => item.thumbnail_path ?? "").filter(Boolean));
  const labels = new Map(linkRows.map((link) => [link.id, link.label]));
  const names = new Map(items.map((item) => [item.id, item.title || item.file_name]));

  return {
    collection,
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      file_name: item.file_name,
      modality: item.modality,
      score: item.score,
      is_private: item.is_private,
      listing_status: item.listing_status,
      status: item.status,
      thumbnail_url: item.thumbnail_path ? thumbnails.get(item.thumbnail_path) ?? null : null,
    })),
    links: linkRows.map(publicLink),
    events: (events ?? []).map((event) => ({
      id: event.id,
      event: event.event,
      link_label: labels.get(event.link_id) ?? null,
      asset_name: event.library_asset_id ? names.get(event.library_asset_id) ?? null : null,
      // Not the IP: a short keyed hash, so "the same visitor" is visible.
      visitor: event.ip_hash ? String(event.ip_hash).slice(0, 6) : null,
      created_at: event.created_at,
    })),
    feedback: ((feedback ?? []) as Array<{ id: string; link_id: string; library_asset_id: string | null; kind: string; name: string; email: string | null; body: string | null; created_at: string }>).map((row) => ({
      ...row,
      link_label: labels.get(row.link_id) ?? null,
      asset_name: row.library_asset_id ? names.get(row.library_asset_id) ?? null : null,
    })),
  };
}

async function collectionAssets(collectionId: string): Promise<ItemAsset[]> {
  const { data } = await supabaseAdmin
    .from("library_collection_items")
    .select(`position, library_assets(${ITEM_ASSET_COLUMNS})`)
    .eq("collection_id", collectionId)
    .order("position", { ascending: true })
    .order("added_at", { ascending: true })
    .limit(COLLECTION_ITEM_LIMIT);
  return ((data ?? []) as unknown as Array<{ library_assets: ItemAsset | null }>)
    .map((row) => row.library_assets)
    .filter((asset): asset is ItemAsset => Boolean(asset));
}

export async function updateCollection(
  ownerId: string,
  collectionId: string,
  input: { name?: string; description?: string | null },
) {
  const updates: Record<string, unknown> = {};
  if (typeof input.name === "string") {
    const name = input.name.trim().slice(0, 120);
    if (!name) throw new Error("Give the collection a name.");
    updates.name = name;
  }
  if (input.description !== undefined) updates.description = input.description?.trim().slice(0, 1000) || null;
  if (Object.keys(updates).length === 0) return ownsCollection(ownerId, collectionId);
  const { data } = await supabaseAdmin
    .from("library_collections")
    .update(updates)
    .eq("id", collectionId)
    .eq("owner_id", ownerId)
    .select("id")
    .maybeSingle();
  return Boolean(data);
}

/** Deleting a collection also kills every link to it. The files stay in the library. */
export async function deleteCollection(ownerId: string, collectionId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_collections")
    .delete()
    .eq("id", collectionId)
    .eq("owner_id", ownerId)
    .select("id")
    .maybeSingle();
  return Boolean(data);
}

export async function addToCollection(ownerId: string, collectionId: string, assetIds: string[]): Promise<number> {
  if (!(await ownsCollection(ownerId, collectionId))) throw new Error("Collection not found.");
  const ids = Array.from(new Set(assetIds)).slice(0, COLLECTION_ITEM_LIMIT);
  if (ids.length === 0) return 0;

  const [{ data: owned }, { data: last }, { count }] = await Promise.all([
    supabaseAdmin.from("library_assets").select("id").eq("owner_id", ownerId).in("id", ids),
    supabaseAdmin
      .from("library_collection_items")
      .select("position")
      .eq("collection_id", collectionId)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("library_collection_items")
      .select("library_asset_id", { count: "exact", head: true })
      .eq("collection_id", collectionId),
  ]);
  const ownedIds = new Set((owned ?? []).map((row) => row.id));
  const room = COLLECTION_ITEM_LIMIT - (count ?? 0);
  if (room <= 0) throw new Error(`A collection holds up to ${COLLECTION_ITEM_LIMIT.toLocaleString("en-US")} files.`);

  const start = Number(last?.position ?? 0) + 1;
  const rows = ids
    .filter((id) => ownedIds.has(id))
    .slice(0, room)
    .map((id, index) => ({
      collection_id: collectionId,
      library_asset_id: id,
      owner_id: ownerId,
      position: start + index,
    }));
  if (rows.length === 0) return 0;

  const { error } = await supabaseAdmin
    .from("library_collection_items")
    .upsert(rows, { onConflict: "collection_id,library_asset_id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  await supabaseAdmin.from("library_collections").update({ updated_at: new Date().toISOString() }).eq("id", collectionId);
  return rows.length;
}

export async function removeFromCollection(ownerId: string, collectionId: string, assetIds: string[]): Promise<number> {
  if (assetIds.length === 0) return 0;
  const { data } = await supabaseAdmin
    .from("library_collection_items")
    .delete()
    .eq("collection_id", collectionId)
    .eq("owner_id", ownerId)
    .in("library_asset_id", assetIds)
    .select("library_asset_id");
  return (data ?? []).length;
}

// ── Share links (agency side) ───────────────────────────────────────────────

export async function createShareLink(
  ownerId: string,
  collectionId: string,
  input: {
    label: string;
    password?: string | null;
    allowDownload?: boolean;
    expiresInDays?: number | null;
    /** The client may comment, and approve or ask for changes (20261130). */
    allowFeedback?: boolean;
    approvalId?: string | null;
  },
) {
  if (!(await ownsCollection(ownerId, collectionId))) throw new Error("Collection not found.");
  const label = input.label.trim().slice(0, 120);
  if (!label) throw new Error("Say who the link is for, e.g. “Acme brand team”.");
  const password = input.password?.trim() ?? "";
  if (password && password.length < 6) throw new Error("Use a password of at least 6 characters.");

  const { token, hash } = generateShareToken();
  const { data, error } = await supabaseAdmin
    .from("library_share_links")
    .insert({
      owner_id: ownerId,
      collection_id: collectionId,
      label,
      token_hash: hash,
      token_encrypted: encryptSecret(token),
      password_hash: password ? hashSharePassword(password) : null,
      allow_download: Boolean(input.allowDownload),
      expires_at: expiryFromDays(input.expiresInDays ?? null),
      // Only sent when set, so links still save before 20261130 is run.
      ...(input.allowFeedback ? { allow_feedback: true } : {}),
      ...(input.approvalId ? { approval_id: input.approvalId } : {}),
    })
    .select(LINK_COLUMNS)
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create the link.");
  return publicLink(data as ShareLinkRow);
}

export async function revokeShareLink(ownerId: string, collectionId: string, linkId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("library_share_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", linkId)
    .eq("collection_id", collectionId)
    .eq("owner_id", ownerId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  return Boolean(data);
}

// ── Share links (client side, no login) ─────────────────────────────────────

export interface Visitor {
  password?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export type ShareOpenFailure = "not_found" | "revoked" | "expired" | "password_required" | "wrong_password" | "rate_limited";

// Ten wrong passwords per link per visitor every ten minutes.
const passwordFailures = createAttemptLimiter(10, 10 * 60_000);

function visitorHash(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return createHmac("sha256", derivedSigningKey("share-ip")).update(ip).digest("hex").slice(0, 32);
}

async function logShareEvent(
  link: ShareLinkRow,
  event: "view" | "download" | "password_failed",
  visitor: Visitor,
  assetId: string | null = null,
) {
  await supabaseAdmin
    .from("library_share_events")
    .insert({
      link_id: link.id,
      event,
      library_asset_id: assetId,
      ip_hash: visitorHash(visitor.ip),
      user_agent: visitor.userAgent?.slice(0, 300) ?? null,
    })
    .then(({ error }) => {
      if (error) console.error("[agency/share] could not log event", error.message);
    });
}

/** Find a link by its token and check it's usable by this visitor. */
export async function unlockShareLink(token: string, visitor: Visitor) {
  return unlock(token, visitor);
}

export function shareVisitorHash(ip: string | null | undefined): string | null {
  return visitorHash(ip);
}

async function unlock(
  token: string,
  visitor: Visitor,
): Promise<{ ok: true; link: ShareLinkRow } | { ok: false; status: ShareOpenFailure; label?: string }> {
  if (!looksLikeShareToken(token)) return { ok: false, status: "not_found" };
  const { data } = await supabaseAdmin
    .from("library_share_links")
    .select(LINK_COLUMNS)
    .eq("token_hash", hashShareToken(token))
    .maybeSingle();
  if (!data) return { ok: false, status: "not_found" };
  const link = data as ShareLinkRow;

  const state = shareLinkState(link);
  if (state !== "active") return { ok: false, status: state };

  if (link.password_hash) {
    const key = `${link.id}:${visitorHash(visitor.ip) ?? "unknown"}`;
    if (passwordFailures.blocked(key)) return { ok: false, status: "rate_limited" };
    if (!visitor.password) return { ok: false, status: "password_required" };
    if (!verifySharePassword(visitor.password, link.password_hash)) {
      passwordFailures.record(key);
      await logShareEvent(link, "password_failed", visitor);
      return { ok: false, status: "wrong_password" };
    }
  }
  return { ok: true, link };
}

async function agencyName(ownerId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("agency_accounts")
    .select("organization_name")
    .eq("user_id", ownerId)
    .maybeSingle();
  return (data?.organization_name as string | null) ?? null;
}

/**
 * What the client sees. View-only links get previews: the thumbnail for
 * images and documents, a short-lived stream for video and audio. Links
 * that allow downloads also show images at full size, and each file can be
 * downloaded through openShareDownload.
 */
export async function openShareLink(token: string, visitor: Visitor) {
  const unlocked = await unlock(token, visitor);
  if (!unlocked.ok) return { status: unlocked.status } as const;
  const { link } = unlocked;

  const [{ data: collection }, items, organization] = await Promise.all([
    supabaseAdmin.from("library_collections").select("name, description").eq("id", link.collection_id).maybeSingle(),
    collectionAssets(link.collection_id),
    agencyName(link.owner_id),
  ]);
  if (!collection) return { status: "not_found" } as const;

  // Files still being analyzed show too, just without a preview yet.
  const ready = items;
  // Downloads allowed: images preview at full size too (the formats a browser shows).
  const streamed = ready.filter(
    (item) =>
      item.modality === "video" ||
      item.modality === "audio" ||
      (link.allow_download && item.modality === "image" && BROWSER_IMAGE_TYPES.has(item.mime_type ?? "")),
  );
  const thumbnails = await signedUrls(
    ready.map((item) => item.thumbnail_path ?? "").filter(Boolean),
    PREVIEW_TTL_SECONDS,
  );
  const streams = new Map<string, string>();
  await Promise.all(
    streamed.map(async (item) => {
      const url = await signedUrl(item.storage_path, PREVIEW_TTL_SECONDS, item.storage_bucket || LIBRARY_BUCKET).catch(
        () => null,
      );
      if (url) streams.set(item.id, url);
    }),
  );

  await Promise.all([
    supabaseAdmin.rpc("bump_share_link_views", { p_link_id: link.id }),
    logShareEvent(link, "view", visitor),
  ]);

  // Links that take feedback: what's been said so far, and the decision waiting for the client.
  let feedback: Array<{ id: string; library_asset_id: string | null; kind: string; name: string; body: string | null; created_at: string }> = [];
  let decision: { title: string; step: string; open: boolean; status: string } | null = null;
  if (link.allow_feedback) {
    const [{ data: rows }, approval] = await Promise.all([
      supabaseAdmin
        .from("library_share_feedback")
        .select("id, library_asset_id, kind, name, body, created_at")
        .eq("link_id", link.id)
        .order("created_at")
        .limit(500),
      link.approval_id
        ? supabaseAdmin.from("enterprise_approvals").select("title, status, steps, current_step").eq("id", link.approval_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    feedback = (rows ?? []) as typeof feedback;
    const a = approval.data as { title: string; status: string; steps: Array<{ name: string; kind: string }>; current_step: number } | null;
    if (a) {
      const step = Array.isArray(a.steps) ? a.steps[a.current_step] : null;
      decision = { title: a.title, step: step?.name ?? "Review", open: a.status === "in_review" && step?.kind === "client", status: a.status };
    }
  }

  return {
    status: "ok",
    collection: {
      name: collection.name,
      description: collection.description,
      organization,
      shared_with: link.label,
      allow_download: link.allow_download,
      allow_feedback: Boolean(link.allow_feedback),
      expires_at: link.expires_at,
    },
    items: ready.map((item) => ({
      id: item.id,
      title: item.title || item.file_name,
      modality: item.modality,
      width: item.width,
      height: item.height,
      duration_seconds: item.duration_seconds,
      size_bytes: link.allow_download ? item.size_bytes : null,
      thumbnail_url: item.thumbnail_path ? thumbnails.get(item.thumbnail_path) ?? null : null,
      stream_url: streams.get(item.id) ?? null,
    })),
    feedback,
    decision,
  } as const;
}

/** A download, when the link allows it: a five-minute URL to the original file. */
export async function openShareDownload(token: string, assetId: string, visitor: Visitor) {
  const unlocked = await unlock(token, visitor);
  if (!unlocked.ok) return { status: unlocked.status } as const;
  const { link } = unlocked;
  if (!link.allow_download) return { status: "not_allowed" } as const;

  const { data } = await supabaseAdmin
    .from("library_collection_items")
    .select(`library_assets(${ITEM_ASSET_COLUMNS})`)
    .eq("collection_id", link.collection_id)
    .eq("library_asset_id", assetId)
    .maybeSingle();
  const asset = (data as unknown as { library_assets: ItemAsset | null } | null)?.library_assets;
  if (!asset) return { status: "not_found" } as const;

  const { data: signed, error } = await supabaseAdmin.storage
    .from(asset.storage_bucket || LIBRARY_BUCKET)
    .createSignedUrl(asset.storage_path, DOWNLOAD_TTL_SECONDS, { download: asset.file_name });
  if (error || !signed?.signedUrl) return { status: "not_found" } as const;

  await logShareEvent(link, "download", visitor, asset.id);
  return { status: "ok", url: signed.signedUrl } as const;
}

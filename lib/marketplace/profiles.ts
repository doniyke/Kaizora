// Creator and brand profiles (§46, §48) and creator website import (§13).
// Imported data is a draft until the creator approves it, and it never
// overwrites fields the creator confirmed by hand.

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { CREATOR_CATEGORIES } from "@/lib/marketplace/rules";
import { MarketError, assertId } from "@/lib/marketplace/server";
import { extractWebsiteProfile, type WebsiteProfile } from "@/lib/marketplace/agents";
import { fetchPublicPage, PublicFetchError } from "@/lib/marketplace/publicFetch";

const list = (max: number, item = 100) => z.array(z.string().trim().min(1).max(item)).max(max);

export const creatorProfileSchema = z.object({
  headline: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  website_url: z.string().trim().url().max(500).nullable().optional(),
  social_links: z.record(z.string().max(40), z.string().url().max(500)).optional(),
  categories: z.array(z.enum(CREATOR_CATEGORIES)).max(12).optional(),
  content_types: z.array(z.enum(["image", "video", "audio"])).max(3).optional(),
  tools: list(30).optional(),
  capabilities: list(30).optional(),
  base_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  min_project_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  turnaround_days: z.number().int().min(1).max(365).nullable().optional(),
  licensing_preferences: z.string().trim().max(2000).nullable().optional(),
  available: z.boolean().optional(),
}).strict();

export const brandProfileSchema = z.object({
  brand_name: z.string().trim().max(160).nullable().optional(),
  industry: z.string().trim().max(160).nullable().optional(),
  product_categories: list(20).optional(),
  guidelines: z.string().trim().max(8000).nullable().optional(),
  budget_notes: z.string().trim().max(2000).nullable().optional(),
  licensing_preferences: z.string().trim().max(2000).nullable().optional(),
  social_channels: z.record(z.string().max(40), z.string().max(500)).optional(),
}).strict();

const issue = (e: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
  `${e.issues[0]?.path.join(".") || "input"}: ${e.issues[0]?.message || "invalid"}`;

export async function getCreatorProfile(userId: string) {
  const [{ data: profile }, { data: portfolio }, { data: lastImport }, { data: perf }] = await Promise.all([
    supabaseAdmin.from("creator_profiles").select("*").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("creator_portfolio_items").select("*").eq("creator_id", userId).order("created_at", { ascending: false }),
    supabaseAdmin.from("creator_website_imports").select("*").eq("creator_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("mp_creator_performance").select("*").eq("creator_id", userId).maybeSingle(),
  ]);
  return { profile, portfolio: portfolio ?? [], lastImport, performance: perf };
}

/** Saving by hand marks the saved fields as verified, so imports never overwrite them. */
export async function saveCreatorProfile(userId: string, raw: unknown) {
  const parsed = creatorProfileSchema.safeParse(raw);
  if (!parsed.success) throw new MarketError(400, issue(parsed.error));
  const { data: current } = await supabaseAdmin.from("creator_profiles").select("verified_fields").eq("user_id", userId).maybeSingle();
  const verified = new Set<string>(current?.verified_fields ?? []);
  for (const k of Object.keys(parsed.data)) verified.add(k);
  const { data, error } = await supabaseAdmin.from("creator_profiles").upsert({
    user_id: userId, ...parsed.data, verified_fields: [...verified], updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" }).select("*").single();
  if (error) throw new Error(error.message);
  return data;
}

export async function getBrandProfile(userId: string) {
  const { data } = await supabaseAdmin.from("brand_profiles").select("*").eq("user_id", userId).maybeSingle();
  return data;
}

export async function saveBrandProfile(userId: string, raw: unknown) {
  const parsed = brandProfileSchema.safeParse(raw);
  if (!parsed.success) throw new MarketError(400, issue(parsed.error));
  const { data, error } = await supabaseAdmin.from("brand_profiles").upsert({
    user_id: userId, ...parsed.data, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" }).select("*").single();
  if (error) throw new Error(error.message);
  return data;
}

// ── Website import (§13) ────────────────────────────────────────────────────
export async function importWebsite(userId: string, rawUrl: unknown) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) throw new MarketError(400, "Enter your website address.");
  const { data: row, error } = await supabaseAdmin.from("creator_website_imports")
    .insert({ creator_id: userId, url: rawUrl.trim().slice(0, 500) }).select("*").single();
  if (error) throw new Error(error.message);
  try {
    const page = await fetchPublicPage(rawUrl);
    if (page.text.length < 40) throw new PublicFetchError("That page has almost no readable text to import.");
    const extracted = await extractWebsiteProfile(page.url.toString(), page.text, page.links);
    const { data } = await supabaseAdmin.from("creator_website_imports")
      .update({ status: "ready", extracted: { ...extracted, source_url: page.url.toString() } }).eq("id", row.id).select("*").single();
    return data;
  } catch (e) {
    const message = e instanceof PublicFetchError ? e.message : "The website couldn't be read right now. Try again later.";
    if (!(e instanceof PublicFetchError)) console.error("[marketplace] website import failed", { message: (e as Error).message });
    await supabaseAdmin.from("creator_website_imports").update({ status: "failed", error: message }).eq("id", row.id);
    throw new MarketError(422, message);
  }
}

/** The creator approves the draft (optionally only some portfolio items). */
export async function approveImport(userId: string, importId: unknown, keepPortfolio: unknown) {
  const { data: imp } = await supabaseAdmin.from("creator_website_imports").select("*")
    .eq("id", assertId(importId, "import id")).eq("creator_id", userId).maybeSingle();
  if (!imp || imp.status !== "ready") throw new MarketError(404, "There is no import waiting for review.");
  const x = imp.extracted as WebsiteProfile & { source_url: string };
  const { data: current } = await supabaseAdmin.from("creator_profiles").select("*").eq("user_id", userId).maybeSingle();
  const verified = new Set<string>(current?.verified_fields ?? []);
  const fill = <T,>(field: string, value: T, empty: (v: T) => boolean) =>
    verified.has(field) || empty(value) ? {} : { [field]: value };

  const patch = {
    ...fill("description", x.description, (v) => !v),
    ...fill("website_url", x.source_url, (v) => !v),
    ...fill("categories", x.categories, (v) => v.length === 0),
    ...fill("content_types", x.content_types, (v) => v.length === 0),
    ...fill("capabilities", [...x.services, ...x.skills].slice(0, 30), (v) => v.length === 0),
    ...fill("social_links", x.social_links, (v) => Object.keys(v).length === 0),
  };
  const { error } = await supabaseAdmin.from("creator_profiles").upsert({
    user_id: userId, ...patch, website_imported_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);

  const keep = Array.isArray(keepPortfolio) ? new Set(keepPortfolio.filter((n) => Number.isInteger(n))) : null;
  const items = x.portfolio.filter((_, i) => !keep || keep.has(i));
  if (items.length) {
    await supabaseAdmin.from("creator_portfolio_items").insert(items.map((p) => ({
      creator_id: userId, source: "website", title: p.title, description: p.description || null, category: p.category ?? null,
      content_type: p.content_type ?? null, external_url: p.url ?? null, media_url: p.media_url ?? null, import_id: imp.id, approved: true,
    })));
  }
  await supabaseAdmin.from("creator_website_imports").update({ status: "approved", reviewed_at: new Date().toISOString() }).eq("id", imp.id);
  return { applied: Object.keys(patch), portfolioAdded: items.length, keptVerified: [...verified] };
}

export async function rejectImport(userId: string, importId: unknown) {
  await supabaseAdmin.from("creator_website_imports").update({ status: "rejected", reviewed_at: new Date().toISOString() })
    .eq("id", assertId(importId, "import id")).eq("creator_id", userId).eq("status", "ready");
}

/** Disconnect the website: removes the URL and website-imported portfolio items (§13). */
export async function disconnectWebsite(userId: string) {
  await supabaseAdmin.from("creator_portfolio_items").delete().eq("creator_id", userId).eq("source", "website");
  const { data: current } = await supabaseAdmin.from("creator_profiles").select("verified_fields").eq("user_id", userId).maybeSingle();
  await supabaseAdmin.from("creator_profiles").update({
    website_url: null, website_imported_at: null,
    verified_fields: (current?.verified_fields ?? []).filter((f: string) => f !== "website_url"),
    updated_at: new Date().toISOString(),
  }).eq("user_id", userId);
}

/** Creators can add their Kaizora marketplace assets as portfolio examples. */
export async function addAssetToPortfolio(userId: string, assetId: unknown) {
  const { data: asset } = await supabaseAdmin.from("assets").select("id, owner_id, title, description, content_type, category, is_public")
    .eq("id", assertId(assetId, "asset id")).maybeSingle();
  if (!asset || asset.owner_id !== userId) throw new MarketError(404, "Asset not found.");
  if (!asset.is_public) throw new MarketError(422, "Only published marketplace assets can be shown to brands.");
  const { data, error } = await supabaseAdmin.from("creator_portfolio_items").insert({
    creator_id: userId, source: "asset", title: asset.title, description: asset.description, content_type: asset.content_type,
    category: null, asset_id: asset.id, approved: true,
  }).select("*").single();
  if (error) throw new Error(error.message);
  return data;
}

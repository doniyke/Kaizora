// "Run it again": what a past campaign can give a new one, and the brief it hands over (historyRules.ts).

import { normalizeBrief, type CampaignBrief } from "@/lib/campaigns/brief";
import { normalizeRights } from "@/lib/campaigns/catalog";
import { briefContextFor } from "@/lib/campaigns/agents";
import { loadBrand, loadOwnedCampaign, peopleById, type CampaignRow } from "@/lib/campaigns/data";
import { logEvent } from "@/lib/campaigns/events";
import { againName, isReusePart, reusableParts, reuseMessages, type ReusePart } from "@/lib/campaigns/historyRules";
import { productionOf } from "@/lib/campaigns/remixRules";

export interface ReuseView {
  from: { id: string; name: string; status: string; delivered_at: string | null };
  /** What this campaign can give; the form ticks them all. */
  parts: ReusePart[];
  name: string;
  brand_id: string | null;
  goal: string;
  product: string | null;
  notes: string | null;
  niches: string[];
  deliverable_plan: CampaignRow["deliverable_plan"];
  budget_cents: number;
  revisions_included: number;
  rights: CampaignRow["rights"];
  posting: { time: string; timezone: string; spacing_hours: number };
  autopilot: boolean;
  creator_pool: string;
  creator: { id: string; name: string } | null;
  brief_title: string | null;
}

/** The form's starting point from a past campaign of this owner. */
export async function reuseView(ownerId: string, campaignId: string): Promise<ReuseView | null> {
  const past = await loadOwnedCampaign(ownerId, campaignId);
  if (!past) return null;
  const production = productionOf(past);
  const parts = reusableParts({ brief_approved_at: past.brief_approved_at, has_brief: Boolean(past.brief?.summary), creator_id: past.creator_id, production });
  const creator = parts.includes("creator") && past.creator_id ? (await peopleById([past.creator_id])).get(past.creator_id) : null;
  return {
    from: { id: past.id, name: past.name, status: past.status, delivered_at: past.delivered_at },
    parts,
    name: againName(past.name),
    brand_id: past.brand_id ?? null,
    goal: past.goal,
    product: past.product,
    notes: past.notes,
    niches: past.niches,
    deliverable_plan: past.deliverable_plan,
    budget_cents: past.budget_cents,
    revisions_included: past.revisions_included,
    // Read back through the same checks a new campaign gets, so an old row can't break the form's pricing.
    rights: normalizeRights(past.rights),
    posting: { time: past.posting.time, timezone: past.posting.timezone, spacing_hours: past.posting.spacing_hours },
    autopilot: past.autopilot,
    creator_pool: past.creator_pool ?? "everyone",
    creator: creator ? { id: creator.id, name: creator.display_name } : null,
    brief_title: parts.includes("brief") ? past.brief?.title ?? null : null,
  };
}

/** What the create form asked to reuse, and from which campaign (checked to be this owner's). */
export async function reuseRequest(ownerId: string, body: Record<string, unknown>): Promise<{ past: CampaignRow; parts: ReusePart[] } | null> {
  const id = typeof body.reuse_from === "string" ? body.reuse_from : null;
  if (!id) return null;
  const past = await loadOwnedCampaign(ownerId, id);
  if (!past) return null;
  const asked = Array.isArray(body.reuse_parts) ? body.reuse_parts.filter(isReusePart) : [];
  const allowed = reusableParts({ brief_approved_at: past.brief_approved_at, has_brief: Boolean(past.brief?.summary), creator_id: past.creator_id, production: productionOf(past) });
  return { past, parts: asked.filter((part) => allowed.includes(part)) };
}

/** The past campaign's approved brief, fitted to the new campaign (its deliverables, dates and rights). */
export async function reusedBrief(past: CampaignRow, next: CampaignRow): Promise<CampaignBrief | null> {
  if (!past.brief) return null;
  const brand = await loadBrand(next.owner_id, next.brand_id);
  return normalizeBrief({ ...past.brief, title: next.name }, briefContextFor(next, brand));
}

/** Ties the two campaigns together in both feeds, so each record links to the other. */
export async function linkReuse(past: CampaignRow, next: CampaignRow, parts: readonly ReusePart[]): Promise<void> {
  const lines = reuseMessages(past.name, next.name, parts);
  await Promise.all([
    logEvent(past.id, { actor: "brand", kind: "ran_again", message: lines.past, visibleTo: "brand", data: { campaign_id: next.id, campaign_name: next.name } }),
    logEvent(next.id, { actor: "brand", kind: "started_from", message: lines.next, visibleTo: "brand", data: { campaign_id: past.id, campaign_name: past.name, parts } }),
  ]);
}

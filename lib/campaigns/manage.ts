// Creating a campaign and the brand's own steps on it: editing, approving
// the brief, finding (more) creators.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { applyBriefEdits, briefIsComplete, normalizeBrief } from "@/lib/campaigns/brief";
import { briefContextFor, learnFromBrief } from "@/lib/campaigns/agents";
import {
  isGoal,
  isNiche,
  normalizePlan,
  normalizeRights,
  platformsForPlan,
  type CampaignStatus,
} from "@/lib/campaigns/catalog";
import {
  loadBrand,
  transitionCampaign,
  type BrandRow,
  type CampaignRow,
} from "@/lib/campaigns/data";
import { logEvent } from "@/lib/campaigns/events";
import { inviteIdsFrom } from "@/lib/campaigns/directoryRules";
import { CampaignActionError, createDeliverables } from "@/lib/campaigns/hiring";
import { text, validId } from "@/lib/campaigns/http";
import { isCreatorPool, normalizePool } from "@/lib/campaigns/matching";
import { normalizePosting } from "@/lib/campaigns/posting";
import { queueCampaignJob } from "@/lib/campaigns/queue";
import { planRemixProblem } from "@/lib/campaigns/remixRules";
import { linkReuse, reusedBrief, reuseRequest } from "@/lib/campaigns/history";

export const MIN_BUDGET_CENTS = 2_500;
export const MAX_BUDGET_CENTS = 10_000_000;

const BEFORE_HIRE: CampaignStatus[] = ["drafting_brief", "brief_review", "matching", "choosing", "awaiting_creator", "awaiting_payment"];

export function cleanBrand(input: unknown): Omit<BrandRow, "id" | "owner_id" | "created_at" | "updated_at"> | null {
  const brand = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  // Single-spaced like the library's client names, so a brand and its client match exactly.
  const name = text(brand.name, 80)?.replace(/\s+/g, " ") ?? null;
  if (!name) return null;
  const website = text(brand.website, 300);
  return {
    name,
    website: website && !/^https?:\/\//i.test(website) ? `https://${website}` : website,
    industry: text(brand.industry, 80),
    description: text(brand.description, 1500),
    audience: text(brand.audience, 800),
    voice: text(brand.voice, 800),
  };
}

function budgetFrom(value: unknown): number | null {
  const cents = Math.round(Number(value));
  if (!Number.isFinite(cents)) return null;
  if (cents < MIN_BUDGET_CENTS) throw new CampaignActionError("The budget needs to be at least $25.");
  if (cents > MAX_BUDGET_CENTS) throw new CampaignActionError("For budgets over $100,000, talk to us.");
  return cents;
}

function dueDateFrom(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new CampaignActionError("Pick a valid due date.");
  const due = Date.parse(`${value}T23:59:59Z`);
  if (!Number.isFinite(due) || due < Date.now()) throw new CampaignActionError("The due date has to be in the future.");
  if (due > Date.now() + 366 * 86_400_000) throw new CampaignActionError("The due date has to be within a year.");
  return value;
}

function revisionsFrom(value: unknown): number {
  const rounds = Math.round(Number(value ?? 2));
  return Number.isFinite(rounds) ? Math.min(5, Math.max(0, rounds)) : 2;
}

function nichesFrom(value: unknown): string[] {
  return Array.from(new Set((Array.isArray(value) ? value : []).filter(isNiche))).slice(0, 6);
}

async function resolveBrand(ownerId: string, body: Record<string, unknown>): Promise<BrandRow> {
  if (typeof body.brand_id === "string" && body.brand_id) {
    const brand = await loadBrand(ownerId, body.brand_id);
    if (!brand) throw new CampaignActionError("Choose one of your brands.");
    return brand;
  }
  const fields = cleanBrand(body.brand);
  if (!fields) throw new CampaignActionError("Tell us which brand this campaign is for.");
  return saveBrand(ownerId, fields);
}

/**
 * A brand by name: the existing one when the account already has a brand (an agency's client) of that
 * name, with any empty profile field filled in from what was typed; otherwise a new one. One record per
 * name (20261129_enterprise_workspace.sql), so a campaign and the client's files meet in one workspace.
 */
export async function saveBrand(ownerId: string, fields: NonNullable<ReturnType<typeof cleanBrand>>): Promise<BrandRow> {
  const { data: existing } = await supabaseAdmin
    .from("campaign_brands")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("name", fields.name)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (existing) {
    const fill: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (key !== "name" && typeof value === "string" && value && !(existing as Record<string, unknown>)[key]) fill[key] = value;
    }
    if (Object.keys(fill).length === 0) return existing as BrandRow;
    const { data: updated } = await supabaseAdmin.from("campaign_brands").update(fill).eq("id", existing.id).select("*").single();
    return ((updated ?? existing) as BrandRow);
  }
  const { data, error } = await supabaseAdmin
    .from("campaign_brands")
    .insert({ owner_id: ownerId, ...fields })
    .select("*")
    .single();
  // Two requests at once with the same new name: the other one made it, so use that.
  if (error?.code === "23505") return saveBrand(ownerId, fields);
  if (error || !data) throw new Error(`Could not save the brand: ${error?.message}`);
  return data as BrandRow;
}

export async function createCampaign(ownerId: string, body: Record<string, unknown>): Promise<CampaignRow> {
  const name = text(body.name, 120);
  if (!name) throw new CampaignActionError("Give the campaign a name.");
  const plan = normalizePlan(body.deliverable_plan);
  if (plan.length === 0) throw new CampaignActionError("Add at least one deliverable.");
  const budget = budgetFrom(body.budget_cents);
  if (!budget) throw new CampaignActionError("Set a budget.");
  const brand = await resolveBrand(ownerId, body);
  // Who the matching agent shortlists from, and creators the brand asked for by name. Only sent when
  // set, so a campaign can still be made before 20261125 is run.
  const pool = normalizePool(body.creator_pool);
  const invited = inviteIdsFrom(body.invite_creator_ids, ownerId, (id) => typeof id === "string" && validId(id));
  // "Run it again" (historyRules.ts): a past campaign of this owner, and the parts it gives.
  const reuse = await reuseRequest(ownerId, body);
  const reuseBrief = Boolean(reuse?.parts.includes("brief"));

  const { data, error } = await supabaseAdmin
    .from("campaigns")
    .insert({
      owner_id: ownerId,
      brand_id: brand.id,
      name,
      goal: isGoal(body.goal) ? body.goal : "awareness",
      product: text(body.product, 1500),
      notes: text(body.notes, 2000),
      niches: nichesFrom(body.niches),
      platforms: platformsForPlan(plan),
      deliverable_plan: plan,
      budget_cents: budget,
      due_date: dueDateFrom(body.due_date ?? null),
      revisions_included: revisionsFrom(body.revisions_included),
      rights: normalizeRights(body.rights),
      autopilot: body.autopilot === true,
      posting: normalizePosting(body.posting),
      // A reused brief needs no draft: it goes straight to the brand's review.
      status: reuseBrief ? "brief_review" : "drafting_brief",
      ...(pool !== "everyone" ? { creator_pool: pool } : {}),
      ...(invited.length > 0 ? { invited_creator_ids: invited } : {}),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Could not create the campaign: ${error?.message}`);
  let campaign = data as CampaignRow;
  const brief = reuse && reuseBrief ? await reusedBrief(reuse.past, campaign) : null;
  if (reuseBrief && brief) {
    const { data: withBrief } = await supabaseAdmin.from("campaigns").update({ brief }).eq("id", campaign.id).select("*").single();
    if (withBrief) campaign = withBrief as CampaignRow;
  } else if (reuseBrief) {
    // The past brief couldn't be read: the brief agent drafts one as usual.
    await supabaseAdmin.from("campaigns").update({ status: "drafting_brief" }).eq("id", campaign.id);
    campaign = { ...campaign, status: "drafting_brief" };
  }

  await logEvent(campaign.id, {
    actor: "brand",
    kind: "created",
    message: `${campaign.autopilot ? "Created the campaign on autopilot." : "Created the campaign."}${
      invited.length > 0
        ? ` Invited ${invited.length === 1 ? "a creator" : `${invited.length} creators`}: their agents price it when you approve the brief.`
        : ""
    }`,
    visibleTo: "brand",
  });
  if (reuse) await linkReuse(reuse.past, campaign, reuse.parts);
  if (campaign.status === "drafting_brief") {
    await queueCampaignJob({ kind: "campaign_brief", ownerId, campaignId: campaign.id, dedupeKey: campaign.id });
  }
  return campaign;
}

/** The brand's edits. What can change depends on how far the campaign has got. */
export async function editCampaign(campaign: CampaignRow, body: Record<string, unknown>): Promise<void> {
  const patch: Partial<CampaignRow> = {};
  const beforeHire = BEFORE_HIRE.includes(campaign.status);
  const reviewingBrief = campaign.status === "brief_review";

  if (body.autopilot !== undefined) patch.autopilot = body.autopilot === true;
  if (body.posting !== undefined) patch.posting = normalizePosting(body.posting);
  if (body.creator_pool !== undefined) {
    if (!isCreatorPool(body.creator_pool)) throw new CampaignActionError("Choose who the campaign is shortlisted from.");
    if (!beforeHire) throw new CampaignActionError("Who the campaign is shortlisted from can only change before a creator is hired.");
    patch.creator_pool = body.creator_pool;
  }

  if (beforeHire) {
    if (body.name !== undefined) {
      const name = text(body.name, 120);
      if (!name) throw new CampaignActionError("The campaign needs a name.");
      patch.name = name;
    }
    if (body.product !== undefined) patch.product = text(body.product, 1500);
    if (body.notes !== undefined) patch.notes = text(body.notes, 2000);
  }

  // Anything that changes the price only before creators are asked.
  // Nobody was found, so nobody was asked: the budget can still change (there was no way to, 2026-11-30).
  if (campaign.status === "matching" && campaign.status_detail === "no_candidates" && body.budget_cents !== undefined) {
    const budget = budgetFrom(body.budget_cents);
    if (!budget) throw new CampaignActionError("Set a budget.");
    if (Object.keys(body).some((key) => key !== "budget_cents")) throw new CampaignActionError("Change the budget on its own.");
    if (!(await transitionCampaign(campaign.id, "matching", { budget_cents: budget }))) {
      throw new CampaignActionError("The campaign changed while you were editing. Refresh and try again.", 409);
    }
    return;
  }

  const pricing = ["deliverable_plan", "budget_cents", "due_date", "rights", "niches", "revisions_included"].some(
    (key) => body[key] !== undefined,
  );
  if (pricing && !reviewingBrief) {
    throw new CampaignActionError("Deliverables, budget, dates and rights can only change before creators are asked.");
  }
  if (reviewingBrief) {
    if (body.deliverable_plan !== undefined) {
      const plan = normalizePlan(body.deliverable_plan);
      if (plan.length === 0) throw new CampaignActionError("Keep at least one deliverable.");
      patch.deliverable_plan = plan;
      patch.platforms = platformsForPlan(plan);
    }
    if (body.budget_cents !== undefined) patch.budget_cents = budgetFrom(body.budget_cents) ?? campaign.budget_cents;
    if (body.due_date !== undefined) patch.due_date = dueDateFrom(body.due_date);
    if (body.rights !== undefined) patch.rights = normalizeRights(body.rights);
    if (body.niches !== undefined) patch.niches = nichesFrom(body.niches);
    if (body.revisions_included !== undefined) patch.revisions_included = revisionsFrom(body.revisions_included);
  }

  if (body.brief !== undefined || pricing) {
    if (!beforeHire || campaign.status === "drafting_brief") {
      throw new CampaignActionError(campaign.status === "drafting_brief" ? "Wait for the brief agent to finish." : "The brief is locked once a creator is hired.");
    }
    const next = { ...campaign, ...patch } as CampaignRow;
    const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
    const context = briefContextFor(next, brand);
    // A changed plan re-shapes the deliverables; notes carry over by title.
    const base = pricing ? normalizeBrief(campaign.brief ?? null, context) : campaign.brief ?? normalizeBrief(null, context);
    patch.brief = body.brief !== undefined ? applyBriefEdits(base, body.brief, context) : base;
  }

  if (Object.keys(patch).length === 0) return;
  const moved = await transitionCampaign(campaign.id, campaign.status, patch);
  if (!moved) throw new CampaignActionError("The campaign changed while you were editing. Refresh and try again.", 409);
}

export type BrandCampaignAction = "approve_brief" | "redraft_brief" | "find_creators" | "produce_with_agent";

/** note: for redraft_brief, what the brand wants changed. */
export async function brandCampaignAction(
  campaign: CampaignRow,
  action: BrandCampaignAction,
  note: string | null = null,
): Promise<void> {
  switch (action) {
    case "approve_brief": {
      if (campaign.status !== "brief_review") throw new CampaignActionError("There's no brief waiting for approval.");
      if (!briefIsComplete(campaign.brief)) throw new CampaignActionError("Add a summary to the brief before approving it.");
      const moved = await transitionCampaign(campaign.id, "brief_review", {
        status: "matching",
        brief_approved_at: new Date().toISOString(),
        status_detail: null,
      });
      if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
      await logEvent(campaign.id, { actor: "brand", kind: "brief_approved", message: "Approved the brief. The matching agent is finding creators." , visibleTo: "brand" });
      await learnFromBrief(moved, null);
      await queueCampaignJob({ kind: "campaign_match", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id });
      return;
    }
    case "redraft_brief": {
      const moved = await transitionCampaign(campaign.id, "brief_review", { status: "drafting_brief", status_detail: null });
      if (!moved) throw new CampaignActionError("The brief can only be redrafted while you're reviewing it.");
      await logEvent(campaign.id, {
        actor: "brand",
        kind: "brief_redraft",
        message: note ? `Asked for a new draft: ${note}` : "Asked for a new draft.",
        visibleTo: "brand",
      });
      // Learn before the job starts, so the new draft knows this one was thrown out.
      await learnFromBrief(moved, { note });
      await queueCampaignJob({
        kind: "campaign_brief",
        ownerId: campaign.owner_id,
        campaignId: campaign.id,
        dedupeKey: campaign.id,
        payload: { redraft_note: note },
      });
      return;
    }
    case "find_creators": {
      if (campaign.status === "choosing") {
        const moved = await transitionCampaign(campaign.id, "choosing", { status: "matching", status_detail: null });
        if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
      } else if (campaign.status === "matching") {
        await transitionCampaign(campaign.id, "matching", { status_detail: null });
      } else {
        throw new CampaignActionError("New creators can only be found before you hire one.");
      }
      await logEvent(campaign.id, { actor: "brand", kind: "find_creators", message: "Asked the matching agent for more creators.", visibleTo: "brand" });
      await queueCampaignJob({ kind: "campaign_match", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id });
      return;
    }
    case "produce_with_agent": {
      // No creator: the Remix Studio agent makes every deliverable from the
      // brand's own assets, on the brand's Remix credits, and the brand
      // approves the final cut. Open until a creator has been asked.
      const from: CampaignStatus[] = ["brief_review", "matching", "choosing"];
      if (!from.includes(campaign.status)) {
        throw new CampaignActionError(
          campaign.status === "awaiting_creator" || campaign.status === "awaiting_payment"
            ? "A creator has been asked. Cancel that request first."
            : "The agent can only take over before a creator is hired.",
        );
      }
      if (!briefIsComplete(campaign.brief)) throw new CampaignActionError("Add a summary to the brief first. The agent works from it.");
      const problem = planRemixProblem(campaign.deliverable_plan);
      if (problem) throw new CampaignActionError(`${problem} Take it out of the plan, or hire a creator for this campaign.`);

      const now = new Date().toISOString();
      const moved = await transitionCampaign(campaign.id, from, {
        status: "in_production",
        production: "agent",
        brief_approved_at: campaign.brief_approved_at ?? now,
        hired_at: now,
        status_detail: null,
      });
      if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
      await supabaseAdmin
        .from("campaign_quotes")
        .update({ status: "not_chosen" })
        .eq("campaign_id", campaign.id)
        .in("status", ["negotiating", "ready", "needs_creator", "over_budget"]);
      await createDeliverables(moved);
      await logEvent(campaign.id, {
        actor: "brand",
        kind: "agent_production",
        message: "Chose to make this campaign with the Remix Studio agent, from your own assets. No creator is hired, and it runs on your Remix credits.",
        visibleTo: "brand",
      });
      if (campaign.status === "brief_review") await learnFromBrief(moved, null);
      return;
    }
  }
}

// The brief agent and the matching agent.
//
// Brief agent: drafts the brief from the campaign and the brand, through the
// brand's own model when an enterprise connected one, the default otherwise.
// It works from its guidelines (agents/campaigns/brief.md) and from what this
// brand did with its earlier drafts (agent_memory).
//
// Matching agent: scores every creator open to briefs, shortlists the best
// three, then the brand's agent and each creator's agent agree a price. The
// numbers come from pricing.ts; the model only writes why each creator fits
// and the agents' messages, and a message that gets an amount wrong is
// replaced by a plain one.

import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { generateText, loadModelConnection, type ModelConnection } from "@/lib/ai/modelGateway";
import { extractJsonObject } from "@/lib/agency/classification";
import { PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { loadGuidelines } from "@/lib/agents/guidelines";
import { pendingAction, recentLessons, rememberAction, settleAction } from "@/lib/agents/memory";
import {
  briefIsComplete,
  briefLesson,
  buildBriefPrompt,
  normalizeBrief,
  type BriefContext,
  type CampaignBrief,
} from "@/lib/campaigns/brief";
import {
  expandPlan,
  formatUsd,
  NICHES,
  PLATFORMS,
  rightsSummary,
  type Platform,
} from "@/lib/campaigns/catalog";
import {
  listQuotes,
  loadBrand,
  loadCampaign,
  peopleById,
  transitionCampaign,
  updateCampaign,
  type BrandRow,
  type CampaignRow,
  type CreatorProfileRow,
  type TranscriptEntry,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, brandLink, logEvent, notify } from "@/lib/campaigns/events";
import { factReasons, rankCandidates, SHORTLIST_SIZE, type CandidateProfile, type RankedCandidate } from "@/lib/campaigns/matching";
import {
  creatorPrice,
  feeFor,
  negotiate,
  type NegotiationOutcome,
  type NegotiationStep,
} from "@/lib/campaigns/pricing";

export function briefContextFor(campaign: CampaignRow, brand: BrandRow | null): BriefContext {
  return {
    name: campaign.name,
    goal: campaign.goal,
    product: campaign.product,
    notes: campaign.notes,
    niches: campaign.niches,
    plan: campaign.deliverable_plan,
    due_date: campaign.due_date,
    revisions_included: campaign.revisions_included,
    rights: campaign.rights,
    brand: brand
      ? {
          name: brand.name,
          website: brand.website,
          industry: brand.industry,
          description: brand.description,
          audience: brand.audience,
          voice: brand.voice,
        }
      : null,
  };
}

function lastAttempt(job: LibraryJob, error: unknown): boolean {
  const name = (error as Error)?.name;
  return job.attempts >= job.max_attempts || name === "ModelConfigurationError" || name === "ModelRefusalError";
}

// ── Brief agent ─────────────────────────────────────────────────────────────

/** How many past drafts the brief agent reads before writing a new one. */
const BRIEF_LESSONS = 6;

/** The brand decided on the agent's draft: keep what the agent should learn from that. */
export async function learnFromBrief(campaign: CampaignRow, rejection: { note: string | null } | null): Promise<void> {
  try {
    const pending = await pendingAction("campaigns/brief", campaign.id);
    const draft = pending?.action.draft as CampaignBrief | undefined;
    if (!pending || !draft) return;
    const { outcome, lesson } = briefLesson(campaign.name, draft, campaign.brief ?? draft, rejection);
    await settleAction(pending.id, outcome, lesson);
  } catch (error) {
    // The brand's decision already stands; a lost lesson mustn't fail it.
    console.error("[campaigns/brief] could not learn from the draft", error);
  }
}

export async function runBriefJob(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.campaign_id) throw new PermanentJobError("Brief job has no campaign.");
  const campaign = await loadCampaign(job.campaign_id);
  if (!campaign || campaign.status !== "drafting_brief") return { skipped: "campaign moved on" };

  const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
  const context = briefContextFor(campaign, brand);
  const connection = await loadModelConnection(campaign.owner_id);
  const scope = { ownerId: campaign.owner_id, brandId: campaign.brand_id };
  const lessons = await recentLessons("campaigns/brief", scope, BRIEF_LESSONS);
  // A redraft the brand gave a reason for: the note, and the draft it's about.
  const note = typeof job.payload.redraft_note === "string" ? job.payload.redraft_note : null;
  const redraft = note && campaign.brief ? { note, draft: campaign.brief } : null;

  let brief = normalizeBrief(null, context);
  let model: string | null = null;
  let detail: string | null = null;
  try {
    const reply = await generateText(
      {
        system: await loadGuidelines("campaigns/brief"),
        prompt: buildBriefPrompt(context, lessons, redraft),
        feature: "campaign_brief",
        tier: "deep",
        userId: campaign.owner_id,
      },
      connection,
    );
    brief = normalizeBrief(extractJsonObject(reply.text), context);
    model = `${reply.provider}:${reply.model}`;
  } catch (error) {
    if (!lastAttempt(job, error)) throw error;
    // Give the brand a skeleton to fill in rather than a campaign stuck forever.
    console.error("[campaigns/brief] drafting failed for good", error);
    detail = "The brief agent couldn't finish this one. Fill in the brief below, then approve it.";
  }

  const updated = await transitionCampaign(campaign.id, "drafting_brief", {
    status: "brief_review",
    brief,
    brief_model: model,
    status_detail: detail,
  });
  if (!updated) return { skipped: "campaign moved on" };

  // Only a real draft can teach the agent anything.
  if (model && briefIsComplete(brief)) {
    await rememberAction("campaigns/brief", scope, {
      campaignId: campaign.id,
      model,
      action: { draft: brief, lessons_used: lessons.length },
    });
  }

  const learnedFrom = lessons.length === 1 ? "an earlier draft" : `${lessons.length} earlier drafts`;
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.brief,
    kind: "brief_drafted",
    message: detail
      ? "Couldn't draft the brief — it's ready for you to write."
      : `Drafted the brief${lessons.length > 0 ? `, learning from ${learnedFrom} for this brand` : ""}. Review it, edit anything, then approve it.`,
    visibleTo: "brand",
    data: { lessons_used: lessons.length },
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `Your brief for ${campaign.name} is ready`,
    body: campaign.autopilot
      ? "Approve it and autopilot finds creators and agrees prices for you."
      : "Review it, edit anything, then approve it to find creators.",
    link: brandLink(campaign.id),
    email: { subject: `Review your brief: ${campaign.name}`, action: "Review the brief" },
  });
  return { drafted: true, model, lessons_used: lessons.length };
}

// ── Matching agent ──────────────────────────────────────────────────────────

/** Creators open to briefs, as the matching rules read them. */
async function openCreators(excludeOwner: string): Promise<{ candidates: CandidateProfile[]; profiles: Map<string, CreatorProfileRow> }> {
  const { data } = await supabaseAdmin
    .from("creator_campaign_profiles")
    .select("*")
    .eq("open_to_briefs", true)
    .neq("user_id", excludeOwner)
    .limit(5000);
  const rows = (data ?? []) as CreatorProfileRow[];
  const profiles = new Map(rows.map((row) => [row.user_id, row]));
  return {
    profiles,
    candidates: rows.map((row) => ({
      user_id: row.user_id,
      niches: row.niches ?? [],
      platforms: row.platforms ?? [],
      formats: row.formats ?? [],
      rates: row.rates ?? {},
      minimum_cents: row.minimum_cents ?? 0,
      flexibility_percent: row.flexibility_percent ?? 0,
      turnaround_days: row.turnaround_days ?? 7,
      agent_can_accept: row.agent_can_accept ?? false,
      completed_campaigns: row.completed_campaigns ?? 0,
      on_time_campaigns: row.on_time_campaigns ?? 0,
      deliverables_delivered: row.deliverables_delivered ?? 0,
      deliverables_first_pass: row.deliverables_first_pass ?? 0,
      rating_count: row.rating_count ?? 0,
      rating_average: row.rating_average == null ? null : Number(row.rating_average),
      hire_again_count: row.hire_again_count ?? 0,
      portfolio_count: (row.portfolio_asset_ids ?? []).length,
    })),
  };
}

interface Drafted {
  reasons: Map<string, string[]>;
  messages: Map<string, string[]>;
}

/** Plain messages for each step, used when the model's are missing or get an amount wrong. */
export function plainMessage(
  step: NegotiationStep,
  askCents: number,
  names: { brand: string; creator: string },
  summary: string,
): string {
  const amount = formatUsd(step.amount_cents);
  switch (`${step.from}:${step.action}`) {
    case "brand_agent:offer":
      return step.amount_cents < askCents
        ? `Hi — ${names.brand} has ${amount} for ${summary}. Could ${names.creator} do it for that?`
        : `Hi — ${names.brand} would like ${summary}. ${names.creator}'s rates come to ${amount}, and we can do that.`;
    case "creator_agent:accept":
      return `${amount} works for ${names.creator}. They can start as soon as ${names.brand} confirms.`;
    case "creator_agent:counter":
      return `The lowest ${names.creator} can do this for is ${amount}.`;
    case "brand_agent:decline":
      return `${amount} is above what I can agree for ${names.brand}. I'll leave it with them to decide.`;
    default:
      return `${amount}.`;
  }
}

async function draftMatchCopy(
  campaign: CampaignRow,
  brandName: string,
  shortlist: Array<{ ranked: RankedCandidate; profile: CreatorProfileRow; name: string; outcome: NegotiationOutcome }>,
  connection: ModelConnection | null,
): Promise<Drafted> {
  const drafted: Drafted = { reasons: new Map(), messages: new Map() };
  const prompt = [
    "You are KAIZORA's matching agent. For each creator below, write why they fit this campaign, and the short messages the brand's agent and the creator's agent exchanged to agree a price.",
    "",
    `CAMPAIGN: ${campaign.name} for ${brandName}`,
    campaign.brief?.summary ? `Brief: ${campaign.brief.summary}` : null,
    `Deliverables: ${expandPlan(campaign.deliverable_plan).map((piece) => piece.title).join(", ")}`,
    `Rights: ${rightsSummary(campaign.rights)}`,
    "",
    "CREATORS",
    ...shortlist.map(({ ranked, profile, name, outcome }) =>
      JSON.stringify({
        id: ranked.user_id,
        name,
        headline: profile.headline ?? "",
        niches: (profile.niches ?? []).map((key) => NICHES[key] ?? key),
        platforms: (profile.platforms ?? []).map((key) => PLATFORMS[key as Platform]?.label ?? key),
        matched_niches: ranked.facts.niche_overlap.map((key) => NICHES[key] ?? key),
        matched_platforms: ranked.facts.platform_overlap.map((key) => PLATFORMS[key as Platform]?.label ?? key),
        campaigns_done: ranked.facts.completed_campaigns,
        on_time: ranked.facts.on_time_rate == null ? null : `${Math.round(ranked.facts.on_time_rate * 100)}%`,
        brand_reviews: ranked.facts.rating_count > 0 ? { average: ranked.facts.rating_average, count: ranked.facts.rating_count } : null,
        steps: outcome.steps.map((step) => ({ from: step.from, action: step.action, amount: formatUsd(step.amount_cents) })),
      }),
    ),
    "",
    "RULES",
    "- Reasons: 2-3 short, concrete lines per creator, from the facts given only. No superlatives, no invented follower counts or results.",
    "- Messages: one per step, in order, 1-2 friendly professional sentences each, written by that agent. Each message must state its step's amount exactly as written, and no other amounts.",
    "- American English.",
    "",
    'Reply with only this JSON: {"creators": [{"id": "...", "reasons": ["..."], "messages": ["..."]}]}',
  ]
    .filter((line) => line !== null)
    .join("\n");

  try {
    const reply = await generateText(
      { prompt, feature: "campaign_match", tier: "fast", userId: campaign.owner_id },
      connection,
    );
    const parsed = extractJsonObject(reply.text) as { creators?: Array<{ id?: string; reasons?: unknown; messages?: unknown }> } | null;
    for (const entry of parsed?.creators ?? []) {
      if (typeof entry.id !== "string") continue;
      const reasons = (Array.isArray(entry.reasons) ? entry.reasons : [])
        .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
        .map((line) => line.trim().slice(0, 200))
        .slice(0, 3);
      const messages = (Array.isArray(entry.messages) ? entry.messages : [])
        .map((line) => (typeof line === "string" ? line.trim().slice(0, 500) : ""));
      if (reasons.length > 0) drafted.reasons.set(entry.id, reasons);
      drafted.messages.set(entry.id, messages);
    }
  } catch (error) {
    // The shortlist stands on its facts; plain copy fills in.
    console.error("[campaigns/match] copy drafting failed", error);
  }
  return drafted;
}

/** Every amount a message mentions, in cents. */
function amountsIn(text: string): number[] {
  return Array.from(text.matchAll(/\$\s?([\d,]+(?:\.\d{1,2})?)/g)).map((match) =>
    Math.round(Number(match[1].replace(/,/g, "")) * 100),
  );
}

export async function runMatchJob(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.campaign_id) throw new PermanentJobError("Match job has no campaign.");
  const campaign = await loadCampaign(job.campaign_id);
  if (!campaign || campaign.status !== "matching") return { skipped: "campaign moved on" };

  const [feePercent, brand, existing, { candidates, profiles }, connection] = await Promise.all([
    getPlatformFeePercent(),
    loadBrand(campaign.owner_id, campaign.brand_id),
    listQuotes(campaign.id),
    openCreators(campaign.owner_id),
    loadModelConnection(campaign.owner_id),
  ]);
  // KAIZORA's fee comes out of the creator's price, so the whole budget can go to the job.
  const ceiling = campaign.budget_cents;
  const today = new Date();

  // Everyone asked before stays out: a creator who declined isn't asked again.
  const ranked = rankCandidates(
    {
      niches: campaign.niches,
      plan: campaign.deliverable_plan,
      rights: campaign.rights,
      ceiling_cents: ceiling,
      due_date: campaign.due_date,
      today,
    },
    candidates,
    { exclude: existing.map((quote) => quote.creator_id), limit: SHORTLIST_SIZE },
  );

  if (ranked.length === 0) {
    const anyOpen = existing.some((quote) => ["ready", "needs_creator", "over_budget"].includes(quote.status));
    if (anyOpen) {
      await transitionCampaign(campaign.id, "matching", { status: "choosing", status_detail: null });
      await logEvent(campaign.id, {
        actor: "agent",
        actorLabel: AGENT_LABELS.matching,
        kind: "no_more_creators",
        message: "No other creators fit right now. Pick from the shortlist, or try again later.",
        visibleTo: "brand",
      });
      return { shortlisted: 0 };
    }
    await updateCampaign(campaign.id, { status_detail: "no_candidates" });
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.matching,
      kind: "no_candidates",
      message: "No creators fit this campaign yet. I'll look again every day — a bigger budget or wider niches find more.",
      visibleTo: "brand",
    });
    return { shortlisted: 0 };
  }

  const people = await peopleById(ranked.map((row) => row.user_id));
  const brandName = brand?.name ?? "the brand";
  const shortlist = ranked.map((row) => {
    const profile = profiles.get(row.user_id)!;
    const price = creatorPrice(profile, campaign.deliverable_plan, campaign.rights, { dueDate: campaign.due_date, today })!;
    const outcome = negotiate({
      ask_cents: price.ask_cents,
      floor_cents: price.floor_cents,
      ceiling_cents: ceiling,
      agent_can_accept: profile.agent_can_accept,
    });
    return { ranked: row, profile, price, outcome, name: people.get(row.user_id)?.display_name ?? "the creator" };
  });

  const copy = await draftMatchCopy(campaign, brandName, shortlist, connection);
  const pieces = expandPlan(campaign.deliverable_plan);
  const summary = `${pieces.length} piece${pieces.length === 1 ? "" : "s"} (${pieces.map((piece) => piece.title).join(", ")})`;
  const startRank = existing.reduce((max, quote) => Math.max(max, quote.rank), 0);
  const now = new Date().toISOString();

  const rows = shortlist.map(({ ranked: row, price, outcome, name }, index) => {
    const drafts = copy.messages.get(row.user_id) ?? [];
    const transcript: TranscriptEntry[] = outcome.steps.map((step, stepIndex) => {
      const drafted = drafts[stepIndex] ?? "";
      // The model's message only stands if every amount in it is this step's.
      const amounts = amountsIn(drafted);
      const usable = drafted && amounts.length > 0 && amounts.every((amount) => amount === step.amount_cents);
      return {
        from: step.from,
        text: usable ? drafted : plainMessage(step, price.ask_cents, { brand: brandName, creator: name }, summary),
        amount_cents: step.amount_cents,
        at: now,
      };
    });
    const priceCents = outcome.price_cents;
    const reasons = copy.reasons.get(row.user_id) ??
      factReasons(row.facts, {
        niche: (key) => NICHES[key] ?? key,
        platform: (key) => PLATFORMS[key as Platform]?.label ?? key,
      });
    return {
      campaign_id: campaign.id,
      creator_id: row.user_id,
      rank: startRank + index + 1,
      match_score: row.score,
      match_reasons: reasons,
      match_facts: row.facts,
      status: outcome.status,
      ask_cents: price.ask_cents,
      floor_cents: price.floor_cents,
      ceiling_cents: ceiling,
      price_cents: priceCents,
      fee_cents: priceCents != null ? feeFor(priceCents, feePercent) : null,
      total_cents: priceCents,
      price_breakdown: { ...price.breakdown, fee_percent: feePercent, counter_cents: outcome.counter_cents },
      transcript,
      negotiated_by_model: connection ? `${connection.provider}:${connection.model}` : "default",
    };
  });

  const { error } = await supabaseAdmin.from("campaign_quotes").upsert(rows, { onConflict: "campaign_id,creator_id" });
  if (error) throw new Error(`Could not save the shortlist: ${error.message}`);

  const moved = await transitionCampaign(campaign.id, "matching", { status: "choosing", status_detail: null });
  if (!moved) {
    // The brand cancelled, or chose its own agent, while this ran: the shortlist isn't open to anyone.
    await supabaseAdmin
      .from("campaign_quotes")
      .update({ status: "not_chosen" })
      .eq("campaign_id", campaign.id)
      .in("status", ["negotiating", "ready", "needs_creator", "over_budget"]);
    return { skipped: "campaign moved on" };
  }

  const agreed = rows.filter((row) => row.status !== "over_budget").length;
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.matching,
    kind: "shortlisted",
    message: `Shortlisted ${rows.length} creator${rows.length === 1 ? "" : "s"}; agents agreed a price with ${agreed}.`,
    visibleTo: "brand",
    data: { creators: rows.map((row) => row.creator_id) },
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `${rows.length} creator${rows.length === 1 ? "" : "s"} ready for ${campaign.name}`,
    body: "Each one comes with a price their agent agreed. Pick one to hire.",
    link: brandLink(campaign.id),
    email: { subject: `Pick a creator for ${campaign.name}`, action: "See the shortlist" },
  });
  return { shortlisted: rows.length, agreed };
}

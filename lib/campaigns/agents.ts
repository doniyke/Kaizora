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
  OPEN_QUOTE_STATUSES,
  PLATFORMS,
  RATE_KEYS,
  rightsSummary,
  type Platform,
  type QuoteStatus,
  type RateKey,
} from "@/lib/campaigns/catalog";
import {
  listQuotes,
  loadBrand,
  loadCampaign,
  loadCreatorProfile,
  peopleById,
  transitionCampaign,
  updateCampaign,
  type BrandRow,
  type CampaignRow,
  type CreatorProfileRow,
  type TranscriptEntry,
} from "@/lib/campaigns/data";
import { INVITES_MAX } from "@/lib/campaigns/directoryRules";
import { AGENT_LABELS, brandLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import {
  factReasons,
  gapMessage,
  matchGap,
  normalizePool,
  pickShortlist,
  scoreCandidate,
  SHORTLIST_SIZE,
  trustReasons,
  type CandidateProfile,
  type MatchCampaign,
  type MatchGap,
  type RankedCandidate,
} from "@/lib/campaigns/matching";
import {
  creatorPrice,
  feeFor,
  negotiate,
  type CreatorPrice,
  type NegotiationOutcome,
  type NegotiationStep,
} from "@/lib/campaigns/pricing";
import { queueCampaignJob } from "@/lib/campaigns/queue";
import { productionOf } from "@/lib/campaigns/remixRules";
import { loadTrust, type Trust } from "@/lib/campaigns/trust";
import { brandPerformance } from "@/lib/campaigns/postMetrics";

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
          // The brand kit kept in the Enterprise workspace (20261129).
          guidelines: brand.guidelines ?? null,
          colors: brand.colors ?? [],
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
  // Creative performance feedback: the brand's best posts so far.
  if (context.brand) context.brand.performance = await brandPerformance(campaign.owner_id, campaign.brand_id).catch(() => []);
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

/** A creator's campaign profile as the matching rules read it. */
function candidateFrom(row: CreatorProfileRow): CandidateProfile {
  return {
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
  };
}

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
  return { profiles, candidates: rows.map(candidateFrom) };
}

function matchCampaignOf(campaign: CampaignRow, today: Date): MatchCampaign {
  return {
    niches: campaign.niches,
    plan: campaign.deliverable_plan,
    rights: campaign.rights,
    // KAIZORA's fee comes out of the creator's price, so the whole budget can go to the job.
    ceiling_cents: campaign.budget_cents,
    due_date: campaign.due_date,
    today,
  };
}

export interface MatchGapView {
  kind: MatchGap["kind"];
  message: string;
  suggested_budget_cents: number | null;
}

async function gapFor(campaign: CampaignRow, candidates: CandidateProfile[], asked: string[], trust: Trust): Promise<MatchGapView> {
  const pool = normalizePool(campaign.creator_pool);
  const gap = matchGap(matchCampaignOf(campaign, new Date()), candidates, { exclude: asked, pool, team: trust.team.keys() });
  return { kind: gap.kind, message: gapMessage(gap, { pool, budget_cents: campaign.budget_cents }), suggested_budget_cents: gap.suggested_budget_cents };
}

/** Why a campaign with nobody on its shortlist has nobody, as things are now. */
export async function currentMatchGap(campaign: CampaignRow): Promise<MatchGapView> {
  const [{ candidates }, quotes, trust] = await Promise.all([openCreators(campaign.owner_id), listQuotes(campaign.id), loadTrust(campaign.owner_id)]);
  return gapFor(campaign, candidates, quotes.map((quote) => quote.creator_id), trust);
}

/**
 * A creator opened to briefs or changed their rates: campaigns that found nobody and that this creator fits
 * are matched again now, not at the next daily look. Returns how many.
 */
export async function lookAgainFor(creatorId: string): Promise<number> {
  const profile = await loadCreatorProfile(creatorId);
  if (!profile?.open_to_briefs) return 0;
  const { data, error } = await supabaseAdmin
    .from("campaigns")
    .select("*")
    .eq("status", "matching")
    .eq("status_detail", "no_candidates")
    .neq("owner_id", creatorId)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(error.message);
  const candidate = candidateFrom(profile);
  const today = new Date();
  let woken = 0;
  for (const campaign of (data ?? []) as CampaignRow[]) {
    if (!scoreCandidate(matchCampaignOf(campaign, today), candidate).eligible) continue;
    if (normalizePool(campaign.creator_pool) === "team_only" && !(await loadTrust(campaign.owner_id)).team.has(creatorId)) continue;
    if ((await listQuotes(campaign.id)).some((quote) => quote.creator_id === creatorId)) continue;
    if (!(await transitionCampaign(campaign.id, "matching", { status_detail: null }))) continue;
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.matching,
      kind: "find_creators",
      message: "A creator who fits just opened to briefs, so I'm looking again.",
      visibleTo: "brand",
    });
    if (await queueCampaignJob({ kind: "campaign_match", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id })) woken += 1;
  }
  return woken;
}

function trustFor(campaign: CampaignRow, trust: Trust) {
  return { invited: campaign.invited_creator_ids ?? [], team: trust.team.keys(), workedWith: trust.workedWith };
}

const LABELS = {
  niche: (key: string) => NICHES[key] ?? key,
  platform: (key: string) => PLATFORMS[key as Platform]?.label ?? key,
};

/** Why an invited creator can't be priced, in the brand's words. */
export function inviteProblem(name: string, skipped: { reason: string; missing?: RateKey[] }): string {
  if (skipped.missing?.length) {
    const kinds = skipped.missing.map((key) => RATE_KEYS[key]?.label.toLowerCase() ?? key).join(" or ");
    return `${name} doesn't take ${kinds} work yet, so their agent can't price this campaign.`;
  }
  if (skipped.reason === "Not taking briefs right now") return `${name} isn't taking briefs right now.`;
  return `${name}'s agent can't price this campaign.`;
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

  const [feePercent, brand, existing, { candidates, profiles }, connection, trust] = await Promise.all([
    getPlatformFeePercent(),
    loadBrand(campaign.owner_id, campaign.brand_id),
    listQuotes(campaign.id),
    openCreators(campaign.owner_id),
    loadModelConnection(campaign.owner_id),
    loadTrust(campaign.owner_id),
  ]);
  const ceiling = campaign.budget_cents;
  const today = new Date();
  const pool = normalizePool(campaign.creator_pool);
  const invited = campaign.invited_creator_ids ?? [];

  // Everyone asked before stays out: a creator who declined isn't asked again. The brand's own
  // choices come first: who it invited, then its own creators and creators whose work it approved.
  const { picks: ranked, skipped, widened } = pickShortlist(matchCampaignOf(campaign, today), candidates, {
    exclude: existing.map((quote) => quote.creator_id),
    pool,
    trust: trustFor(campaign, trust),
    limit: SHORTLIST_SIZE,
  });
  if (skipped.length > 0) {
    const names = await peopleById(skipped.map((row) => row.user_id));
    for (const row of skipped) {
      await logEvent(campaign.id, {
        actor: "agent",
        actorLabel: AGENT_LABELS.matching,
        kind: "invite_skipped",
        message: `Couldn't shortlist an invited creator. ${inviteProblem(names.get(row.user_id)?.display_name ?? "This creator", row)}`,
        visibleTo: "brand",
      });
    }
  }
  // Invites are answered once: on the shortlist, or told why not. Cleared once the shortlist is saved.
  const clearInvites = async () => {
    if (invited.length > 0) await updateCampaign(campaign.id, { invited_creator_ids: [] });
  };
  if (widened && ranked.length > 0) {
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.matching,
      kind: "pool_widened",
      message: trust.team.size > 0
        ? "None of your creators is left for this campaign, so I looked at every creator."
        : "You have no creators on your team yet, so I looked at every creator.",
      visibleTo: "brand",
    });
  }

  if (ranked.length === 0) {
    await clearInvites();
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
      message: `${(await gapFor(campaign, candidates, existing.map((quote) => quote.creator_id), trust)).message} I'll look again as soon as a creator who fits opens to briefs, and every day.`,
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

  const negotiatedBy = connection ? `${connection.provider}:${connection.model}` : "default";
  const built = shortlist.map(({ ranked: row, price, outcome, name }, index) =>
    quoteRowFor({
      campaign,
      row,
      price,
      outcome,
      names: { brand: brandName, creator: name },
      summary,
      drafts: copy.messages.get(row.user_id) ?? [],
      // The brand's own reasons first; the model writes the rest from the facts.
      reasons: copy.reasons.has(row.user_id) ? [...trustReasons(row.facts), ...copy.reasons.get(row.user_id)!] : factReasons(row.facts, LABELS),
      rank: startRank + index + 1,
      feePercent,
      negotiatedBy,
      now,
    }),
  );
  // A creator the brand invited while this ran already has a quote: keep theirs.
  const quotedNow = new Set((await listQuotes(campaign.id)).map((quote) => quote.creator_id));
  const rows = built.filter((row) => !quotedNow.has(row.creator_id));

  if (rows.length > 0) {
    const { error } = await supabaseAdmin.from("campaign_quotes").upsert(rows, { onConflict: "campaign_id,creator_id" });
    if (error) throw new Error(`Could not save the shortlist: ${error.message}`);
  }
  await clearInvites();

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
  const yours = rows.filter((row) => row.match_facts.invited || row.match_facts.on_team || row.match_facts.worked_with).length;
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.matching,
    kind: "shortlisted",
    message: `Shortlisted ${rows.length} creator${rows.length === 1 ? "" : "s"}${yours > 0 ? `, ${yours} of them from your invites, your team or work you approved` : ""}; agents agreed a price with ${agreed}.`,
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


/** One shortlist quote: the agreed price, KAIZORA's fee and the agents' messages. */
function quoteRowFor(input: {
  campaign: CampaignRow;
  row: RankedCandidate;
  price: CreatorPrice;
  outcome: NegotiationOutcome;
  names: { brand: string; creator: string };
  summary: string;
  drafts: string[];
  reasons: string[];
  rank: number;
  feePercent: number;
  negotiatedBy: string;
  now: string;
}) {
  const { campaign, row, price, outcome } = input;
  const transcript: TranscriptEntry[] = outcome.steps.map((step, stepIndex) => {
    const drafted = input.drafts[stepIndex] ?? "";
    // The model's message only stands if every amount in it is this step's.
    const amounts = amountsIn(drafted);
    const usable = drafted && amounts.length > 0 && amounts.every((amount) => amount === step.amount_cents);
    return {
      from: step.from,
      text: usable ? drafted : plainMessage(step, price.ask_cents, input.names, input.summary),
      amount_cents: step.amount_cents,
      at: input.now,
    };
  });
  const priceCents = outcome.price_cents;
  return {
    campaign_id: campaign.id,
    creator_id: row.user_id,
    rank: input.rank,
    match_score: row.score,
    match_reasons: input.reasons,
    match_facts: row.facts,
    status: outcome.status,
    ask_cents: price.ask_cents,
    floor_cents: price.floor_cents,
    ceiling_cents: campaign.budget_cents,
    price_cents: priceCents,
    fee_cents: priceCents != null ? feeFor(priceCents, input.feePercent) : null,
    total_cents: priceCents,
    price_breakdown: { ...price.breakdown, fee_percent: input.feePercent, counter_cents: outcome.counter_cents },
    transcript,
    negotiated_by_model: input.negotiatedBy,
  };
}

const BRIEF_STAGES = ["drafting_brief", "brief_review"];

/**
 * The brand invites a creator by name (from the directory, a profile or its team). Before the brief
 * is approved the invite waits, and the matching agent shortlists them first; after, the agents
 * agree a price at once and the creator goes on the shortlist, to hire or pick like any other.
 */
export async function inviteCreator(
  campaign: CampaignRow,
  creatorId: string,
): Promise<{ queued: true; name: string } | { queued: false; name: string; status: QuoteStatus; price_cents: number | null; counter_cents: number | null }> {
  if (creatorId === campaign.owner_id) throw new CampaignActionError("You can't invite yourself.");
  if (productionOf(campaign) === "agent") {
    throw new CampaignActionError("Your Remix Studio agent is making this campaign, so there's no creator to invite.");
  }
  const [profile, people] = await Promise.all([loadCreatorProfile(creatorId), peopleById([creatorId])]);
  const name = people.get(creatorId)?.display_name ?? "This creator";
  if (!profile) throw new CampaignActionError("This creator doesn't have a campaign profile.", 404);
  if (!profile.open_to_briefs) throw new CampaignActionError(`${name} isn't taking briefs right now.`);

  if (BRIEF_STAGES.includes(campaign.status)) {
    const waiting = campaign.invited_creator_ids ?? [];
    if (waiting.includes(creatorId)) return { queued: true, name };
    if (waiting.length >= INVITES_MAX) throw new CampaignActionError(`You can invite up to ${INVITES_MAX} creators before the brief is approved.`);
    await updateCampaign(campaign.id, { invited_creator_ids: [...waiting, creatorId] });
    await logEvent(campaign.id, {
      actor: "brand",
      kind: "creator_invited",
      message: `Invited ${name}. Their agent prices the campaign as soon as you approve the brief, and they go on the shortlist first.`,
      visibleTo: "brand",
    });
    return { queued: true, name };
  }
  if (campaign.status === "awaiting_creator" || campaign.status === "awaiting_payment") {
    throw new CampaignActionError("You've picked a creator for this campaign. Cancel that request first, or invite them to another campaign.");
  }
  if (campaign.status !== "matching" && campaign.status !== "choosing") {
    throw new CampaignActionError("This campaign already has its creator. Invite them to another campaign.");
  }

  const existing = await listQuotes(campaign.id);
  const prior = existing.find((quote) => quote.creator_id === creatorId);
  if (prior) {
    throw new CampaignActionError(
      OPEN_QUOTE_STATUSES.has(prior.status)
        ? `${name} is already on this campaign's shortlist.`
        : prior.status === "declined"
          ? `${name} declined this campaign.`
          : `${name} was already asked for this campaign.`,
    );
  }

  const today = new Date();
  const [trust, feePercent, brand] = await Promise.all([
    loadTrust(campaign.owner_id),
    getPlatformFeePercent(),
    loadBrand(campaign.owner_id, campaign.brand_id),
  ]);
  const { picks, skipped } = pickShortlist(matchCampaignOf(campaign, today), [candidateFrom(profile)], {
    trust: { ...trustFor(campaign, trust), invited: [creatorId] },
    limit: 0,
  });
  if (skipped.length > 0 || picks.length === 0) throw new CampaignActionError(inviteProblem(name, skipped[0] ?? { reason: "" }));
  const row = picks[0];
  const price = creatorPrice(profile, campaign.deliverable_plan, campaign.rights, { dueDate: campaign.due_date, today })!;
  const outcome = negotiate({
    ask_cents: price.ask_cents,
    floor_cents: price.floor_cents,
    ceiling_cents: campaign.budget_cents,
    agent_can_accept: profile.agent_can_accept,
  });
  const pieces = expandPlan(campaign.deliverable_plan);
  const quote = quoteRowFor({
    campaign,
    row,
    price,
    outcome,
    names: { brand: brand?.name ?? "the brand", creator: name },
    summary: `${pieces.length} piece${pieces.length === 1 ? "" : "s"} (${pieces.map((piece) => piece.title).join(", ")})`,
    drafts: [],
    reasons: factReasons(row.facts, LABELS),
    rank: existing.reduce((max, item) => Math.max(max, item.rank), 0) + 1,
    feePercent,
    negotiatedBy: "default",
    now: today.toISOString(),
  });
  const { error } = await supabaseAdmin.from("campaign_quotes").insert(quote);
  if (error) {
    if (error.code === "23505") throw new CampaignActionError(`${name} is already on this campaign's shortlist.`, 409);
    throw new Error(`Could not add the creator: ${error.message}`);
  }
  // Nobody fit before: the brand has someone to pick now.
  if (campaign.status === "matching" && (campaign.status_detail === "no_candidates" || campaign.status_detail === "match_failed")) {
    await transitionCampaign(campaign.id, "matching", { status: "choosing", status_detail: null });
  }
  await logEvent(campaign.id, {
    actor: "brand",
    kind: "creator_invited",
    message:
      outcome.status === "over_budget"
        ? `Invited ${name}. Their lowest price is ${formatUsd(price.floor_cents)}, above the budget — meet it to go ahead.`
        : `Invited ${name}. Their agent agreed ${formatUsd(outcome.price_cents)}.`,
    visibleTo: "brand",
  });
  return {
    queued: false,
    name,
    status: outcome.status,
    price_cents: outcome.price_cents,
    counter_cents: outcome.status === "over_budget" ? outcome.counter_cents ?? price.floor_cents : null,
  };
}

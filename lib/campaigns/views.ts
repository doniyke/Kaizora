// What each side of a campaign gets to see.
//
// The brand never sees a creator's floor or rate card; the creator never
// sees the brand's budget or ceiling. Previews come as short-lived signed
// URLs; originals only through the download route, and only once released.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { signedUrls } from "@/lib/agency/storage";
import {
  CAMPAIGN_STATUS,
  QUOTE_STATUS,
  rightsSummary,
  type QuoteStatus,
} from "@/lib/campaigns/catalog";
import {
  DELIVERIES_BUCKET,
  listDeliverables,
  listPosts,
  listQuotes,
  listSubmissions,
  loadBrand,
  loadCreatorProfile,
  peopleById,
  type CampaignRow,
  type CreatorProfileRow,
  type DeliverableRow,
  type PaymentRow,
  type SubmissionRow,
} from "@/lib/campaigns/data";
import { currentMatchGap } from "@/lib/campaigns/agents";
import { normalizePool, type MatchFacts } from "@/lib/campaigns/matching";
import { creatorReceives } from "@/lib/campaigns/pricing";
import { remixAvailable, remixWorkView, type RemixWorkView } from "@/lib/campaigns/remix";
import { cancellationView } from "@/lib/campaigns/cancellations";
import { pieceWaitingForAccount, piecesPaidCents } from "@/lib/campaigns/payments";
import { planRemixProblem, productionOf } from "@/lib/campaigns/remixRules";
import { IN_HOUSE_FROM } from "@/lib/campaigns/inHouseRules";
import { makersOf } from "@/lib/campaigns/makers";
import { pilotFeatureProblem } from "@/lib/enterprise/pilotRules";
import { daysBetween, isHistory, madeBy, pieceStats, sumResults, teamInvolved, timeline, type PostNumbers } from "@/lib/campaigns/historyRules";
import { resolveAssetMedia, type AssetMedia } from "@/lib/assetMedia";
import { connectionView, listConnections, socialAvailability } from "@/lib/campaigns/social";
import { listStorefrontDrafts } from "@/lib/campaigns/storefront";
import {
  CREATOR_LEVELS,
  creatorLevel,
  firstPassRate,
  hireAgainRate,
  onTimeRate,
  type CreatorLevel,
} from "@/lib/campaigns/reputation";
import {
  canReview,
  creatorReviews,
  editableUntil,
  loadCampaignReview,
  publicReview,
  type PublicReview,
} from "@/lib/campaigns/reviews";

export interface CreatorCard {
  id: string;
  display_name: string;
  avatar_url: string | null;
  kind: "individual" | "studio";
  headline: string | null;
  niches: string[];
  platforms: string[];
  formats: string[];
  location: string | null;
  languages: string[];
  turnaround_days: number;
  completed_campaigns: number;
  on_time_rate: number | null;
  /** Deliverables the brand approved without asking for changes. */
  first_pass_rate: number | null;
  rating_average: number | null;
  rating_count: number;
  hire_again_rate: number | null;
  level: CreatorLevel;
  level_label: string;
  /** Brands that reviewed them and agreed to be named, latest first. */
  worked_with: string[];
  social_handles: Record<string, string>;
  portfolio: Array<{ id: string; title: string; content_type: string; media: AssetMedia }>;
}

function averageOf(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function reputationOf(profile: CreatorProfileRow | undefined) {
  const stats = {
    completed_campaigns: profile?.completed_campaigns ?? 0,
    on_time_campaigns: profile?.on_time_campaigns ?? 0,
    deliverables_delivered: profile?.deliverables_delivered ?? 0,
    deliverables_first_pass: profile?.deliverables_first_pass ?? 0,
    rating_count: profile?.rating_count ?? 0,
    rating_average: averageOf(profile?.rating_average),
    hire_again_count: profile?.hire_again_count ?? 0,
  };
  const level = creatorLevel(stats);
  return {
    completed_campaigns: stats.completed_campaigns,
    on_time_rate: onTimeRate(stats),
    first_pass_rate: firstPassRate(stats),
    rating_average: stats.rating_count > 0 ? stats.rating_average : null,
    rating_count: stats.rating_count,
    hire_again_rate: hireAgainRate(stats),
    level,
    level_label: CREATOR_LEVELS[level].label,
  };
}

/** The card a brand sees for each creator, built from what's already on their account. */
export async function creatorCards(ids: string[]): Promise<Map<string, CreatorCard>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const cards = new Map<string, CreatorCard>();
  if (unique.length === 0) return cards;

  const [people, { data: profiles }] = await Promise.all([
    peopleById(unique),
    supabaseAdmin.from("creator_campaign_profiles").select("*").in("user_id", unique),
  ]);
  const byUser = new Map(((profiles ?? []) as CreatorProfileRow[]).map((row) => [row.user_id, row]));
  const portfolioIds = Array.from(new Set(((profiles ?? []) as CreatorProfileRow[]).flatMap((row) => row.portfolio_asset_ids ?? [])));
  const { data: assets } = portfolioIds.length
    ? await supabaseAdmin
        .from("assets")
        .select("id, owner_id, title, content_type, storage_path, thumbnail_path, is_public, moderation_status")
        .in("id", portfolioIds)
    : { data: [] };
  const assetById = new Map((assets ?? []).map((asset) => [asset.id as string, asset]));

  for (const id of unique) {
    const profile = byUser.get(id);
    const person = people.get(id);
    cards.set(id, {
      id,
      display_name: person?.display_name ?? "KAIZORA creator",
      avatar_url: person?.avatar_url ?? null,
      kind: profile?.kind ?? "individual",
      headline: profile?.headline ?? null,
      niches: profile?.niches ?? [],
      platforms: profile?.platforms ?? [],
      formats: profile?.formats ?? [],
      location: profile?.location ?? null,
      languages: profile?.languages ?? [],
      turnaround_days: profile?.turnaround_days ?? 7,
      ...reputationOf(profile),
      worked_with: (profile?.worked_with ?? []).slice(0, 6),
      social_handles: profile?.social_handles ?? {},
      portfolio: (profile?.portfolio_asset_ids ?? [])
        .map((assetId) => assetById.get(assetId))
        .filter((asset) => asset && asset.owner_id === id && asset.is_public && asset.moderation_status === "approved")
        .slice(0, 6)
        .map((asset) => ({
          id: asset!.id as string,
          title: (asset!.title as string) ?? "Untitled",
          content_type: (asset!.content_type as string) ?? "image",
          media: resolveAssetMedia(asset as { content_type: string | null; storage_path: string | null; thumbnail_path: string | null }),
        })),
    });
  }
  return cards;
}

/**
 * Deliverables with their versions, previews signed for an hour. The original of an approved piece is
 * available at once: it was paid for when it was approved (Charles 2026-11-16, paid per piece).
 */
async function deliverablesWithVersions(campaignId: string) {
  const [deliverables, submissions] = await Promise.all([listDeliverables(campaignId), listSubmissions(campaignId)]);
  const urls = await signedUrls(
    submissions.flatMap((row) => [row.preview_path, row.thumbnail_path]).filter(Boolean) as string[],
    3600,
    DELIVERIES_BUCKET,
  );
  const versionsFor = (deliverable: DeliverableRow) =>
    submissions
      .filter((row) => row.deliverable_id === deliverable.id)
      .map((row: SubmissionRow) => ({
        id: row.id,
        version: row.version,
        status: row.status,
        file_name: row.file_name,
        mime_type: row.mime_type,
        size_bytes: row.size_bytes,
        width: row.width,
        height: row.height,
        duration_seconds: row.duration_seconds,
        checks: row.checks ?? [],
        note: row.note,
        review: row.review,
        review_notes: row.review_notes,
        reviewed_at: row.reviewed_at,
        source: row.source,
        preview_url: row.preview_path ? urls.get(row.preview_path) ?? null : null,
        thumbnail_url: row.thumbnail_path ? urls.get(row.thumbnail_path) ?? null : null,
        original_available: deliverable.status === "approved" && deliverable.approved_submission_id === row.id,
        created_at: row.created_at,
      }));
  return deliverables.map((deliverable) => ({ ...deliverable, versions: versionsFor(deliverable) }));
}

async function eventsFor(campaignId: string, audience: "brand" | "creator") {
  const { data } = await supabaseAdmin
    .from("campaign_events")
    .select("id, actor, actor_label, kind, message, data, created_at")
    .eq("campaign_id", campaignId)
    .in("visible_to", [audience, "both"])
    .order("created_at", { ascending: false })
    .limit(150);
  return data ?? [];
}

async function rightsFor(campaignId: string) {
  const { data } = await supabaseAdmin
    .from("campaign_rights")
    .select("id, record_number, deliverable_id, submission_id, usage, territory, exclusivity, term_months, starts_at, ends_at, file_sha256, library_asset_id, brand_name, created_at")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  return data ?? [];
}

function campaignSummary(campaign: CampaignRow) {
  return {
    id: campaign.id,
    name: campaign.name,
    goal: campaign.goal,
    status: campaign.status,
    status_label: CAMPAIGN_STATUS[campaign.status].label,
    stage: CAMPAIGN_STATUS[campaign.status].stage,
    status_detail: campaign.status_detail,
    due_date: campaign.due_date,
    revisions_included: campaign.revisions_included,
    rights: campaign.rights,
    rights_summary: rightsSummary(campaign.rights),
    autopilot: campaign.autopilot,
    production: productionOf(campaign),
    creator_pool: normalizePool(campaign.creator_pool),
    brief: campaign.brief,
    deliverable_plan: campaign.deliverable_plan,
    created_at: campaign.created_at,
    hired_at: campaign.hired_at,
    delivered_at: campaign.delivered_at,
    completed_at: campaign.completed_at,
  };
}

export async function brandCampaignView(campaign: CampaignRow) {
  const [brand, quotes, deliverablesBefore, payments, rights, posts, connections, eventsBefore, agency, review, cancellation] = await Promise.all([
    loadBrand(campaign.owner_id, campaign.brand_id),
    listQuotes(campaign.id),
    deliverablesWithVersions(campaign.id),
    supabaseAdmin.from("campaign_payments").select("*").eq("campaign_id", campaign.id).in("status", ["paid", "refunded"]).order("created_at", { ascending: false }),
    rightsFor(campaign.id),
    listPosts(campaign.id),
    listConnections(campaign.owner_id),
    eventsFor(campaign.id, "brand"),
    loadAgencyAccount(campaign.owner_id),
    loadCampaignReview(campaign.id),
    cancellationView(campaign, "brand"),
  ]);
  const invitedIds = campaign.invited_creator_ids ?? [];
  const cards = await creatorCards([...quotes.map((quote) => quote.creator_id), campaign.creator_id ?? "", ...invitedIds]);
  const payment = ((payments.data ?? []) as PaymentRow[])[0] ?? null;
  // Paid per piece as each is approved (Charles 2026-11-16): what has gone to the creator so far.
  const paidSoFar = payment ? await piecesPaidCents(payment.id) : 0;
  const agentMade = productionOf(campaign) === "agent";
  // The brand's own agent: its work on an agent-made campaign, or whether it could take this one over.
  const remix: RemixWorkView | null = agentMade && deliverablesBefore.length > 0 ? await remixWorkView(campaign, campaign.owner_id, brand, deliverablesBefore) : null;
  // A finished result went to delivery while the runs were brought up to date: show it being checked.
  const [deliverables, events] = remix?.moved
    ? await Promise.all([deliverablesWithVersions(campaign.id), eventsFor(campaign.id, "brand")])
    : [deliverablesBefore, eventsBefore];
  const agentOffer = !agentMade && ["brief_review", "matching", "choosing"].includes(campaign.status) && (await remixAvailable())
    ? { problem: planRemixProblem(campaign.deliverable_plan) }
    : null;

  const gap = campaign.status === "matching" && campaign.status_detail === "no_candidates" ? await currentMatchGap(campaign) : null;
  // In-house (Charles 2026-12-04): who makes it, or who could take it over while no creator is hired.
  const production = productionOf(campaign);
  const inHouseOpen = production === "creator" && (IN_HOUSE_FROM as readonly string[]).includes(campaign.status);
  const makers = production === "team" || inHouseOpen ? await makersOf(campaign.owner_id) : [];

  // The campaign this one was started from ("Run it again"), and the ones started from it.
  const linked = (kind: string) =>
    (events as Array<{ kind: string; data: Record<string, unknown> | null }>)
      .filter((event) => event.kind === kind && typeof event.data?.campaign_id === "string")
      .map((event) => ({ id: String(event.data!.campaign_id), name: String(event.data!.campaign_name ?? "A campaign") }));
  const finished = isHistory(campaign.status) || campaign.status === "delivering";
  const creatorName = campaign.creator_id ? cards.get(campaign.creator_id)?.display_name ?? null : null;

  return {
    /** The campaign's record once it's over: who, when, what it cost, how the pieces went, what the posts did. */
    record: finished
      ? {
          made_by: madeBy(production, creatorName, makers.find((person) => person.id === campaign.maker_id)?.name ?? null),
          timeline: timeline(campaign, production),
          days_to_delivery: daysBetween(campaign.created_at, campaign.delivered_at),
          pieces: pieceStats(deliverables),
          team: teamInvolved(events as Array<{ actor: string; actor_label: string | null }>),
          paid_cents: payment && payment.status === "paid" ? payment.total_cents : production === "creator" ? null : 0,
          results: sumResults(posts as Array<{ status: string; metrics?: Partial<PostNumbers> | null }>),
          ran_again: linked("ran_again"),
        }
      : null,
    started_from: linked("started_from")[0] ?? null,
    /** A teammate makes it: who, and who else could. */
    in_house: production === "team" ? { maker: makers.find((person) => person.id === campaign.maker_id) ?? null, makers } : null,
    /** No creator hired yet: the team can take it over. */
    in_house_offer: inHouseOpen ? { makers, problem: pilotFeatureProblem(agency, "in_house") } : null,
    /** Nobody on the shortlist: why, and the budget that would change it. */
    match_gap: gap,
    campaign: {
      ...campaignSummary(campaign),
      product: campaign.product,
      notes: campaign.notes,
      niches: campaign.niches,
      platforms: campaign.platforms,
      budget_cents: campaign.budget_cents,
      posting: campaign.posting,
      brief_approved_at: campaign.brief_approved_at,
      library_import_id: campaign.library_import_id,
    },
    brand,
    quotes: quotes.map((quote) => {
      const counter = (quote.price_breakdown as { counter_cents?: number | null })?.counter_cents ?? null;
      return {
        id: quote.id,
        rank: quote.rank,
        status: quote.status,
        status_label: QUOTE_STATUS[quote.status as QuoteStatus]?.brand ?? quote.status,
        match_score: quote.match_score,
        match_reasons: quote.match_reasons ?? [],
        total_cents: quote.total_cents,
        // Over budget: what meeting the creator's lowest price would cost.
        counter_cents: quote.status === "over_budget" ? counter : null,
        transcript: quote.transcript ?? [],
        expires_at: quote.expires_at,
        creator: cards.get(quote.creator_id) ?? null,
        // Why the brand's own choice put them here (quotes before 20261125 have none of these).
        trust: {
          invited: (quote.match_facts as Partial<MatchFacts>)?.invited === true,
          on_team: (quote.match_facts as Partial<MatchFacts>)?.on_team === true,
          worked_with: Boolean((quote.match_facts as Partial<MatchFacts>)?.worked_with),
        },
      };
    }),
    // Invited before the brief was approved: shortlisted first when matching starts.
    invited: invitedIds.map((creatorId) => ({ id: creatorId, name: cards.get(creatorId)?.display_name ?? "KAIZORA creator" })),
    creator: campaign.creator_id ? cards.get(campaign.creator_id) ?? null : null,
    deliverables,
    cancellation,
    payment: payment
      ? {
          total_cents: payment.total_cents,
          status: payment.status,
          payout_status: payment.payout_status,
          paid_so_far_cents: paidSoFar,
          paid_at: payment.paid_at,
          released_at: payment.released_at,
          refunded_at: payment.refunded_at,
        }
      : null,
    rights,
    posts,
    connections: connections.map(connectionView),
    social_available: socialAvailability(),
    library: agency && agency.status === "active" ? { client: brand?.name ?? null, campaign: campaign.name } : null,
    // The brand's own review of the creator: everything it wrote, show_brand included.
    review: review
      ? {
          ...publicReview(review),
          show_brand: review.show_brand,
          editable_until: editableUntil(review),
          editable: Date.now() < Date.parse(editableUntil(review)),
        }
      : null,
    can_review: canReview(campaign),
    remix: remix?.available ? remix : null,
    agent_offer: agentOffer,
    events,
  };
}

export async function creatorJobView(campaign: CampaignRow, creatorId: string) {
  const [brand, deliverablesBefore, payments, rights, eventsBefore, drafts, quotes, review, cancellation] = await Promise.all([
    loadBrand(campaign.owner_id, campaign.brand_id),
    deliverablesWithVersions(campaign.id),
    supabaseAdmin.from("campaign_payments").select("*").eq("campaign_id", campaign.id).eq("creator_id", creatorId).in("status", ["paid", "refunded"]).order("created_at", { ascending: false }),
    rightsFor(campaign.id),
    eventsFor(campaign.id, "creator"),
    listStorefrontDrafts(creatorId, campaign.id),
    listQuotes(campaign.id),
    loadCampaignReview(campaign.id),
    cancellationView(campaign, "creator"),
  ]);
  const payment = ((payments.data ?? []) as PaymentRow[])[0] ?? null;
  // Paid per piece as each is approved (Charles 2026-11-16): what has gone to the creator so far.
  const paidSoFar = payment ? await piecesPaidCents(payment.id) : 0;
  const quote = quotes.find((row) => row.id === campaign.quote_id) ?? null;
  const remix = campaign.status === "in_production" ? await remixWorkView(campaign, creatorId, brand, deliverablesBefore) : null;
  // A finished result went to delivery while the runs were brought up to date: show it being checked.
  const [deliverables, events] = remix?.moved
    ? await Promise.all([deliverablesWithVersions(campaign.id), eventsFor(campaign.id, "creator")])
    : [deliverablesBefore, eventsBefore];

  return {
    campaign: campaignSummary(campaign),
    brand: brand ? { name: brand.name, website: brand.website, industry: brand.industry } : null,
    quote: quote ? { you_receive_cents: creatorReceives(quote), transcript: quote.transcript ?? [] } : null,
    deliverables,
    cancellation,
    payment: payment
      ? {
          you_receive_cents: creatorReceives(payment),
          status: payment.status,
          // A piece waiting for a payout account shows the "Set up payouts" button.
          payout_status: payment.status === "paid" && (await pieceWaitingForAccount(payment.id)) ? "waiting_for_account" : payment.payout_status,
          paid_so_far_cents: paidSoFar,
          payout_error: payment.payout_status === "waiting_for_account" ? payment.payout_error : null,
          released_at: payment.released_at,
        }
      : null,
    rights,
    storefront: drafts.map((draft) => ({
      id: draft.id,
      submission_id: draft.submission_id,
      status: draft.status,
      reason: draft.reason,
      title: draft.title,
      description: draft.description,
      tags: draft.tags,
      price_cents: draft.price_cents,
      listed_asset_id: draft.listed_asset_id,
    })),
    // The creator sees the brand's name on its review even when it isn't public.
    review: review ? { ...publicReview(review), brand: review.brand_name, public_brand: review.show_brand } : null,
    // Their Remix Studio agent's work on this job (null outside production, or before the migration).
    remix: remix?.available ? remix : null,
    events,
  };
}

/** A creator's full campaign profile — record, level, reviews — for any signed-in brand. */
export async function creatorProfileView(creatorId: string) {
  const [cards, profile, reviews] = await Promise.all([
    creatorCards([creatorId]),
    loadCreatorProfile(creatorId),
    creatorReviews(creatorId),
  ]);
  const card = cards.get(creatorId);
  if (!profile || !card) return null;
  return {
    card: { ...card, worked_with: profile.worked_with ?? [] },
    bio: profile.bio ?? null,
    open_to_briefs: profile.open_to_briefs,
    aspects: {
      quality: averageOf(profile.quality_average),
      communication: averageOf(profile.communication_average),
      brief_fit: averageOf(profile.brief_fit_average),
    },
    deliverables_delivered: profile.deliverables_delivered ?? 0,
    levels: CREATOR_LEVELS,
    reviews: reviews as PublicReview[],
  };
}

/** The creator's Briefs page: what their agent agreed, what's waiting on them, and their jobs. */
export async function creatorBriefsView(creatorId: string) {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: quotes }, { data: jobs }, profile] = await Promise.all([
    supabaseAdmin
      .from("campaign_quotes")
      .select("*")
      .eq("creator_id", creatorId)
      .or(`status.in.(ready,needs_creator,over_budget,requested,confirmed),updated_at.gte.${since}`)
      .order("updated_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("campaigns")
      .select("*")
      .eq("creator_id", creatorId)
      .order("hired_at", { ascending: false })
      .limit(100),
    loadCreatorProfile(creatorId),
  ]);

  const campaignIds = Array.from(new Set((quotes ?? []).map((quote) => quote.campaign_id as string)));
  const { data: campaigns } = campaignIds.length
    ? await supabaseAdmin.from("campaigns").select("*").in("id", campaignIds)
    : { data: [] };
  const campaignById = new Map((campaigns ?? []).map((row) => [row.id as string, row as CampaignRow]));
  const allCampaigns = [...(campaigns ?? []), ...(jobs ?? [])] as CampaignRow[];
  const { data: brands } = await supabaseAdmin
    .from("campaign_brands")
    .select("id, name, industry, website")
    .in("id", Array.from(new Set(allCampaigns.map((row) => row.brand_id).filter(Boolean))) as string[]);
  const brandById = new Map((brands ?? []).map((row) => [row.id as string, row]));

  return {
    profile,
    quotes: (quotes ?? [])
      .filter((quote) => campaignById.has(quote.campaign_id as string))
      .map((quote) => {
        const campaign = campaignById.get(quote.campaign_id as string)!;
        const brand = campaign.brand_id ? brandById.get(campaign.brand_id) : null;
        return {
          id: quote.id,
          status: quote.status,
          status_label: QUOTE_STATUS[quote.status as QuoteStatus]?.creator ?? quote.status,
          price_cents: quote.price_cents,
          you_receive_cents: creatorReceives(quote as { total_cents: number | null; fee_cents: number | null }),
          // Only the creator's own lowest price, never the brand's budget.
          counter_cents: quote.status === "over_budget" ? quote.floor_cents : null,
          transcript: quote.transcript ?? [],
          expires_at: quote.expires_at,
          updated_at: quote.updated_at,
          campaign: {
            id: campaign.id,
            name: campaign.name,
            status: campaign.status,
            due_date: campaign.due_date,
            rights_summary: rightsSummary(campaign.rights),
            revisions_included: campaign.revisions_included,
            brief: campaign.brief
              ? {
                  title: campaign.brief.title,
                  summary: campaign.brief.summary,
                  key_messages: campaign.brief.key_messages,
                  deliverables: campaign.brief.deliverables,
                  timeline: campaign.brief.timeline,
                }
              : null,
          },
          brand: brand ? { name: brand.name, industry: brand.industry, website: brand.website } : null,
        };
      }),
    jobs: ((jobs ?? []) as CampaignRow[]).map((campaign) => ({
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      status_label: CAMPAIGN_STATUS[campaign.status]?.label ?? campaign.status,
      due_date: campaign.due_date,
      hired_at: campaign.hired_at,
      delivered_at: campaign.delivered_at,
      brand: campaign.brand_id ? brandById.get(campaign.brand_id)?.name ?? null : null,
    })),
  };
}

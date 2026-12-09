// Campaign rows, how they're loaded, and the guarded status changes every
// step goes through. Server only — this uses the service role.

import { supabaseAdmin } from "@/lib/supabaseServer";
import type { CampaignBrief } from "@/lib/campaigns/brief";
import {
  normalizePlan,
  normalizeRights,
  type CampaignGoal,
  type CampaignStatus,
  type DeliverableModality,
  type DeliverableStatus,
  type PlannedDeliverable,
  type Platform,
  type QuoteStatus,
  type RightsTerms,
} from "@/lib/campaigns/catalog";
import { normalizePosting, type PostingPlan } from "@/lib/campaigns/posting";
import type { RateCard } from "@/lib/campaigns/pricing";

export const DELIVERIES_BUCKET = "campaign-deliveries";

export interface CampaignRow {
  id: string;
  owner_id: string;
  brand_id: string | null;
  name: string;
  goal: CampaignGoal;
  product: string | null;
  notes: string | null;
  niches: string[];
  platforms: string[];
  deliverable_plan: PlannedDeliverable[];
  budget_cents: number;
  currency: string;
  due_date: string | null;
  revisions_included: number;
  rights: RightsTerms;
  autopilot: boolean;
  /** 'agent': no creator; the Remix Studio agent makes it for the brand. Missing before 20261118 is run. */
  production?: "creator" | "agent" | "team";
  /** The teammate making an in-house campaign (production "team"). */
  maker_id?: string | null;
  /** Who the matching agent shortlists from (matching.ts CreatorPool). Missing before 20261125 is run. */
  creator_pool?: string;
  /** Invited before the brief was approved; the matching agent shortlists them first, then clears it. */
  invited_creator_ids?: string[];
  posting: PostingPlan;
  status: CampaignStatus;
  status_detail: string | null;
  brief: CampaignBrief | null;
  brief_approved_at: string | null;
  brief_model: string | null;
  creator_id: string | null;
  quote_id: string | null;
  hired_at: string | null;
  delivered_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  library_import_id: string | null;
  reminded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BrandRow {
  id: string;
  owner_id: string;
  name: string;
  website: string | null;
  industry: string | null;
  description: string | null;
  audience: string | null;
  voice: string | null;
  /** The brand kit (20261129_enterprise_workspace.sql); absent before it is run. */
  logo_path?: string | null;
  colors?: string[];
  fonts?: string[];
  guidelines?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatorProfileRow {
  user_id: string;
  open_to_briefs: boolean;
  kind: "individual" | "studio";
  headline: string | null;
  niches: string[];
  platforms: string[];
  formats: string[];
  rates: RateCard;
  minimum_cents: number;
  flexibility_percent: number;
  agent_can_accept: boolean;
  turnaround_days: number;
  languages: string[];
  location: string | null;
  portfolio_asset_ids: string[];
  social_handles: Record<string, string>;
  completed_campaigns: number;
  on_time_campaigns: number;
  // Track record and reviews, rebuilt by refresh_creator_reputation()
  // (20261103_campaign_creator_reviews.sql).
  bio?: string | null;
  deliverables_delivered?: number;
  deliverables_first_pass?: number;
  rating_count?: number;
  rating_average?: number | string | null;
  quality_average?: number | string | null;
  communication_average?: number | string | null;
  brief_fit_average?: number | string | null;
  hire_again_count?: number;
  worked_with?: string[];
  created_at: string;
  updated_at: string;
}

export interface TranscriptEntry {
  from: "brand_agent" | "creator_agent" | "brand" | "creator" | "system";
  text: string;
  amount_cents?: number | null;
  at: string;
}

export interface QuoteRow {
  id: string;
  campaign_id: string;
  creator_id: string;
  rank: number;
  match_score: number;
  match_reasons: string[];
  match_facts: Record<string, unknown>;
  status: QuoteStatus;
  ask_cents: number;
  floor_cents: number;
  ceiling_cents: number;
  price_cents: number | null;
  fee_cents: number | null;
  total_cents: number | null;
  price_breakdown: Record<string, unknown>;
  transcript: TranscriptEntry[];
  negotiated_by_model: string | null;
  requested_at: string | null;
  responded_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeliverableRow {
  id: string;
  campaign_id: string;
  position: number;
  title: string;
  format: string;
  modality: DeliverableModality;
  platform: Platform | null;
  aspect: string | null;
  min_seconds: number | null;
  max_seconds: number | null;
  notes: string | null;
  status: DeliverableStatus;
  revision_count: number;
  approved_submission_id: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CheckRecord {
  issue: string;
  blocking: boolean;
  detail: string;
}

export interface SubmissionRow {
  id: string;
  campaign_id: string;
  deliverable_id: string;
  creator_id: string;
  version: number;
  source: "upload" | "kaizora_asset";
  source_asset_id: string | null;
  file_name: string;
  mime_type: string | null;
  size_bytes: number;
  sha256: string | null;
  storage_path: string;
  preview_path: string | null;
  thumbnail_path: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  checks: CheckRecord[];
  status: "processing" | "ready" | "failed" | "superseded";
  status_detail: string | null;
  note: string | null;
  review: "approved" | "changes_requested" | "agent_changes_requested" | null;
  review_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentRow {
  id: string;
  campaign_id: string;
  quote_id: string;
  brand_user_id: string;
  creator_id: string;
  price_cents: number;
  fee_cents: number;
  total_cents: number;
  currency: string;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
  status: "pending" | "paid" | "refunded" | "failed" | "cancelled";
  paid_at: string | null;
  payout_status: "held" | "releasing" | "paid" | "waiting_for_account" | "failed" | "refunded";
  stripe_transfer_id: string | null;
  payout_error: string | null;
  released_at: string | null;
  refunded_at: string | null;
  /** Refunded to the brand so far (a cancellation can refund part of it). */
  refunded_cents?: number;
  /** The creator's payout when a cancellation split the payment; null = their full share. */
  payout_cents?: number | null;
  created_at: string;
  updated_at: string;
}

export interface PostRow {
  id: string;
  campaign_id: string;
  deliverable_id: string;
  owner_id: string;
  platform: Platform;
  method: "auto" | "manual";
  connection_id: string | null;
  caption: string;
  title: string | null;
  scheduled_for: string;
  status: "scheduled" | "posting" | "posted" | "failed" | "cancelled";
  external_id: string | null;
  permalink: string | null;
  visibility_note: string | null;
  error: string | null;
  posted_at: string | null;
  reminded_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Stored JSON read back as valid values, whatever an older row holds. */
function hydrate(row: Record<string, unknown>): CampaignRow {
  const campaign = row as unknown as CampaignRow;
  return {
    ...campaign,
    niches: campaign.niches ?? [],
    platforms: campaign.platforms ?? [],
    deliverable_plan: normalizePlan(campaign.deliverable_plan),
    rights: normalizeRights(campaign.rights),
    posting: normalizePosting(campaign.posting),
  };
}

export async function loadCampaign(id: string): Promise<CampaignRow | null> {
  const { data } = await supabaseAdmin.from("campaigns").select("*").eq("id", id).maybeSingle();
  return data ? hydrate(data) : null;
}

export async function loadOwnedCampaign(ownerId: string, id: string): Promise<CampaignRow | null> {
  const { data } = await supabaseAdmin
    .from("campaigns")
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return data ? hydrate(data) : null;
}

/** A campaign the creator was hired for. */
export async function loadHiredCampaign(creatorId: string, id: string): Promise<CampaignRow | null> {
  const { data } = await supabaseAdmin
    .from("campaigns")
    .select("*")
    .eq("id", id)
    .eq("creator_id", creatorId)
    .maybeSingle();
  return data ? hydrate(data) : null;
}

export async function listOwnedCampaigns(ownerId: string): Promise<CampaignRow[]> {
  const { data } = await supabaseAdmin
    .from("campaigns")
    .select("*")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(200);
  return (data ?? []).map(hydrate);
}

/**
 * Move a campaign on only if it is still where the caller saw it. Two clicks,
 * a webhook racing a redirect, or a job retried after a crash then find the
 * campaign already moved and do nothing.
 */
export async function transitionCampaign(
  id: string,
  from: CampaignStatus | CampaignStatus[],
  patch: Partial<CampaignRow> & { status?: CampaignStatus },
): Promise<CampaignRow | null> {
  const allowed = Array.isArray(from) ? from : [from];
  const { data, error } = await supabaseAdmin
    .from("campaigns")
    .update(patch)
    .eq("id", id)
    .in("status", allowed)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`Could not update the campaign: ${error.message}`);
  return data ? hydrate(data) : null;
}

export async function updateCampaign(id: string, patch: Partial<CampaignRow>): Promise<void> {
  const { error } = await supabaseAdmin.from("campaigns").update(patch).eq("id", id);
  if (error) throw new Error(`Could not update the campaign: ${error.message}`);
}

export async function loadBrand(ownerId: string, brandId: string | null): Promise<BrandRow | null> {
  if (!brandId) return null;
  const { data } = await supabaseAdmin
    .from("campaign_brands")
    .select("*")
    .eq("id", brandId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return (data as BrandRow | null) ?? null;
}

export async function loadCreatorProfile(userId: string): Promise<CreatorProfileRow | null> {
  const { data } = await supabaseAdmin
    .from("creator_campaign_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as CreatorProfileRow | null) ?? null;
}

export async function loadQuote(id: string): Promise<QuoteRow | null> {
  const { data } = await supabaseAdmin.from("campaign_quotes").select("*").eq("id", id).maybeSingle();
  return (data as QuoteRow | null) ?? null;
}

export async function listQuotes(campaignId: string): Promise<QuoteRow[]> {
  const { data } = await supabaseAdmin
    .from("campaign_quotes")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("rank", { ascending: true });
  return (data ?? []) as QuoteRow[];
}

export async function listDeliverables(campaignId: string): Promise<DeliverableRow[]> {
  const { data } = await supabaseAdmin
    .from("campaign_deliverables")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("position", { ascending: true });
  return (data ?? []) as DeliverableRow[];
}

export async function listSubmissions(campaignId: string): Promise<SubmissionRow[]> {
  const { data } = await supabaseAdmin
    .from("campaign_submissions")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("version", { ascending: false });
  return (data ?? []) as SubmissionRow[];
}

export async function loadSubmission(id: string): Promise<SubmissionRow | null> {
  const { data } = await supabaseAdmin.from("campaign_submissions").select("*").eq("id", id).maybeSingle();
  return (data as SubmissionRow | null) ?? null;
}

export async function loadPayment(campaignId: string): Promise<PaymentRow | null> {
  const { data } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("campaign_id", campaignId)
    .in("status", ["paid", "refunded"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as PaymentRow | null) ?? null;
}

export async function listPosts(campaignId: string): Promise<PostRow[]> {
  const { data } = await supabaseAdmin
    .from("campaign_posts")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("scheduled_for", { ascending: true });
  return (data ?? []) as PostRow[];
}

export interface PersonSummary {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

export async function peopleById(ids: Array<string | null | undefined>): Promise<Map<string, PersonSummary>> {
  const unique = Array.from(new Set(ids.filter(Boolean))) as string[];
  const result = new Map<string, PersonSummary>();
  if (unique.length === 0) return result;
  const { data } = await supabaseAdmin.from("profiles").select("id, display_name, avatar_url").in("id", unique);
  for (const row of data ?? []) {
    result.set(row.id, {
      id: row.id,
      display_name: (row.display_name as string | null)?.trim() || "KAIZORA creator",
      avatar_url: (row.avatar_url as string | null) ?? null,
    });
  }
  return result;
}

export async function emailOf(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  return data?.user?.email ?? null;
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://kaizora.ai").replace(/\/$/, "");
}

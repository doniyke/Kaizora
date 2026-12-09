"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { CampaignThread } from "../CampaignThread";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { REDRAFT_NOTE_MAX, type CampaignBrief } from "@/lib/campaigns/brief";
import {
  DELIVERABLE_STATUS,
  formatFor,
  GOALS,
  PLATFORMS,
  type CampaignGoal,
  type CampaignStage,
  type DeliverableStatus,
  type Platform,
} from "@/lib/campaigns/catalog";
import {
  BRIEF_LIST_FIELDS,
  BriefReadOnly,
  CheckList,
  CreatorCard,
  dangerButtonClass,
  inputClass,
  MediaPreview,
  money,
  Notice,
  Panel,
  PayDialog,
  Pill,
  primaryButtonClass,
  relativeTime,
  ReviewCard,
  secondaryButtonClass,
  StageTracker,
  StarInput,
  Transcript,
  type CheckItem,
  type CreatorCardData,
  type FeedEvent,
  type ReviewData,
  type TranscriptLine,
  useLiveData,
} from "../ui";
import { REVIEW_ASPECTS, REVIEW_COMMENT_MAX } from "@/lib/campaigns/reputation";
import { CREATOR_POOLS, type CreatorPool } from "@/lib/campaigns/matching";
import { TrustPills } from "../CreatorPicks";
import { RemixAgentPanel, remixWorking, type RemixWork } from "../RemixAgent";
import { HandOff, InHouseUpload, MakerLine, type Maker } from "../InHouse";
import { CampaignRecord, type CampaignRecordData } from "../CampaignRecord";
import { CancellationPanel, type CancellationState } from "../CancellationPanel";
import { REMIX_STUDIO_HREF } from "@/lib/remix/studioPaths";

interface Version {
  id: string;
  version: number;
  status: "processing" | "ready" | "failed" | "superseded";
  file_name: string;
  mime_type: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  checks: CheckItem[];
  note: string | null;
  review: "approved" | "changes_requested" | "agent_changes_requested" | null;
  review_notes: string | null;
  preview_url: string | null;
  thumbnail_url: string | null;
  original_available: boolean;
  source: "upload" | "kaizora_asset";
  created_at: string;
}

interface Deliverable {
  id: string;
  position: number;
  title: string;
  format: string;
  modality: "video" | "image" | "audio";
  platform: Platform | null;
  aspect: string | null;
  notes: string | null;
  status: DeliverableStatus;
  revision_count: number;
  approved_submission_id: string | null;
  versions: Version[];
}

interface Quote {
  id: string;
  rank: number;
  status: string;
  status_label: string;
  match_score: number;
  match_reasons: string[];
  total_cents: number | null;
  counter_cents: number | null;
  transcript: TranscriptLine[];
  expires_at: string | null;
  creator: CreatorCardData | null;
  /** Why the brand's own choice put them on the shortlist. */
  trust?: { invited: boolean; on_team: boolean; worked_with: boolean };
}

interface Post {
  id: string;
  deliverable_id: string;
  platform: Platform;
  method: "auto" | "manual";
  connection_id: string | null;
  caption: string;
  title: string | null;
  scheduled_for: string;
  status: "scheduled" | "posting" | "posted" | "failed" | "cancelled";
  permalink: string | null;
  visibility_note: string | null;
  error: string | null;
  posted_at: string | null;
  /** How it's doing, read back from the platform (Enterprise: performance feedback). */
  metrics?: { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null } | null;
  metrics_at?: string | null;
  metrics_error?: string | null;
}

interface Connection {
  id: string;
  platform: Platform;
  account_name: string;
  status: string;
}

interface CampaignView {
  /** Cancelling once a creator is hired: the request waiting, or what asking would propose (cancellations.ts). */
  cancellation?: CancellationState;
  campaign: {
    id: string;
    name: string;
    goal: CampaignGoal;
    status: string;
    status_label: string;
    stage: CampaignStage | null;
    status_detail: string | null;
    due_date: string | null;
    revisions_included: number;
    rights_summary: string;
    autopilot: boolean;
    /** "agent": no creator; the brand's Remix Studio agent makes it. "team": a teammate makes it in-house. */
    production: "creator" | "agent" | "team";
    brief: CampaignBrief | null;
    product: string | null;
    budget_cents: number;
    posting: { start_date: string | null; time: string; timezone: string; spacing_hours: number };
    created_at: string;
    /** Who the matching agent shortlists from. */
    creator_pool?: CreatorPool;
  };
  brand: { name: string } | null;
  quotes: Quote[];
  /** Invited before the brief was approved: shortlisted first when matching starts. */
  invited?: Array<{ id: string; name: string }>;
  creator: CreatorCardData | null;
  deliverables: Deliverable[];
  payment: {
    total_cents: number;
    status: string;
    payout_status: string;
    /** Paid to the creator so far: each piece when it's approved. */
    paid_so_far_cents?: number;
    paid_at: string | null;
    released_at: string | null;
    refunded_at: string | null;
  } | null;
  rights: Array<{
    id: string;
    record_number: string;
    deliverable_id: string;
    submission_id: string;
    usage: string;
    territory: string;
    exclusivity: string;
    term_months: number | null;
    starts_at: string;
    ends_at: string | null;
    library_asset_id: string | null;
  }>;
  posts: Post[];
  connections: Connection[];
  social_available: Record<Platform, boolean>;
  library: { client: string | null; campaign: string } | null;
  review: (ReviewData & { show_brand: boolean; editable_until: string; editable: boolean }) | null;
  can_review: boolean;
  /** The brand's agent's work, on a campaign made without a creator. */
  remix: RemixWork | null;
  /** Set while the agent could still take the campaign over; problem says why it can't. */
  agent_offer: { problem: string | null } | null;
  /** Made in-house: who's making it, and who else on the team could. */
  in_house?: { maker: Maker | null; makers: Maker[] } | null;
  /** No creator hired yet: who on the team could make it in-house. */
  in_house_offer?: { makers: Maker[]; problem?: string | null } | null;
  /** Once it's over: the campaign's record (History). */
  record?: CampaignRecordData | null;
  /** "Run it again": the campaign this one was started from. */
  started_from?: { id: string; name: string } | null;
  /** The matching agent found nobody: why, and the budget that would change it. */
  match_gap?: MatchGap | null;
  events: FeedEvent[];
  /** The person reading: reviewers and viewers follow the campaign and talk in the thread; the rest change it. */
  you?: { role: string; person_id?: string; can_edit: boolean; can_review?: boolean; can_send?: boolean };
}

interface MatchGap {
  kind: "nobody_open" | "over_budget" | "no_rate" | "all_asked" | "fits_now";
  message: string;
  suggested_budget_cents: number | null;
}

/** The matching agent is done and has nobody: it waits for a person, or for a creator who fits. */
const ROLE_NAMES: Record<string, string> = { reviewer: "a reviewer", viewer: "a viewer" };

const foundNobody = (view: CampaignView | null) => view?.campaign.status === "matching" && view.campaign.status_detail === "no_candidates";

const AGENTS_WORKING = new Set(["drafting_brief", "matching", "delivering"]);
/** Before a creator is picked: who the shortlist comes from can still change. */
const POOL_EDITABLE = new Set(["drafting_brief", "brief_review", "matching", "choosing"]);
const OPEN_FOR_CHOICE = new Set(["choosing", "awaiting_creator", "awaiting_payment"]);

function isWorking(view: CampaignView | null): boolean {
  if (!view || foundNobody(view)) return false;
  return (
    AGENTS_WORKING.has(view.campaign.status) ||
    view.deliverables.some((row) => row.status === "checking") ||
    view.posts.some((post) => post.status === "posting") ||
    remixWorking(view.remix)
  );
}

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  // While an agent is working (or a delivery is being checked, or a post going out), look again every few seconds.
  const live = useLiveData<CampaignView>(`/api/campaigns/${id}`, (data) => (isWorking(data) ? 5000 : foundNobody(data) ? 30_000 : null));
  const view = live.data;
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? live.error;
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<{ quoteId: string; clientSecret: string; paymentIntentId: string; totalCents: number; name: string } | null>(null);
  const working = isWorking(view);

  async function run(label: string, action: () => Promise<unknown>, done?: string) {
    setBusy(label);
    setNotice(null);
    setError(null);
    try {
      await action();
      if (done) setNotice(done);
      live.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function quoteAction(quote: Quote, action: "hire" | "request" | "cancel_request" | "raise") {
    setBusy(`${action}:${quote.id}`);
    setError(null);
    try {
      const result = await postJson<{ status: string; payment?: { clientSecret: string; paymentIntentId: string; totalCents: number } }>(
        `/api/campaigns/${id}/quotes/${quote.id}`,
        { action },
      );
      if (result.payment) {
        setCheckout({ quoteId: quote.id, ...result.payment, name: quote.creator?.display_name ?? "the creator" });
      } else {
        live.refresh();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function paid() {
    if (!checkout) return;
    const intent = checkout.paymentIntentId;
    setCheckout(null);
    await run(
      "paying",
      () => postJson(`/api/campaigns/${id}/payment`, { payment_intent_id: intent }),
      "Paid. The creator has the brief and production has started.",
    );
  }

  if (!view) {
    return error ? (
      <Notice tone="error">{error}</Notice>
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72 bg-white/10" />
        <Skeleton className="h-72 w-full bg-white/10" />
      </div>
    );
  }

  const { campaign } = view;
  const agentMade = campaign.production === "agent";
  // Made by the brand's own agent or team: no creator, nobody to pay.
  const ownWork = campaign.production !== "creator";
  // Without a creator nobody else's work is in it, so the brand can stop at any point before delivery.
  const cancellable = !["delivering", "delivered", "completed", "cancelled"].includes(campaign.status) &&
    (ownWork || !view.deliverables.some((row) => row.versions.length > 0));
  const canEdit = view.you?.can_edit ?? true;
  const canReview = view.you?.can_review ?? canEdit;
  const statusDetail = campaign.status_detail && !["no_candidates", "match_failed"].includes(campaign.status_detail)
    ? campaign.status_detail
    : null;

  return (
    <div className="space-y-4 md:space-y-6">
      <header className="space-y-3">
        <Link href="/campaigns" className="text-xs text-gray-400 hover:text-white">
          ← Campaigns
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-red-400">{view.brand?.name ?? "Campaign"}</p>
            <h1 className="mt-1 text-2xl md:text-3xl font-semibold">{campaign.name}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {campaign.autopilot && <Pill tone="info">Autopilot</Pill>}
            <Pill tone={campaign.status === "cancelled" ? "bad" : working ? "info" : "neutral"}>
              {working && <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" aria-hidden />}
              {campaign.status_label}
            </Pill>
          </div>
        </div>
        <StageTracker stage={campaign.stage} cancelled={campaign.status === "cancelled"} />
      </header>

      {!canEdit && (
        <Notice>
          You&apos;re following this campaign as {ROLE_NAMES[view.you?.role ?? ""] ?? "a teammate"}: you can read everything
          {canReview ? ", approve delivered pieces or ask for changes," : ""} and talk in the{" "}
          <a href="#thread" className="underline underline-offset-2">thread</a>. Producers and admins make the other changes.
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      {statusDetail && <Notice>{statusDetail}</Notice>}
      {view.started_from && (
        <p className="text-xs text-gray-400">
          Started from{" "}
          <Link href={`/campaigns/${view.started_from.id}`} className="text-white underline-offset-2 hover:underline">
            {view.started_from.name}
          </Link>
          .
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] md:gap-6">
        <div className="min-w-0 space-y-4 md:space-y-6">
          {view.record && <CampaignRecord campaignId={campaign.id} record={view.record} />}
          <BriefSection view={view} busy={busy} run={run} />
          {["matching", "choosing", "awaiting_creator", "awaiting_payment"].includes(campaign.status) && (
            <CreatorsSection view={view} busy={busy} onQuote={quoteAction} run={run} />
          )}
          {canEdit && (view.agent_offer || view.in_house_offer) && !foundNobody(view) && (
            <MakeItYourselves view={view} reviewing={campaign.status === "brief_review"} busy={busy} run={run} />
          )}
          {view.deliverables.length > 0 && <ProductionSection view={view} canEdit={canEdit} canReview={canReview} busy={busy} run={run} />}
          {(campaign.status === "delivered" || campaign.status === "completed") && (
            <>
              <DeliverySection view={view} />
              <ReviewSection view={view} busy={busy} run={run} />
              <PostingSection view={view} busy={busy} run={run} />
            </>
          )}
        </div>

        <aside className="space-y-4 md:space-y-6">
          {/* Reviewers and viewers see the settings but can't change them. */}
          <fieldset disabled={!canEdit} className="min-w-0">
          <Panel title="Details">
            <dl className="space-y-2 text-sm">
              <Row label="Goal" value={GOALS[campaign.goal]?.label ?? campaign.goal} />
              {ownWork ? (
                <>
                  <Row label="Made by" value={agentMade ? "Your Remix Studio agent" : `${view.in_house?.maker?.name ?? "Your team"}, in-house`} />
                  <Row label="Due" value={campaign.due_date ?? "No date set"} />
                  <Row label="Rights" value={agentMade ? "Yours, made from your own files" : "Yours, made in-house"} />
                </>
              ) : (
                <>
                  <Row label="Budget" value={money(campaign.budget_cents)} />
                  <Row label="Due" value={campaign.due_date ?? "No date set"} />
                  <Row label="Rights" value={campaign.rights_summary} />
                  <Row label="Changes included" value={`${campaign.revisions_included} round${campaign.revisions_included === 1 ? "" : "s"}`} />
                </>
              )}
            </dl>
            {!["completed", "cancelled"].includes(campaign.status) && (
              <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-red-500"
                  checked={campaign.autopilot}
                  disabled={busy === "autopilot"}
                  onChange={(e) =>
                    run("autopilot", () => postJson(`/api/campaigns/${id}`, { autopilot: e.target.checked }, "PATCH"))
                  }
                />
                <span>
                  <span className="text-white">Autopilot</span>
                  <span className="block text-xs text-gray-500">Agents handle every step between your approvals.</span>
                </span>
              </label>
            )}
            {!ownWork && POOL_EDITABLE.has(campaign.status) && (
              <label className="mt-4 block text-sm">
                <span className="text-white">Shortlist from</span>
                <select
                  className={`${inputClass} mt-1`}
                  value={campaign.creator_pool ?? "everyone"}
                  disabled={busy === "pool"}
                  onChange={(e) => run("pool", () => postJson(`/api/campaigns/${id}`, { creator_pool: e.target.value }, "PATCH"), "Saved. The next shortlist follows it.")}
                >
                  {(Object.keys(CREATOR_POOLS) as CreatorPool[]).map((key) => (
                    <option key={key} value={key}>{CREATOR_POOLS[key].label}</option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-gray-500">{CREATOR_POOLS[campaign.creator_pool ?? "everyone"].hint}</span>
              </label>
            )}
            {(view.invited ?? []).length > 0 && (
              <p className="mt-3 text-xs text-gray-400">
                Invited: <span className="text-gray-200">{view.invited!.map((person) => person.name).join(", ")}</span>. Shortlisted first when you approve the brief.
              </p>
            )}
            {!ownWork && POOL_EDITABLE.has(campaign.status) && (
              <Link href="/campaigns/creators" className="mt-2 inline-block text-xs text-gray-400 underline-offset-2 hover:text-white hover:underline">
                Invite a creator by name →
              </Link>
            )}
            {view.cancellation && (view.cancellation.open || view.cancellation.preview?.needsAnswer || (campaign.status === "cancelled" && view.cancellation.done)) ? (
              <div className="mt-4">
                <CancellationPanel
                  state={view.cancellation}
                  viewer="brand"
                  busy={busy !== null}
                  send={(action, body, done) => run(`cancellation:${action}`, () => postJson(`/api/campaigns/${id}/actions`, { action, ...body }), done)}
                />
              </div>
            ) : cancellable && (
              <button
                className={`${dangerButtonClass} mt-4 w-full`}
                disabled={busy === "cancel"}
                onClick={() => {
                  if (confirm("Cancel this campaign? If you've paid, you get a full refund.")) {
                    void run("cancel", () => postJson(`/api/campaigns/${id}/actions`, { action: "cancel" }), "Campaign cancelled.");
                  }
                }}
              >
                Cancel campaign
              </button>
            )}
          </Panel>
          </fieldset>

          <CampaignThread campaignId={campaign.id} />

          {view.payment && (
            <Panel title="Payment">
              <dl className="space-y-2 text-sm">
                <Row label="You paid" value={money(view.payment.total_cents)} />
                {view.payment.payout_status === "held" && (view.payment.paid_so_far_cents ?? 0) > 0 && (
                  <Row label="Paid to the creator so far" value={money(view.payment.paid_so_far_cents ?? 0)} />
                )}
                <Row
                  label="Status"
                  value={
                    view.payment.status === "refunded"
                      ? "Refunded"
                      : view.payment.payout_status === "paid"
                        ? "Paid to the creator"
                        : view.payment.payout_status === "held"
                          ? "Held by KAIZORA: each piece is paid to the creator when you approve it"
                          : "Released — the creator's payout is on its way"
                  }
                />
              </dl>
            </Panel>
          )}

        </aside>
      </div>

      {checkout && (
        <PayDialog
          clientSecret={checkout.clientSecret}
          title={`Hire ${checkout.name}`}
          amountCents={checkout.totalCents}
          onPaid={paid}
          onClose={() => setCheckout(null)}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-gray-500">{label}</dt>
      <dd className="text-right text-gray-200">{value}</dd>
    </div>
  );
}

type Run = (label: string, action: () => Promise<unknown>, done?: string) => Promise<void>;

// ── Brief ─────────────────────────────────────────────────────────────────


function BriefSection({ view, busy, run }: { view: CampaignView; busy: string | null; run: Run }) {
  const { campaign } = view;
  const reviewing = campaign.status === "brief_review";
  // The brand's unsaved edits; without any, the brief as saved.
  const [edits, setEdits] = useState<CampaignBrief | null>(null);
  const [open, setOpen] = useState(false);
  const [redrafting, setRedrafting] = useState(false);
  const [redraftNote, setRedraftNote] = useState("");
  const draft = edits ?? campaign.brief;
  const dirty = edits !== null;
  const setDirty = (value: boolean) => {
    if (!value) setEdits(null);
  };

  if (campaign.status === "drafting_brief") {
    return (
      <Panel title="Brief" description="The brief agent is writing it from your campaign and brand details. This usually takes a minute or two.">
        <div className="space-y-2">
          <Skeleton className="h-4 w-2/3 bg-white/10" />
          <Skeleton className="h-4 w-full bg-white/10" />
          <Skeleton className="h-4 w-5/6 bg-white/10" />
        </div>
      </Panel>
    );
  }
  if (!draft) return null;

  const update = (patch: Partial<CampaignBrief>) => setEdits({ ...draft, ...patch });
  const save = () =>
    run("save_brief", async () => {
      await postJson(`/api/campaigns/${campaign.id}`, { brief: draft }, "PATCH");
      setDirty(false);
    }, "Brief saved.");

  if (!reviewing) {
    return (
      <Panel
        title="Brief"
        description={campaign.status === "cancelled" ? undefined : "Approved. The creator works from this."}
        actions={
          <button className={secondaryButtonClass} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </button>
        }
      >
        {open ? <BriefReadOnly brief={draft} /> : <p className="text-sm text-gray-400">{draft.summary}</p>}
      </Panel>
    );
  }

  return (
    <Panel
      title="Review the brief"
      description="Edit anything, then approve it. Creators only see the brief once you pick them."
      actions={
        <>
          <button
            className={secondaryButtonClass}
            disabled={busy !== null}
            onClick={() => setRedrafting(!redrafting)}
          >
            Redraft
          </button>
          <button
            className={primaryButtonClass}
            disabled={busy !== null}
            onClick={() =>
              run("approve", async () => {
                if (dirty) {
                  await postJson(`/api/campaigns/${campaign.id}`, { brief: draft }, "PATCH");
                  setDirty(false);
                }
                await postJson(`/api/campaigns/${campaign.id}/actions`, { action: "approve_brief" });
              }, "Brief approved. The matching agent is finding creators.")
            }
          >
            {busy === "approve" ? "Approving…" : "Approve brief"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {redrafting && (
          <div className="rounded-xl border border-white/10 bg-[#121214] p-4">
            <label className="block text-sm">
              <span className="text-gray-300">What should change? (optional)</span>
              <textarea
                className={`${inputClass} mt-1 min-h-20`}
                value={redraftNote}
                onChange={(e) => setRedraftNote(e.target.value)}
                maxLength={REDRAFT_NOTE_MAX}
                placeholder="For example: shorter summary, less salesy, lead with the ingredients."
                autoFocus
              />
            </label>
            <p className="mt-1 text-xs text-gray-500">
              The brief agent uses this now and remembers it for this brand&apos;s next briefs.
              {dirty ? " A new draft replaces your unsaved edits." : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className={primaryButtonClass}
                disabled={busy !== null}
                onClick={() =>
                  run("redraft", async () => {
                    await postJson(`/api/campaigns/${campaign.id}/actions`, { action: "redraft_brief", note: redraftNote });
                    setDirty(false);
                    setRedrafting(false);
                    setRedraftNote("");
                  })
                }
              >
                {busy === "redraft" ? "Asking…" : "Write a new draft"}
              </button>
              <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => setRedrafting(false)}>
                Never mind
              </button>
            </div>
          </div>
        )}
        <label className="block text-sm">
          <span className="text-gray-300">Title</span>
          <input className={`${inputClass} mt-1`} value={draft.title} onChange={(e) => update({ title: e.target.value })} maxLength={120} />
        </label>
        <label className="block text-sm">
          <span className="text-gray-300">Summary</span>
          <textarea className={`${inputClass} mt-1 min-h-24`} value={draft.summary} onChange={(e) => update({ summary: e.target.value })} />
        </label>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-sm">
            <span className="text-gray-300">Objective</span>
            <textarea className={`${inputClass} mt-1 min-h-16`} value={draft.objective} onChange={(e) => update({ objective: e.target.value })} />
          </label>
          <label className="block text-sm">
            <span className="text-gray-300">Audience</span>
            <textarea className={`${inputClass} mt-1 min-h-16`} value={draft.audience} onChange={(e) => update({ audience: e.target.value })} />
          </label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {BRIEF_LIST_FIELDS.map((field) => (
            <label key={field.key} className="block text-sm">
              <span className="text-gray-300">{field.label}</span>
              <textarea
                className={`${inputClass} mt-1 min-h-20`}
                value={draft[field.key].join("\n")}
                onChange={(e) => update({ [field.key]: e.target.value.split("\n") } as Partial<CampaignBrief>)}
                placeholder="One per line"
              />
            </label>
          ))}
        </div>
        <div>
          <p className="text-sm text-gray-300">Deliverables</p>
          <ul className="mt-2 space-y-2">
            {draft.deliverables.map((piece, index) => (
              <li key={piece.title} className="rounded-xl border border-white/10 p-3 bg-[#121214]">
                <p className="text-sm text-white">{piece.title}</p>
                <textarea
                  className={`${inputClass} mt-2 min-h-16`}
                  value={piece.notes}
                  onChange={(e) => {
                    const deliverables = draft.deliverables.map((row, rowIndex) => (rowIndex === index ? { ...row, notes: e.target.value } : row));
                    update({ deliverables });
                  }}
                  placeholder="What this piece should show"
                />
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-2 rounded-xl border border-white/10 bg-[#121214] p-3 text-xs text-gray-400 md:grid-cols-3">
          <p><span className="text-gray-300">Timeline: </span>{draft.timeline}</p>
          <p><span className="text-gray-300">Rights: </span>{draft.usage}</p>
          <p><span className="text-gray-300">Disclosure: </span>{draft.disclosure}</p>
        </div>
        {dirty && (
          <div className="flex justify-end">
            <button className={secondaryButtonClass} onClick={save} disabled={busy !== null}>
              Save edits
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}

// ── Creators ──────────────────────────────────────────────────────────────

function CreatorsSection({
  view,
  busy,
  onQuote,
  run,
}: {
  view: CampaignView;
  busy: string | null;
  onQuote: (quote: Quote, action: "hire" | "request" | "cancel_request" | "raise") => void;
  run: Run;
}) {
  const { campaign } = view;
  const [openTranscript, setOpenTranscript] = useState<string | null>(null);

  if (foundNobody(view)) return <NobodyFound view={view} busy={busy} run={run} />;

  if (campaign.status === "matching") {
    const stuck = campaign.status_detail === "match_failed";
    return (
      <Panel
        title="Creators"
        description={
          stuck
            ? "The matching agent hit a problem. Try again."
            : campaign.creator_pool === "team_only"
              ? "The matching agent is scoring your creators, and the agents are agreeing a price with the best three."
              : campaign.creator_pool === "team_first"
                ? "The matching agent is looking at your creators first, and the agents are agreeing a price with the best three."
                : "The matching agent is scoring creators, and the agents are agreeing a price with the best three. Creators you invited, keep on your team or approved before come first."
        }
        actions={
          stuck ? (
            <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => run("find", () => postJson(`/api/campaigns/${campaign.id}/actions`, { action: "find_creators" }))}>
              Try again now
            </button>
          ) : undefined
        }
      >
        {!stuck && (
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-48 bg-white/10" />
            ))}
          </div>
        )}
      </Panel>
    );
  }

  const visible = view.quotes.filter((quote) => !["not_chosen", "cancelled"].includes(quote.status));
  const open = visible.filter((quote) => ["ready", "needs_creator", "over_budget", "requested", "confirmed"].includes(quote.status));
  const closed = visible.filter((quote) => !open.includes(quote));

  return (
    <Panel
      title="Pick a creator"
      description="Each price was agreed by the creator's agent within their own rates. That price is all you pay; the creator is paid for each piece when you approve it."
      actions={
        campaign.status === "choosing" ? (
          <div className="flex flex-wrap gap-2">
            <Link href="/campaigns/creators" className={secondaryButtonClass}>
              Invite a creator
            </Link>
            <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => run("find", () => postJson(`/api/campaigns/${campaign.id}/actions`, { action: "find_creators" }), "Looking for more creators.")}>
              Find more creators
            </button>
          </div>
        ) : undefined
      }
    >
      {open.length === 0 && (
        <p className="text-sm text-gray-400">Nobody is left on the shortlist. Find more creators to keep going.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {open.map((quote) => {
          const pending = busy?.endsWith(`:${quote.id}`);
          const otherPicked = OPEN_FOR_CHOICE.has(campaign.status) && campaign.status !== "choosing" && !["requested", "confirmed"].includes(quote.status);
          return (
            <div key={quote.id} className="flex flex-col">
              {quote.creator && (
                <CreatorCard card={quote.creator}>
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs text-gray-400">Fit {quote.match_score}/100</span>
                      {quote.total_cents != null && <span className="text-lg text-white">{money(quote.total_cents)}</span>}
                      {quote.status === "over_budget" && quote.counter_cents != null && (
                        <span className="text-right">
                          <span className="block text-lg text-amber-200">{money(quote.counter_cents)}</span>
                          <span className="block text-[11px] text-gray-500">their lowest</span>
                        </span>
                      )}
                    </div>
                    {quote.trust && <TrustPills invited={quote.trust.invited} onTeam={quote.trust.on_team} workedWith={quote.trust.worked_with} />}
                    <ul className="space-y-1 text-xs text-gray-300">
                      {quote.match_reasons.map((reason, index) => (
                        <li key={index}>· {reason}</li>
                      ))}
                    </ul>
                    <Pill tone={quote.status === "over_budget" ? "warn" : quote.status === "ready" || quote.status === "confirmed" ? "good" : "neutral"}>
                      {quote.status_label}
                    </Pill>
                    {quote.status === "requested" && quote.expires_at && (
                      <p className="text-[11px] text-gray-500">They have until {new Date(quote.expires_at).toLocaleString()} to answer.</p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {(quote.status === "ready" || quote.status === "confirmed") && !otherPicked && (
                        <button className={primaryButtonClass} disabled={busy !== null} onClick={() => onQuote(quote, "hire")}>
                          {pending ? "Opening checkout…" : `Hire for ${money(quote.total_cents)}`}
                        </button>
                      )}
                      {quote.status === "needs_creator" && campaign.status === "choosing" && (
                        <button className={primaryButtonClass} disabled={busy !== null} onClick={() => onQuote(quote, "request")}>
                          Pick {quote.creator?.display_name.split(" ")[0] ?? "them"}
                        </button>
                      )}
                      {quote.status === "over_budget" && campaign.status === "choosing" && quote.counter_cents != null && (
                        <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => onQuote(quote, "raise")}>
                          Meet {money(quote.counter_cents)}
                        </button>
                      )}
                      {quote.status === "requested" && (
                        <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => onQuote(quote, "cancel_request")}>
                          Cancel request
                        </button>
                      )}
                      <button className="text-xs text-gray-400 hover:text-white" onClick={() => setOpenTranscript(openTranscript === quote.id ? null : quote.id)}>
                        {openTranscript === quote.id ? "Hide the agents' messages" : "How the price was agreed"}
                      </button>
                    </div>
                    {openTranscript === quote.id && <Transcript lines={quote.transcript} viewer="brand" />}
                  </div>
                </CreatorCard>
              )}
            </div>
          );
        })}
      </div>
      {closed.length > 0 && (
        <div className="mt-4 border-t border-white/5 pt-3">
          <p className="text-xs text-gray-500">Earlier on the shortlist</p>
          <ul className="mt-2 space-y-1 text-xs text-gray-400">
            {closed.map((quote) => (
              <li key={quote.id}>
                {quote.creator?.display_name ?? "Creator"} — {quote.status_label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

/**
 * Nobody fits: the true reason, and what gets the campaign made anyway (Charles 2026-11-30: "How do we work
 * around this"; "If the agent can't find a creator whats the backup plan"). The best way forward comes first.
 */
function NobodyFound({ view, busy, run }: { view: CampaignView; busy: string | null; run: Run }) {
  const { campaign, match_gap: gap, agent_offer: offer } = view;
  const [budget, setBudget] = useState("");
  const [copied, setCopied] = useState(false);
  const lookAgain = () => postJson(`/api/campaigns/${campaign.id}/actions`, { action: "find_creators" });
  const suggested = gap?.suggested_budget_cents ?? null;
  const dollars = budget.trim() ? Number(budget) : suggested !== null ? Math.ceil(suggested / 100) : NaN;
  const agentCanMakeIt = offer && !offer.problem;

  return (
    <Panel
      title="No creator for this one yet"
      description={`${gap?.message ?? "No creator fits this campaign yet."} I keep looking: as soon as a creator who fits opens to briefs, they're on your shortlist and you get a notification.`}
      actions={
        <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => run("find", lookAgain)}>
          {busy === "find" ? "Looking…" : "Look again now"}
        </button>
      }
    >
      <p className="text-sm font-medium text-white">You don&apos;t have to wait:</p>
      <ul className="mt-3 divide-y divide-white/[0.06] rounded-xl border border-white/[0.08]">
        {suggested !== null && (
          <WayForward title="Raise the budget" text={`${money(suggested)} is the least a creator who fits would take for this job.`}>
            <div className="flex items-center gap-2">
              <span className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">$</span>
                <input
                  className={`${inputClass} w-28 pl-6`}
                  type="number"
                  min={25}
                  aria-label="New budget in dollars"
                  value={budget || String(Math.ceil(suggested / 100))}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </span>
              <button
                className={primaryButtonClass}
                disabled={busy !== null || !(dollars >= 25)}
                onClick={() =>
                  run("budget", async () => {
                    await postJson(`/api/campaigns/${campaign.id}`, { budget_cents: Math.round(dollars * 100) }, "PATCH");
                    await lookAgain();
                  }, "Budget changed. The matching agent is looking again.")
                }
              >
                {busy === "budget" ? "Saving…" : "Change it and look again"}
              </button>
            </div>
          </WayForward>
        )}
        {view.in_house_offer && !view.in_house_offer.problem && (view.you?.can_edit ?? true) && view.in_house_offer.makers.length > 0 && (
          <WayForward title="Make it in-house" text="Someone on your team makes each piece and uploads it here. The check agent and your approvals work the same; nobody is paid.">
            <HandOff campaignId={campaign.id} makers={view.in_house_offer.makers} personId={view.you?.person_id} reviewing={false} busy={busy} run={run} />
          </WayForward>
        )}
        {agentCanMakeIt && (
          <WayForward title="Make it with your own agent" text="Your Remix Studio agent makes every piece from your product photos and footage, on your Remix credits. You approve each one, and nobody else is paid.">
            <MakeWithAgentButton campaignId={campaign.id} busy={busy} run={run} primary={suggested === null} />
          </WayForward>
        )}
        {campaign.creator_pool === "team_only" && (
          <WayForward title="Let every creator see it" text="This campaign is for your own creators only.">
            <button
              className={secondaryButtonClass}
              disabled={busy !== null}
              onClick={() =>
                run("pool", async () => {
                  await postJson(`/api/campaigns/${campaign.id}`, { creator_pool: "everyone" }, "PATCH");
                  await lookAgain();
                }, "The matching agent is looking at every creator.")
              }
            >
              Open it to everyone
            </button>
          </WayForward>
        )}
        <WayForward title="Bring a creator you know" text="Send them this link. Once they set a rate and open to briefs, your agent finds them by itself.">
          <div className="flex flex-wrap gap-2">
            <button
              className={secondaryButtonClass}
              onClick={async () => {
                await navigator.clipboard.writeText(`${window.location.origin}/creator/briefs/profile`);
                setCopied(true);
                setTimeout(() => setCopied(false), 2500);
              }}
            >
              {copied ? "Copied" : "Copy the link"}
            </button>
            {gap?.kind !== "nobody_open" && (
              <Link href="/campaigns/creators" className={secondaryButtonClass}>
                Browse creators
              </Link>
            )}
          </div>
        </WayForward>
      </ul>
    </Panel>
  );
}

function WayForward({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm text-white">{title}</p>
        <p className="mt-0.5 text-xs text-gray-400">{text}</p>
      </div>
      {children}
    </li>
  );
}

// ── Production ────────────────────────────────────────────────────────────

const STATUS_TONE: Record<DeliverableStatus, "neutral" | "good" | "warn" | "info"> = {
  todo: "neutral",
  checking: "info",
  in_review: "warn",
  changes_requested: "neutral",
  approved: "good",
};

function ProductionSection({ view, canEdit, canReview, busy, run }: { view: CampaignView; canEdit: boolean; canReview: boolean; busy: string | null; run: Run }) {
  const { campaign } = view;
  const approved = view.deliverables.filter((row) => row.status === "approved").length;
  const inHouse = campaign.production === "team" && campaign.status === "in_production";
  return (
    <Panel
      title="Production"
      description={
        campaign.status === "in_production"
          ? campaign.production !== "creator"
            ? `${approved} of ${view.deliverables.length} approved. ${campaign.production === "agent" ? "Your agent's work from your own files" : "Your team's work"} isn't watermarked; approve each one when it's right.`
            : `${approved} of ${view.deliverables.length} approved. Previews are watermarked; each original unlocks when you approve it.`
          : `${approved} of ${view.deliverables.length} approved.`
      }
    >
      {view.creator && campaign.status === "in_production" && (
        <p className="mb-4 text-xs text-gray-400">
          {view.creator.display_name} is working on it{campaign.due_date ? `, due ${campaign.due_date}` : ""}. The check agent looks at every
          version first{campaign.autopilot ? " and sends back anything that won't work on the platform" : ""}.
        </p>
      )}
      {campaign.production === "agent" && campaign.status === "in_production" && (
        <p className="mb-4 text-xs text-gray-400">
          Your Remix Studio agent makes each deliverable from your own files, on your Remix credits. Every result goes through the check
          agent, then comes to you to approve or send back with changes. Nobody else is paid.
        </p>
      )}
      {inHouse && view.in_house && (
        <MakerLine
          campaignId={campaign.id}
          maker={view.in_house.maker}
          makers={view.in_house.makers}
          personId={view.you?.person_id}
          canEdit={canEdit}
          busy={busy}
          run={run}
        />
      )}
      <div className="space-y-4">
        {view.deliverables.map((deliverable) => (
          <DeliverableCard
            key={deliverable.id}
            campaignId={campaign.id}
            deliverable={deliverable}
            revisionsIncluded={campaign.revisions_included}
            remix={campaign.production === "agent" && campaign.status === "in_production" ? view.remix : null}
            inHouse={inHouse && (view.you?.can_send ?? false)}
            ownWork={campaign.production !== "creator"}
            canReview={canReview}
            busy={busy}
            run={run}
          />
        ))}
      </div>
    </Panel>
  );
}

function DeliverableCard({
  campaignId,
  deliverable,
  revisionsIncluded,
  remix,
  inHouse = false,
  ownWork = false,
  canReview = true,
  busy,
  run,
}: {
  campaignId: string;
  deliverable: Deliverable;
  revisionsIncluded: number;
  /** Set on a campaign the brand's agent makes. */
  remix: RemixWork | null;
  /** This person sends pieces for an in-house campaign. */
  inHouse?: boolean;
  /** Made by the brand's agent or team: no agreed rounds of changes. */
  ownWork?: boolean;
  /** Reviewers and editors decide on pieces; viewers only look. */
  canReview?: boolean;
  busy: string | null;
  run: Run;
}) {
  const latest = deliverable.versions[0] ?? null;
  const [shown, setShown] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [asking, setAsking] = useState(false);
  const current = deliverable.versions.find((version) => version.id === shown) ?? latest;
  const reviewable = canReview && latest && deliverable.status === "in_review" && latest.status === "ready" && !latest.review && current?.id === latest.id;
  const format = formatFor(deliverable.format);

  return (
    <div className="rounded-2xl border border-white/10 p-4 bg-[#121214]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-white">{deliverable.title}</p>
          <p className="text-[11px] text-gray-500">
            {[format?.platform ? PLATFORMS[format.platform].label : null, deliverable.aspect, format?.maxSeconds && deliverable.modality !== "image" ? `up to ${format.maxSeconds} s` : null]
              .filter(Boolean)
              .join(" · ")}
            {deliverable.revision_count > 0 && (ownWork ? ` · ${deliverable.revision_count} round${deliverable.revision_count === 1 ? "" : "s"} of changes` : ` · ${deliverable.revision_count} of ${revisionsIncluded} rounds of changes used`)}
          </p>
        </div>
        <Pill tone={STATUS_TONE[deliverable.status]}>{DELIVERABLE_STATUS[deliverable.status].label}</Pill>
      </div>

      {!current ? (
        <p className="mt-3 text-xs text-gray-500">Nothing delivered yet.</p>
      ) : (
        <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
          <div>
            {current.status === "processing" ? (
              <div className="flex aspect-video items-center justify-center rounded-xl border border-white/10 text-xs text-gray-400 bg-[#121214]">
                The check agent is looking at version {current.version}…
              </div>
            ) : (
              <MediaPreview url={current.preview_url} thumbnailUrl={current.thumbnail_url} mimeType={current.mime_type} title={`${deliverable.title} v${current.version}`} />
            )}
          </div>
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {deliverable.versions.map((version) => (
                <button
                  key={version.id}
                  onClick={() => setShown(version.id)}
                  className={`rounded-full border px-2 py-0.5 ${version.id === current.id ? "border-red-500 text-white" : "border-white/15 text-gray-400"}`}
                >
                  v{version.version}
                </button>
              ))}
            </div>
            <p className="text-gray-500">
              {current.width && current.height ? `${current.width}×${current.height}` : null}
              {current.duration_seconds ? ` · ${Math.round(Number(current.duration_seconds))} s` : null}
              {` · sent ${relativeTime(current.created_at)}`}
              {current.source === "kaizora_asset" ? " · made on KAIZORA" : null}
            </p>
            {current.note && <p className="whitespace-pre-line text-gray-300">“{current.note}”</p>}
            {current.status !== "processing" && (
              <div>
                <p className="mb-1 text-gray-500">Check agent</p>
                <CheckList checks={current.checks} />
              </div>
            )}
            {current.review && (
              <div className="rounded-lg border border-white/10 bg-[#121214] p-2">
                <p className="text-gray-400">
                  {current.review === "approved" ? "Approved" : current.review === "agent_changes_requested" ? "Sent back by the check agent" : "You asked for changes"}
                </p>
                {current.review_notes && <p className="mt-1 whitespace-pre-line text-gray-300">{current.review_notes}</p>}
              </div>
            )}
            {current.original_available && (
              <button
                className={secondaryButtonClass}
                onClick={async () => {
                  const { url } = await agencyFetch<{ url: string }>(`/api/campaigns/${campaignId}/submissions/${current.id}?file=original`);
                  window.open(url, "_blank", "noopener");
                }}
              >
                Download original
              </button>
            )}
            {reviewable && !asking && (
              <div className="flex flex-wrap gap-2">
                <button
                  className={primaryButtonClass}
                  disabled={busy !== null}
                  onClick={() =>
                    run(`review:${latest!.id}`, () => postJson(`/api/campaigns/${campaignId}/submissions/${latest!.id}`, { decision: "approve" }), `${deliverable.title} approved.`)
                  }
                >
                  Approve
                </button>
                <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => setAsking(true)}>
                  Ask for changes
                </button>
              </div>
            )}
            {reviewable && asking && (
              <div className="space-y-2">
                <textarea className={`${inputClass} min-h-20`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What should change?" autoFocus />
                {!ownWork && deliverable.revision_count >= revisionsIncluded && (
                  <p className="text-amber-200">You&apos;ve used the {revisionsIncluded} round(s) agreed. The creator can still take this on, but doesn&apos;t have to.</p>
                )}
                <div className="flex gap-2">
                  <button
                    className={primaryButtonClass}
                    disabled={busy !== null || !notes.trim()}
                    onClick={() =>
                      run(`review:${latest!.id}`, async () => {
                        const result = await postJson<{ remix_error?: string }>(`/api/campaigns/${campaignId}/submissions/${latest!.id}`, { decision: "changes", notes });
                        setAsking(false);
                        setNotes("");
                        // The change request is recorded either way; this says the agent didn't start on it.
                        if (result.remix_error) throw new Error(result.remix_error);
                      }, remix ? "Sent to your agent. It's making a new version." : ownWork ? "Sent back with your notes." : "Sent to the creator.")
                    }
                  >
                    Send
                  </button>
                  <button className={secondaryButtonClass} onClick={() => setAsking(false)}>
                    Back
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {inHouse && deliverable.status !== "approved" && deliverable.status !== "checking" && (
        <InHouseUpload campaignId={campaignId} deliverable={deliverable} hasVersion={deliverable.versions.length > 0} busy={busy} run={run} />
      )}
      {remix && deliverable.status !== "approved" && (
        <RemixAgentPanel
          work={remix}
          deliverableId={deliverable.id}
          maker="brand"
          canStart={deliverable.status !== "checking" && !reviewable}
          busy={busy}
          run={run}
          onStart={(body) => postJson(`/api/campaigns/${campaignId}/remix`, { action: "start", ...body })}
          onSend={(runId) => postJson(`/api/campaigns/${campaignId}/remix`, { action: "send", run_id: runId })}
        />
      )}
    </div>
  );
}

// ── Make it yourselves instead ────────────────────────────────────────────

function MakeItYourselves({ view, reviewing, busy, run }: { view: CampaignView; reviewing: boolean; busy: string | null; run: Run }) {
  const { campaign, agent_offer: agent, in_house_offer: team } = view;
  return (
    <Panel
      title="Or make it yourselves"
      description="No creator: your own team or your Remix Studio agent makes every piece. The check agent and your approvals work the same, and nobody else is paid."
    >
      {reviewing && <p className="mb-3 text-xs text-gray-500">Either one approves the brief as it is saved now.</p>}
      <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08]">
        {team && team.makers.length > 0 && (
          <WayForward title="Make it in-house" text={team.problem ?? "Hand it to someone on your team. They upload each piece here and hear about every decision."}>
            {!team.problem && <HandOff campaignId={campaign.id} makers={team.makers} personId={view.you?.person_id} reviewing={reviewing} busy={busy} run={run} />}
          </WayForward>
        )}
        {agent && (
          <WayForward
            title="Make it with your own agent"
            text={agent.problem ? `${agent.problem} Take it out of the plan to use the agent.` : "Your Remix Studio agent makes each piece from your product photos and footage, on your Remix credits."}
          >
            {!agent.problem && <MakeWithAgentButton campaignId={campaign.id} busy={busy} run={run} />}
          </WayForward>
        )}
      </ul>
    </Panel>
  );
}

function MakeWithAgentButton({ campaignId, busy, run, primary = false }: { campaignId: string; busy: string | null; run: Run; primary?: boolean }) {
  return (
    <button
      className={primary ? primaryButtonClass : secondaryButtonClass}
      disabled={busy !== null}
      onClick={() => {
        if (confirm("Make this campaign with your Remix Studio agent instead of hiring a creator? Any creator offers are closed.")) {
          void run(
            "produce_with_agent",
            () => postJson(`/api/campaigns/${campaignId}/actions`, { action: "produce_with_agent" }),
            "Your agent is ready. Pick your files on each deliverable to start.",
          );
        }
      }}
    >
      {busy === "produce_with_agent" ? "Setting up…" : "Make it with my agent"}
    </button>
  );
}

// ── Delivery ──────────────────────────────────────────────────────────────

function DeliverySection({ view }: { view: CampaignView }) {
  const titles = new Map(view.deliverables.map((row) => [row.id, row.title]));
  return (
    <Panel
      title="Delivered"
      description={
        view.library
          ? `Originals are unlocked, and filed in your library under ${view.library.client ?? "this client"} › ${view.library.campaign}.`
          : "Originals are unlocked. Download them from each deliverable above."
      }
      actions={
        view.library ? (
          <Link href="/agency/library" className={secondaryButtonClass}>
            Open the library
          </Link>
        ) : undefined
      }
    >
      <p className="mb-2 text-xs text-gray-500">Rights records</p>
      <ul className="divide-y divide-white/5 text-sm">
        {view.rights.map((record) => (
          <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-white">{titles.get(record.deliverable_id) ?? "Deliverable"}</span>
            <span className="text-xs text-gray-400">
              {record.record_number} · {view.campaign.production === "agent" ? "made by your agent from your files" : view.campaign.production === "team" ? "made in-house by your team" : view.campaign.rights_summary} · from{" "}
              {new Date(record.starts_at).toLocaleDateString()}
              {record.ends_at ? ` to ${new Date(record.ends_at).toLocaleDateString()}` : ", no end date"}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-gray-500">
        Want more from this work? Make variations of your own in the{" "}
        <Link href={REMIX_STUDIO_HREF} className="text-gray-300 underline hover:text-white">
          Remix Studio
        </Link>
        .
      </p>
    </Panel>
  );
}

// ── Review ────────────────────────────────────────────────────────────────

function ReviewSection({ view, busy, run }: { view: CampaignView; busy: string | null; run: Run }) {
  const { campaign, review, creator } = view;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => ({
    overall: review?.overall ?? 0,
    quality: review?.quality ?? 0,
    communication: review?.communication ?? 0,
    brief_fit: review?.brief_fit ?? 0,
    would_hire_again: review?.would_hire_again ?? (null as boolean | null),
    comment: review?.comment ?? "",
    show_brand: review?.show_brand ?? true,
  }));
  if (!view.can_review || !creator) return null;

  const name = creator.display_name.split(" ")[0] || "the creator";
  const brandName = view.brand?.name ?? "your brand";
  const editable = review?.editable ?? false;
  const complete =
    form.overall > 0 && form.quality > 0 && form.communication > 0 && form.brief_fit > 0 && form.would_hire_again !== null;

  if (review && !editing) {
    return (
      <Panel
        title={`Your review of ${name}`}
        description={
          review.show_brand
            ? `Public on ${name}'s profile, with ${brandName} named as a brand they've worked with.`
            : `Public on ${name}'s profile, without ${brandName}'s name.`
        }
        actions={
          editable ? (
            <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => setEditing(true)}>
              Edit review
            </button>
          ) : undefined
        }
      >
        <ReviewCard review={{ ...review, brand: brandName }} creatorName={name} />
        {editable && (
          <p className="mt-2 text-[11px] text-gray-500">You can change it until {new Date(review.editable_until).toLocaleDateString()}.</p>
        )}
      </Panel>
    );
  }

  return (
    <Panel
      title={`How did ${name} do?`}
      description={`Your review goes on ${name}'s campaign profile and helps the matching agent shortlist the right creators for every brand. Only brands who hired and paid can review.`}
    >
      <div className="space-y-3">
        <StarInput label="Overall" value={form.overall} onChange={(value) => setForm({ ...form, overall: value })} />
        <div className="space-y-2 border-t border-white/5 pt-3">
          {(Object.keys(REVIEW_ASPECTS) as Array<keyof typeof REVIEW_ASPECTS>).map((key) => (
            <StarInput key={key} label={REVIEW_ASPECTS[key].label} value={form[key]} onChange={(value) => setForm({ ...form, [key]: value })} />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-3">
          <span className="text-sm text-gray-200">Would you hire {name} again?</span>
          <span className="flex gap-2" role="radiogroup" aria-label={`Would you hire ${name} again?`}>
            {[
              { value: true, label: "Yes" },
              { value: false, label: "No" },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                role="radio"
                aria-checked={form.would_hire_again === option.value}
                onClick={() => setForm({ ...form, would_hire_again: option.value })}
                className={`rounded-full border px-4 py-1 text-sm transition-colors ${
                  form.would_hire_again === option.value ? "border-red-400 bg-red-500/20 text-white" : "border-white/15 text-gray-300 hover:border-white/30"
                }`}
              >
                {option.label}
              </button>
            ))}
          </span>
        </div>
        <label className="block text-sm">
          <span className="text-gray-200">What should other brands know?</span>
          <textarea
            className={`${inputClass} mt-1 min-h-24`}
            value={form.comment}
            maxLength={REVIEW_COMMENT_MAX}
            onChange={(e) => setForm({ ...form, comment: e.target.value })}
            placeholder="How the work landed, how they handled feedback, what they're best at."
          />
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-red-500" checked={form.show_brand} onChange={(e) => setForm({ ...form, show_brand: e.target.checked })} />
          <span>
            <span className="text-gray-200">Show {brandName} on {name}&apos;s profile</span>
            <span className="block text-xs text-gray-500">Listed as a brand they&apos;ve worked with. Untick for confidential client work.</span>
          </span>
        </label>
        <p className="text-[11px] text-gray-500">
          KAIZORA adds what it measured on this job — on time, deliverables approved first time — next to your review.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className={primaryButtonClass}
            disabled={!complete || busy !== null}
            onClick={() =>
              run(
                "review",
                async () => {
                  await postJson(`/api/campaigns/${campaign.id}/review`, form);
                  setEditing(false);
                },
                review ? "Review updated." : `Thanks — your review is on ${name}'s profile.`,
              )
            }
          >
            {busy === "review" ? "Saving…" : review ? "Save review" : "Post review"}
          </button>
          {editing && (
            <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}

// ── Posting ───────────────────────────────────────────────────────────────

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function PostingSection({ view, busy, run }: { view: CampaignView; busy: string | null; run: Run }) {
  const { campaign } = view;
  const approved = view.deliverables.filter((row) => row.status === "approved");
  const titles = new Map(view.deliverables.map((row) => [row.id, row]));
  const [form, setForm] = useState(() => ({
    deliverable_id: approved[0]?.id ?? "",
    platform: "" as Platform | "",
    connection_id: "",
    caption: "",
    when: toLocalInput(new Date(Date.now() + 3_600_000).toISOString()),
  }));
  const selected = titles.get(form.deliverable_id);
  const platform = (selected?.platform ?? form.platform) || null;
  const accounts = view.connections.filter((connection) => connection.platform === platform && connection.status === "active");

  const schedule = () =>
    run("schedule", async () => {
      await postJson(`/api/campaigns/${campaign.id}/posts`, {
        deliverable_id: form.deliverable_id,
        platform,
        connection_id: form.connection_id || null,
        caption: form.caption || undefined,
        scheduled_for: new Date(form.when).toISOString(),
      });
      setForm({ ...form, caption: "" });
    }, "Post scheduled.");

  return (
    <Panel
      title="Posting"
      description="The posting agent publishes through your connected accounts. Without one, you get a reminder when it's time, with the file and caption ready."
      actions={
        <>
          <Link href="/campaigns/social" className={secondaryButtonClass}>
            Social accounts
          </Link>
          <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => run("plan", () => postJson(`/api/campaigns/${campaign.id}/posts`, { plan: true }), "The posting agent planned the posts.")}>
            Plan posts for me
          </button>
        </>
      }
    >
      {view.posts.length === 0 ? (
        <p className="text-sm text-gray-400">No posts scheduled yet.</p>
      ) : (
        <ul className="space-y-3">
          {view.posts.map((post) => (
            <PostRow key={post.id} campaignId={campaign.id} post={post} title={titles.get(post.deliverable_id)?.title ?? "Deliverable"} deliverable={titles.get(post.deliverable_id)} busy={busy} run={run} />
          ))}
        </ul>
      )}

      {approved.length > 0 && (
        <div className="mt-5 rounded-2xl border border-white/10 p-4 bg-[#121214]">
          <p className="text-sm text-white">Schedule a post</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="text-sm">
              <span className="text-gray-300">What</span>
              <select className={`${inputClass} mt-1`} value={form.deliverable_id} onChange={(e) => setForm({ ...form, deliverable_id: e.target.value, connection_id: "" })}>
                {approved.map((row) => (
                  <option key={row.id} value={row.id}>{row.title}</option>
                ))}
              </select>
            </label>
            {!selected?.platform && (
              <label className="text-sm">
                <span className="text-gray-300">Where</span>
                <select className={`${inputClass} mt-1`} value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value as Platform, connection_id: "" })}>
                  <option value="">Choose a platform</option>
                  {(Object.keys(PLATFORMS) as Platform[]).map((key) => (
                    <option key={key} value={key}>{PLATFORMS[key].label}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-sm">
              <span className="text-gray-300">Account</span>
              <select className={`${inputClass} mt-1`} value={form.connection_id} onChange={(e) => setForm({ ...form, connection_id: e.target.value })} disabled={!platform}>
                <option value="">I&apos;ll post it myself</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>{account.account_name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">When</span>
              <input type="datetime-local" className={`${inputClass} mt-1`} value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} />
            </label>
            <label className="text-sm md:col-span-2">
              <span className="text-gray-300">Caption</span>
              <textarea className={`${inputClass} mt-1 min-h-20`} value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} placeholder="Leave empty and the posting agent writes one from the brief" />
            </label>
          </div>
          <div className="mt-3 flex justify-end">
            <button className={primaryButtonClass} disabled={busy !== null || !platform || !form.deliverable_id} onClick={schedule}>
              {busy === "schedule" ? "Scheduling…" : "Schedule"}
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}

function PostRow({
  campaignId,
  post,
  title,
  deliverable,
  busy,
  run,
}: {
  campaignId: string;
  post: Post;
  title: string;
  deliverable: Deliverable | undefined;
  busy: string | null;
  run: Run;
}) {
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(post.caption);
  const [link, setLink] = useState("");
  const [openedAt] = useState(() => Date.now());
  const due = Date.parse(post.scheduled_for) <= openedAt;
  const approvedId = deliverable?.approved_submission_id;
  const patch = (body: Record<string, unknown>, done?: string) =>
    run(`post:${post.id}`, () => postJson(`/api/campaigns/${campaignId}/posts/${post.id}`, body, "PATCH"), done);

  return (
    <li className="rounded-2xl border border-white/10 p-3 bg-[#121214]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-white">
          {title} <span className="text-gray-500">on {PLATFORMS[post.platform].label}</span>
        </p>
        <div className="flex items-center gap-2">
          {post.method === "manual" && post.status === "scheduled" && <Pill>Post it yourself</Pill>}
          <Pill tone={post.status === "posted" ? "good" : post.status === "failed" ? "bad" : post.status === "posting" ? "info" : "neutral"}>
            {post.status === "scheduled"
              ? `${due ? "Due" : "Scheduled"} ${new Date(post.scheduled_for).toLocaleString()}`
              : post.status === "posted"
                ? "Posted"
                : post.status === "posting"
                  ? "Posting…"
                  : post.status === "failed"
                    ? "Didn't post"
                    : "Cancelled"}
          </Pill>
        </div>
      </div>
      {post.error && post.status === "failed" && <p className="mt-2 text-xs text-red-200">{post.error}</p>}
      {post.visibility_note && <p className="mt-2 text-xs text-amber-200">{post.visibility_note}</p>}
      {post.permalink && (
        <a href={post.permalink} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-sky-300 hover:underline">
          See the post
        </a>
      )}
      {post.status === "posted" && post.metrics && (
        <p className="mt-2 text-xs text-gray-300" title={post.metrics_at ? `Updated ${new Date(post.metrics_at).toLocaleString("en-US")}` : undefined}>
          {[
            post.metrics.views != null ? `${post.metrics.views.toLocaleString("en-US")} views` : null,
            post.metrics.likes != null ? `${post.metrics.likes.toLocaleString("en-US")} likes` : null,
            post.metrics.comments != null ? `${post.metrics.comments.toLocaleString("en-US")} comments` : null,
            post.metrics.shares != null ? `${post.metrics.shares.toLocaleString("en-US")} shares` : null,
            post.metrics.saves != null ? `${post.metrics.saves.toLocaleString("en-US")} saves` : null,
          ]
            .filter(Boolean)
            .join(" · ") || "No numbers yet"}
        </p>
      )}
      {post.status === "posted" && !post.metrics && post.metrics_error && <p className="mt-2 text-xs text-gray-400">Numbers: {post.metrics_error}</p>}

      {editing ? (
        <div className="mt-2 space-y-2">
          <textarea className={`${inputClass} min-h-20`} value={caption} onChange={(e) => setCaption(e.target.value)} />
          <div className="flex gap-2">
            <button className={primaryButtonClass} disabled={busy !== null} onClick={() => patch({ caption }, "Caption saved.").then(() => setEditing(false))}>
              Save
            </button>
            <button className={secondaryButtonClass} onClick={() => setEditing(false)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        post.caption && <p className="mt-2 whitespace-pre-line text-xs text-gray-300">{post.caption}</p>
      )}

      {(post.status === "scheduled" || post.status === "failed") && !editing && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <button className="text-gray-400 hover:text-white" onClick={() => setEditing(true)}>
            Edit caption
          </button>
          <button className="text-gray-400 hover:text-white" onClick={() => navigator.clipboard?.writeText(post.caption)}>
            Copy caption
          </button>
          {approvedId && (
            <button
              className="text-gray-400 hover:text-white"
              onClick={async () => {
                const { url } = await agencyFetch<{ url: string }>(`/api/campaigns/${campaignId}/submissions/${approvedId}?file=original`);
                window.open(url, "_blank", "noopener");
              }}
            >
              Download file
            </button>
          )}
          {post.status === "failed" && post.method === "auto" && (
            <button className="text-gray-400 hover:text-white" onClick={() => patch({ scheduled_for: new Date().toISOString() }, "Trying again.")}>
              Try again
            </button>
          )}
          <button className="text-gray-400 hover:text-white" onClick={() => patch({ cancel: true })}>
            Don&apos;t post
          </button>
          {(post.method === "manual" || post.status === "failed") && (
            <span className="flex items-center gap-2">
              <input className={`${inputClass} w-56 py-1 text-xs`} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://… link to your post" />
              <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => patch({ posted_url: link }, "Marked as posted.")}>
                Mark posted
              </button>
            </span>
          )}
        </div>
      )}
    </li>
  );
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { CreatorThread } from "@/app/campaigns/CampaignThread";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { supabase } from "@/lib/supabaseClient";
import type { AssetMedia } from "@/lib/assetMedia";
import type { CampaignBrief } from "@/lib/campaigns/brief";
import { DELIVERABLE_STATUS, formatFor, PLATFORMS, type DeliverableStatus, type Platform } from "@/lib/campaigns/catalog";
import {
  AssetTile,
  BriefReadOnly,
  CheckList,
  dangerButtonClass,
  inputClass,
  MediaPreview,
  money,
  Notice,
  Panel,
  Pill,
  primaryButtonClass,
  relativeTime,
  ReviewCard,
  secondaryButtonClass,
  type CheckItem,
  type FeedEvent,
  type ReviewData,
  useLiveData,
} from "@/app/campaigns/ui";
import { REVIEW_REPLY_MAX } from "@/lib/campaigns/reputation";
import { RemixAgentPanel, remixWorking, type RemixWork } from "@/app/campaigns/RemixAgent";
import { CancellationPanel, type CancellationState } from "@/app/campaigns/CancellationPanel";
import { REMIX_STUDIO_HREF } from "@/lib/remix/studioPaths";

interface Version {
  id: string;
  version: number;
  status: "processing" | "ready" | "failed" | "superseded";
  file_name: string;
  mime_type: string | null;
  checks: CheckItem[];
  note: string | null;
  review: "approved" | "changes_requested" | "agent_changes_requested" | null;
  review_notes: string | null;
  preview_url: string | null;
  thumbnail_url: string | null;
  created_at: string;
}

interface Deliverable {
  id: string;
  title: string;
  format: string;
  modality: "video" | "image" | "audio";
  platform: Platform | null;
  aspect: string | null;
  notes: string | null;
  status: DeliverableStatus;
  revision_count: number;
  versions: Version[];
}

interface JobView {
  /** Cancelling once hired: the request waiting, or what asking would propose (cancellations.ts). */
  cancellation?: CancellationState;
  campaign: {
    id: string;
    name: string;
    status: string;
    status_label: string;
    due_date: string | null;
    revisions_included: number;
    rights_summary: string;
    autopilot: boolean;
    brief: CampaignBrief | null;
    delivered_at: string | null;
  };
  brand: { name: string; website: string | null; industry: string | null } | null;
  quote: { you_receive_cents: number | null } | null;
  deliverables: Deliverable[];
  payment: { you_receive_cents: number; status: string; payout_status: string; paid_so_far_cents?: number; payout_error: string | null; released_at: string | null } | null;
  rights: Array<{ id: string; record_number: string; deliverable_id: string; starts_at: string; ends_at: string | null }>;
  storefront: Array<{
    id: string;
    submission_id: string;
    status: "drafted" | "blocked" | "listed" | "dismissed" | "failed";
    reason: string | null;
    title: string | null;
    description: string | null;
    price_cents: number | null;
    listed_asset_id: string | null;
  }>;
  review: (ReviewData & { public_brand: boolean }) | null;
  /** Their Remix Studio agent's work on this job; null outside production. */
  remix: RemixWork | null;
  events: FeedEvent[];
}

interface MyAsset {
  id: string;
  title: string;
  content_type: string;
  is_remix: boolean;
  media: AssetMedia;
}

const ACCEPT: Record<Deliverable["modality"], string> = {
  video: "video/*,.mp4,.mov,.m4v,.webm",
  image: "image/*,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff",
  audio: "audio/*,.mp3,.wav,.m4a,.aac,.flac",
};

export default function CreatorJobPage() {
  const { id } = useParams<{ id: string }>();
  const live = useLiveData<JobView>(`/api/creator/jobs/${id}`, (data) =>
    data && (data.deliverables.some((row) => row.status === "checking") || data.campaign.status === "delivering")
      ? 5000
      : remixWorking(data?.remix)
        ? 8000
        : 20_000, // the brand's team may write at any time
  );
  const view = live.data;
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? live.error;
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(label: string, action: () => Promise<unknown>, done?: string) {
    setBusy(label);
    setError(null);
    setNotice(null);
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

  if (!view) {
    return <div className="p-4 md:p-6">{error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-96 w-full bg-white/10" />}</div>;
  }

  const { campaign } = view;
  const inProduction = campaign.status === "in_production";
  const nothingSent = view.deliverables.every((row) => row.versions.length === 0);

  return (
    <div className="space-y-4 p-4 md:space-y-6 md:p-6">
      <header className="space-y-2">
        <Link href="/creator/jobs" className="text-xs text-gray-400 hover:text-white">
          ← Jobs
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-red-400">{view.brand?.name ?? "Brand"}</p>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-1">{campaign.name}</h1>
            <p className="mt-1 text-xs text-gray-500">
              {[campaign.due_date ? `Due ${campaign.due_date}` : null, `${campaign.revisions_included} round${campaign.revisions_included === 1 ? "" : "s"} of changes`, campaign.rights_summary].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {view.quote?.you_receive_cents != null && <span className="text-lg text-white">{money(view.quote.you_receive_cents)}</span>}
            <Pill tone={inProduction ? "warn" : campaign.status === "cancelled" ? "bad" : "good"}>{campaign.status_label}</Pill>
          </div>
        </div>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] md:gap-6">
        <div className="min-w-0 space-y-4 md:space-y-6">
          {view.campaign.brief && (
            <Panel title="Brief">
              <BriefReadOnly brief={view.campaign.brief} />
            </Panel>
          )}

          <Panel
            title="Deliverables"
            description={
              inProduction
                ? `The check agent looks at each version first${campaign.autopilot ? " and sends back anything that won't work on the platform" : ""}. The brand sees a watermarked preview until they approve it; each approved piece is paid to you at once.`
                : undefined
            }
          >
            <div className="space-y-4">
              {view.deliverables.map((deliverable) => (
                <DeliverableWork key={deliverable.id} campaignId={campaign.id} deliverable={deliverable} open={inProduction} remix={view.remix} busy={busy} run={run} />
              ))}
            </div>
          </Panel>

          {view.review && <ReviewPanel campaignId={campaign.id} review={view.review} busy={busy} run={run} />}

          {view.storefront.length > 0 && <StorefrontPanel campaignId={campaign.id} drafts={view.storefront} deliverables={view.deliverables} busy={busy} run={run} />}
        </div>

        <aside className="space-y-4 md:space-y-6">
          <Panel title="Payment">
            {view.payment ? (
              <div className="space-y-2 text-sm">
                <p className="text-white">{money(view.payment.you_receive_cents)} <span className="text-xs text-gray-500">after KAIZORA&apos;s fee</span></p>
                <p className="text-xs text-gray-400">
                  {view.payment.status === "refunded"
                    ? "Refunded to the brand."
                    : view.payment.payout_status === "paid"
                      ? `Paid ${view.payment.released_at ? relativeTime(view.payment.released_at) : ""}. It reaches your bank on your Stripe payout schedule.`
                      : view.payment.payout_status === "waiting_for_account"
                        ? "Approved — set up payouts to receive it."
                        : view.payment.payout_status === "failed"
                          ? "The transfer hit a problem; KAIZORA retries it automatically."
                          : (view.payment.paid_so_far_cents ?? 0) > 0
                            ? `${money(view.payment.paid_so_far_cents ?? 0)} paid so far. The rest is held by KAIZORA and sent as the brand approves each piece.`
                            : "Held by KAIZORA. Each piece is sent to you when the brand approves it."}
                </p>
                {view.payment.payout_status === "waiting_for_account" && (
                  <Link href="/creator/creatorSettings?tab=payouts" className={primaryButtonClass}>
                    Set up payouts
                  </Link>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No payment yet.</p>
            )}
          </Panel>

          <Panel title="Make it on KAIZORA">
            <p className="text-xs text-gray-400">
              Have your Remix Studio agent make a deliverable from your own files (on each deliverable), or make it in the studio
              yourself and deliver it with &ldquo;Use something I made&rdquo;. Work built on your own assets only — a remix of
              another creator&apos;s asset can&apos;t go to a brand.
            </p>
            <Link href={REMIX_STUDIO_HREF} className={`${secondaryButtonClass} mt-3`}>
              Open Remix Studio
            </Link>
          </Panel>

          {view.rights.length > 0 && (
            <Panel title="Rights recorded">
              <ul className="space-y-1 text-xs text-gray-400">
                {view.rights.map((record) => (
                  <li key={record.id}>
                    {record.record_number} · {view.deliverables.find((row) => row.id === record.deliverable_id)?.title}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-gray-500">{campaign.rights_summary}</p>
            </Panel>
          )}

          <CreatorThread
            campaignId={campaign.id}
            events={view.events}
            closed={campaign.status === "cancelled"}
            onSent={live.refresh}
          />

          {view.cancellation && (view.cancellation.open || view.cancellation.preview?.needsAnswer || (campaign.status === "cancelled" && view.cancellation.done)) ? (
            <CancellationPanel
              state={view.cancellation}
              viewer="creator"
              busy={busy !== null}
              send={(action, body, done) => run(`cancellation:${action}`, () => postJson(`/api/creator/jobs/${campaign.id}`, { action, ...body }), done)}
            />
          ) : inProduction && nothingSent && (
            <button
              className={`${dangerButtonClass} w-full`}
              disabled={busy !== null}
              onClick={() => {
                const reason = prompt("Withdraw from this job? The brand gets a full refund. Add a reason if you like.");
                if (reason !== null) void run("withdraw", () => postJson(`/api/creator/jobs/${campaign.id}`, { action: "withdraw", reason }), "You withdrew from the job.");
              }}
            >
              Withdraw from this job
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}

type Run = (label: string, action: () => Promise<unknown>, done?: string) => Promise<void>;

function ReviewPanel({
  campaignId,
  review,
  busy,
  run,
}: {
  campaignId: string;
  review: ReviewData & { public_brand: boolean };
  busy: string | null;
  run: Run;
}) {
  const [reply, setReply] = useState("");
  return (
    <Panel
      title="The brand's review"
      description={`Public on your campaign profile${review.public_brand ? `, with ${review.brand ?? "the brand"} named` : " — the brand asked not to be named"}. It counts toward your level and how the matching agent ranks you.`}
      actions={
        <Link href="/creator/briefs/profile" className={secondaryButtonClass}>
          Your profile
        </Link>
      }
    >
      <ReviewCard review={review} creatorName="You">
        {!review.creator_reply && (
          <div className="mt-3 space-y-2 border-t border-white/5 pt-3">
            <label className="block text-sm">
              <span className="text-gray-300">Reply in public (once)</span>
              <textarea
                className={`${inputClass} mt-1 min-h-20`}
                value={reply}
                maxLength={REVIEW_REPLY_MAX}
                onChange={(e) => setReply(e.target.value)}
                placeholder="Thank the brand, or add context other brands should know."
              />
            </label>
            <button
              className={secondaryButtonClass}
              disabled={busy !== null || !reply.trim()}
              onClick={() => run("reply", () => postJson(`/api/creator/jobs/${campaignId}`, { action: "reply_review", reply }), "Your reply is on your profile.")}
            >
              {busy === "reply" ? "Posting…" : "Post reply"}
            </button>
          </div>
        )}
      </ReviewCard>
    </Panel>
  );
}

function DeliverableWork({
  campaignId,
  deliverable,
  open,
  remix,
  busy,
  run,
}: {
  campaignId: string;
  deliverable: Deliverable;
  open: boolean;
  remix: RemixWork | null;
  busy: string | null;
  run: Run;
}) {
  const latest = deliverable.versions[0] ?? null;
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState(false);
  const [assets, setAssets] = useState<MyAsset[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const format = formatFor(deliverable.format);
  const canSend = open && deliverable.status !== "approved" && deliverable.status !== "checking";
  const label = `send:${deliverable.id}`;

  async function upload() {
    if (!file) return;
    setUploading(true);
    await run(
      label,
      async () => {
        const target = await postJson<{ path: string; token: string; bucket: string }>(`/api/creator/jobs/${campaignId}`, {
          action: "upload_target",
          deliverable_id: deliverable.id,
          file_name: file.name,
          size_bytes: file.size,
          mime_type: file.type || null,
        });
        const { error } = await supabase.storage
          .from(target.bucket)
          .uploadToSignedUrl(target.path, target.token, file, { contentType: file.type || undefined });
        if (error) throw new Error(`The upload failed: ${error.message}`);
        await postJson(`/api/creator/jobs/${campaignId}`, {
          action: "submit_upload",
          deliverable_id: deliverable.id,
          path: target.path,
          file_name: file.name,
          mime_type: file.type || null,
          note,
        });
        setFile(null);
        setNote("");
      },
      `Sent ${deliverable.title}. The check agent is looking at it.`,
    );
    setUploading(false);
  }

  async function openPicker() {
    setPicking(true);
    if (!assets) {
      try {
        const data = await agencyFetch<{ assets: MyAsset[] }>("/api/creator/campaign-assets");
        setAssets(data.assets.filter((asset) => asset.content_type === deliverable.modality));
      } catch {
        setAssets([]);
      }
    }
  }

  return (
    <div className="rounded-2xl border border-white/10 p-4 bg-[#121214]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-white">{deliverable.title}</p>
          <p className="text-[11px] text-gray-500">
            {[format?.platform ? PLATFORMS[format.platform].label : null, deliverable.aspect, format?.minSeconds && format?.maxSeconds && deliverable.modality !== "image" ? `${format.minSeconds}–${format.maxSeconds} s` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Pill tone={deliverable.status === "approved" ? "good" : deliverable.status === "changes_requested" ? "warn" : "neutral"}>
          {DELIVERABLE_STATUS[deliverable.status].label}
        </Pill>
      </div>
      {deliverable.notes && <p className="mt-2 text-sm text-gray-300">{deliverable.notes}</p>}

      {latest && (
        <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
          {latest.status === "processing" ? (
            <div className="flex aspect-video items-center justify-center rounded-xl border border-white/10 text-xs text-gray-400 bg-[#121214]">
              The check agent is looking at version {latest.version}…
            </div>
          ) : (
            <MediaPreview url={latest.preview_url} thumbnailUrl={latest.thumbnail_url} mimeType={latest.mime_type} title={`${deliverable.title} v${latest.version}`} />
          )}
          <div className="space-y-3 text-xs">
            <p className="text-gray-500">Version {latest.version} · sent {relativeTime(latest.created_at)}</p>
            {latest.status !== "processing" && <CheckList checks={latest.checks} />}
            {latest.review && (
              <div className={`rounded-lg border p-2 ${latest.review === "approved" ? "border-emerald-400/30" : "border-amber-400/30"}`}>
                <p className="text-gray-300">
                  {latest.review === "approved" ? "Approved by the brand" : latest.review === "agent_changes_requested" ? "Sent back by the check agent" : "The brand asked for changes"}
                </p>
                {latest.review_notes && <p className="mt-1 whitespace-pre-line text-gray-200">{latest.review_notes}</p>}
              </div>
            )}
            <button
              className="text-gray-400 hover:text-white"
              onClick={async () => {
                const { url } = await agencyFetch<{ url: string }>(`/api/creator/jobs/${campaignId}/files/${latest.id}?file=original`);
                window.open(url, "_blank", "noopener");
              }}
            >
              Download what I sent
            </button>
            {deliverable.versions.length > 1 && <p className="text-gray-500">{deliverable.versions.length - 1} earlier version{deliverable.versions.length === 2 ? "" : "s"}</p>}
          </div>
        </div>
      )}

      {canSend && (
        <div className="mt-4 space-y-3 rounded-xl border border-white/10 bg-[#121214] p-3">
          <p className="text-xs text-gray-400">{latest ? "Send a new version" : "Send your work"}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="file"
              accept={ACCEPT[deliverable.modality]}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="max-w-full text-xs text-gray-300 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:text-white"
            />
            <button className="text-xs text-gray-400 hover:text-white" onClick={openPicker}>
              Use something I made on KAIZORA
            </button>
          </div>
          <textarea className={`${inputClass} min-h-14 text-xs`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for the brand (optional)" />
          {file && (
            <button className={primaryButtonClass} disabled={busy !== null} onClick={upload}>
              {uploading ? "Uploading… keep this page open" : `Send ${file.name}`}
            </button>
          )}
          {picking && (
            <div className="rounded-xl border border-white/10 p-3 bg-[#121214]">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs text-gray-300">Your {deliverable.modality === "image" ? "photos" : deliverable.modality === "video" ? "videos" : "audio"} on KAIZORA</p>
                <button className="text-xs text-gray-500 hover:text-white" onClick={() => setPicking(false)}>
                  Close
                </button>
              </div>
              {assets === null ? (
                <Skeleton className="h-20 w-full bg-white/10" />
              ) : assets.length === 0 ? (
                <p className="text-xs text-gray-500">
                  Nothing of this kind yet. Make it in the <Link href={REMIX_STUDIO_HREF} className="underline">Remix Studio</Link> or upload it to your assets.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2 md:grid-cols-5">
                  {assets.map((asset) => (
                    <button
                      key={asset.id}
                      title={asset.title}
                      disabled={busy !== null}
                      className="group relative aspect-square overflow-hidden rounded-lg border border-white/10 hover:border-white/20"
                      onClick={() =>
                        run(label, async () => {
                          await postJson(`/api/creator/jobs/${campaignId}`, { action: "submit_asset", deliverable_id: deliverable.id, asset_id: asset.id, note });
                          setPicking(false);
                          setNote("");
                        }, `Sent “${asset.title}”. The check agent is looking at it.`)
                      }
                    >
                      <AssetTile media={asset.media} title={asset.title} label={asset.title} />
                      {asset.is_remix && <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[11px] text-gray-200">Remix</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {open && remix && deliverable.status !== "approved" && (
        <RemixAgentPanel
          work={remix}
          deliverableId={deliverable.id}
          maker="creator"
          canStart={canSend}
          busy={busy}
          run={run}
          onStart={(body) => postJson(`/api/creator/jobs/${campaignId}`, { action: "remix_start", ...body })}
          onSend={(runId) => postJson(`/api/creator/jobs/${campaignId}`, { action: "remix_send", run_id: runId })}
        />
      )}
    </div>
  );
}

function StorefrontPanel({
  campaignId,
  drafts,
  deliverables,
  busy,
  run,
}: {
  campaignId: string;
  drafts: JobView["storefront"];
  deliverables: Deliverable[];
  busy: string | null;
  run: Run;
}) {
  const titleFor = (submissionId: string) =>
    deliverables.find((row) => row.versions.some((version) => version.id === submissionId))?.title ?? "Delivery";
  return (
    <Panel
      title="Storefront agent"
      description="The brand's rights on this work are non-exclusive, so you may also sell it — never with their brand in it. Nothing is listed unless you publish it."
    >
      <div className="space-y-3">
        {drafts.filter((draft) => draft.status !== "dismissed").map((draft) => (
          <StorefrontDraftRow key={draft.id} campaignId={campaignId} draft={draft} title={titleFor(draft.submission_id)} busy={busy} run={run} />
        ))}
      </div>
    </Panel>
  );
}

function StorefrontDraftRow({
  campaignId,
  draft,
  title,
  busy,
  run,
}: {
  campaignId: string;
  draft: JobView["storefront"][number];
  title: string;
  busy: string | null;
  run: Run;
}) {
  const [listingTitle, setListingTitle] = useState(draft.title ?? "");
  const [description, setDescription] = useState(draft.description ?? "");
  const [price, setPrice] = useState(draft.price_cents ? String(draft.price_cents / 100) : "");
  const path = `/api/creator/jobs/${campaignId}/storefront/${draft.id}`;

  return (
    <div className="rounded-xl border border-white/10 p-3 text-sm bg-[#121214]">
      <p className="text-white">{title}</p>
      {draft.status === "blocked" && <p className="mt-1 text-xs text-gray-400">Not listed: {draft.reason}</p>}
      {draft.status === "failed" && <p className="mt-1 text-xs text-gray-400">The storefront agent couldn&apos;t draft this one.</p>}
      {draft.status === "listed" && (
        <p className="mt-1 text-xs text-emerald-300">
          Listed on your storefront.{" "}
          {draft.listed_asset_id && (
            <Link href={`/assets/${draft.listed_asset_id}`} className="underline">
              See the listing
            </Link>
          )}
        </p>
      )}
      {draft.status === "drafted" && (
        <div className="mt-2 space-y-2">
          <input className={inputClass} value={listingTitle} onChange={(e) => setListingTitle(e.target.value)} maxLength={120} aria-label="Listing title" />
          <textarea className={`${inputClass} min-h-16`} value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Listing description" />
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-gray-300">
              Price (USD)
              <input className={`${inputClass} w-28`} type="number" min={1} step="1" value={price} onChange={(e) => setPrice(e.target.value)} />
            </label>
            <button
              className={primaryButtonClass}
              disabled={busy !== null}
              onClick={() =>
                run(`storefront:${draft.id}`, () =>
                  postJson(path, { action: "publish", title: listingTitle, description, price_cents: Math.round(Number(price) * 100) }),
                  "Listed. It goes live once moderation approves it, like any upload.",
                )
              }
            >
              Publish to my storefront
            </button>
            <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => run(`storefront:${draft.id}`, () => postJson(path, { action: "dismiss" }))}>
              Don&apos;t list it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

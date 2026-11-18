"use client";

// The Remix Studio agent on a campaign deliverable, for the creator's job page
// and the brand's own agent-made campaigns: pick your own files, say what to
// make, set what it may spend by itself, then follow it until the result is
// sent for review.

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { AssetMedia } from "@/lib/assetMedia";
import { agencyFetch } from "@/lib/agency/client";
import { REMIX_INSTRUCTION_MAX } from "@/lib/campaigns/remixRules";
import { AssetTile, inputClass, Pill, primaryButtonClass, secondaryButtonClass } from "./ui";

export type RemixRunStatus = "working" | "needs_approval" | "needs_input" | "ready" | "submitted" | "failed";

export interface RemixRun {
  id: string;
  deliverable_id: string;
  status: RemixRunStatus;
  detail: string | null;
  spend_limit: number;
  asset_ids: string[];
  auto_submit: boolean;
  revision: boolean;
  studio_url: string;
  created_at: string;
}

export interface RemixWork {
  available: boolean;
  spend_choices: number[];
  spend_default: number;
  max_assets: number;
  runs: RemixRun[];
  deliverables: Array<{ deliverable_id: string; problem: string | null; instruction: string }>;
}

export interface RemixStartBody {
  deliverable_id: string;
  asset_ids: string[];
  /** Saved elements from the Elements library (every picture of each goes to the studio). */
  subject_ids: string[];
  instruction: string;
  spend_limit: number;
  auto_submit: boolean;
}

type Run = (label: string, action: () => Promise<unknown>, done?: string) => Promise<void>;

/** A saved element from the Remix Studio's Elements library. */
interface SourceElement {
  id: string;
  name: string;
  kind: string;
  photos: number;
  thumbnail_url: string | null;
}

/** Saved elements one request can bring (INTAKE_MAX_SUBJECTS). */
const MAX_ELEMENTS = 4;

interface SourceAsset {
  id: string;
  title: string;
  content_type: string;
  media: AssetMedia;
}

/** Any run of this campaign still being made: the page looks again until it's done. */
export function remixWorking(work: RemixWork | null | undefined): boolean {
  return Boolean(work?.runs.some((run) => run.status === "working"));
}

const STATUS: Record<RemixRunStatus, { label: string; tone: "neutral" | "good" | "warn" | "bad" | "info" }> = {
  working: { label: "Agent working", tone: "info" },
  needs_approval: { label: "Needs your approval", tone: "warn" },
  needs_input: { label: "The agent replied", tone: "neutral" },
  ready: { label: "Ready", tone: "good" },
  submitted: { label: "Sent for review", tone: "good" },
  failed: { label: "Didn't work", tone: "bad" },
};

export function RemixAgentPanel({
  work,
  deliverableId,
  maker,
  canStart,
  busy,
  run,
  onStart,
  onSend,
}: {
  work: RemixWork;
  deliverableId: string;
  /** Whose agent: the hired creator's, or the brand's own. */
  maker: "creator" | "brand";
  /** The deliverable can take a new version (not approved, not being checked). */
  canStart: boolean;
  busy: string | null;
  run: Run;
  onStart: (body: RemixStartBody) => Promise<unknown>;
  onSend: (runId: string) => Promise<unknown>;
}) {
  const current = work.runs.find((row) => row.deliverable_id === deliverableId) ?? null;
  const plan = work.deliverables.find((row) => row.deliverable_id === deliverableId) ?? null;
  // Start from what this deliverable used last, else whatever the last deliverable used.
  const lastAssets = current?.asset_ids ?? [...work.runs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.asset_ids ?? [];

  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<SourceAsset[] | null>(null);
  const [picked, setPicked] = useState<string[]>(lastAssets);
  const [elements, setElements] = useState<SourceElement[]>([]);
  const [pickedElements, setPickedElements] = useState<string[]>([]);
  const [instruction, setInstruction] = useState(plan?.instruction ?? "");
  const [spend, setSpend] = useState(current?.spend_limit ?? work.spend_default);
  const [autoSubmit, setAutoSubmit] = useState(current?.auto_submit ?? true);
  const startLabel = `remix:${deliverableId}`;
  const sendLabel = `remix-send:${deliverableId}`;
  const audience = maker === "brand" ? "for review" : "to the brand";

  async function openForm() {
    setOpen(true);
    if (assets) return;
    try {
      const data = await agencyFetch<{ assets: SourceAsset[]; elements?: SourceElement[] }>("/api/creator/campaign-assets");
      setAssets(data.assets);
      setElements(data.elements ?? []);
      // Files no longer there drop out of the selection.
      setPicked((ids) => ids.filter((id) => data.assets.some((asset) => asset.id === id)));
    } catch {
      setAssets([]);
    }
  }

  function toggleElement(id: string) {
    setPickedElements((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= MAX_ELEMENTS ? ids : [...ids, id]));
  }

  function toggle(id: string) {
    setPicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= work.max_assets ? ids : [...ids, id]));
  }

  if (plan?.problem) {
    return <p className="mt-3 text-xs text-gray-500">The Remix Studio agent can&apos;t make this one: {plan.problem}</p>;
  }

  const showStatus = current && current.status !== "submitted";
  const starting = busy === startLabel;

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-sky-400/20 bg-sky-400/[0.03] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-300">{maker === "brand" ? "Your Remix Studio agent" : "Make it with your Remix Studio agent"}</p>
        {showStatus && <Pill tone={STATUS[current.status].tone}>{STATUS[current.status].label}</Pill>}
      </div>

      {showStatus && (
        <div className="space-y-2 text-xs">
          {current.status === "working" && (
            <p className="text-gray-400">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" aria-hidden />
              {current.detail || "Making it."} It&apos;s sent {audience} as soon as it&apos;s ready{current.auto_submit ? "" : " for you to look at first"}.
            </p>
          )}
          {current.status === "needs_approval" && (
            <p className="text-amber-100">{current.detail} Once you approve it there, the result comes back here by itself.</p>
          )}
          {current.status === "needs_input" && <p className="whitespace-pre-line text-gray-300">{current.detail}</p>}
          {current.status === "ready" && (
            <p className="text-gray-300">{current.detail ?? `Your agent finished it. Look at it in the studio, then send it ${audience}.`}</p>
          )}
          {current.status === "failed" && <p className="text-red-200">{current.detail}</p>}
          <div className="flex flex-wrap gap-2">
            {current.status === "ready" && (
              <button
                className={primaryButtonClass}
                disabled={busy !== null || !canStart}
                onClick={() => run(sendLabel, () => onSend(current.id), `Sent ${audience}. The check agent is looking at it.`)}
              >
                {busy === sendLabel ? "Sending…" : `Send it ${audience}`}
              </button>
            )}
            <Link href={current.studio_url} className={secondaryButtonClass} target="_blank" rel="noopener">
              {current.status === "needs_approval" ? "Approve in the Remix Studio" : "Open in the Remix Studio"}
            </Link>
          </div>
        </div>
      )}

      {canStart && current?.status !== "working" && !open && (
        <button className="text-xs text-sky-200 hover:text-white" onClick={openForm}>
          {current ? "Send it to the agent again" : "Have the agent make it from my files"}
        </button>
      )}

      {canStart && open && current?.status !== "working" && (
        <div className="space-y-3">
          {elements.length > 0 && (
            <div>
              <p className="mb-1 text-xs text-gray-400">
                Your elements ({pickedElements.length} of up to {MAX_ELEMENTS}): the characters, products, outfits and places you saved in the Remix Studio. Every picture of each goes in.
              </p>
              <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
                {elements.map((element) => {
                  const on = pickedElements.includes(element.id);
                  return (
                    <button
                      key={element.id}
                      type="button"
                      title={`${element.name} · ${element.kind}`}
                      aria-pressed={on}
                      onClick={() => toggleElement(element.id)}
                      className={`relative aspect-square overflow-hidden rounded-lg border bg-white/5 ${on ? "border-sky-400" : "border-white/10 hover:border-white/30"}`}
                    >
                      {element.thumbnail_url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a signed storage link
                        <img src={element.thumbnail_url} alt="" className="h-full w-full object-cover" />
                      ) : null}
                      <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1.5 py-1 text-left text-[10px] text-white">
                        {element.name} <span className="text-gray-400">· {element.kind}</span>
                      </span>
                      {on && <span className="absolute left-1 top-1 h-4 w-4 rounded-full bg-sky-400" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div>
            <p className="mb-1 text-xs text-gray-400">
              Your files to make it from ({picked.length} of up to {work.max_assets}). Only your own work: nothing built on another creator&apos;s asset.
            </p>
            {assets === null ? (
              <Skeleton className="h-20 w-full bg-white/10" />
            ) : assets.length === 0 && elements.length === 0 ? (
              <p className="text-xs text-gray-500">
                You have no files of your own on KAIZORA yet. Upload your product photos or footage to{" "}
                <Link href="/library" className="underline">
                  My Vault
                </Link>{" "}
                first.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
                {assets.map((asset) => {
                  const position = picked.indexOf(asset.id);
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      title={asset.title}
                      onClick={() => toggle(asset.id)}
                      className={`relative aspect-square overflow-hidden rounded-lg border ${position >= 0 ? "border-sky-400" : "border-white/10 hover:border-white/30"}`}
                    >
                      <AssetTile media={asset.media} title={asset.title} label={asset.title} />
                      {position >= 0 && (
                        <span className="absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-sky-400 text-[10px] text-black">
                          {position + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <label className="block text-xs">
            <span className="text-gray-400">What to make (from the brief; change anything)</span>
            <textarea className={`${inputClass} mt-1 min-h-28 text-xs`} value={instruction} maxLength={REMIX_INSTRUCTION_MAX} onChange={(e) => setInstruction(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-gray-400">It may spend by itself up to</span>
              <select className={`${inputClass} w-auto py-1 text-xs`} value={spend} onChange={(e) => setSpend(Number(e.target.value))}>
                {work.spend_choices.map((credits) => (
                  <option key={credits} value={credits}>
                    {credits === 0 ? "nothing (price it only)" : `${credits} credits`}
                  </option>
                ))}
              </select>
            </label>
            {maker === "creator" && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="accent-red-500" checked={autoSubmit} onChange={(e) => setAutoSubmit(e.target.checked)} />
                <span className="text-gray-300">Send it to the brand as soon as it&apos;s ready</span>
              </label>
            )}
          </div>
          <p className="text-[11px] text-gray-500">
            Uses {maker === "brand" ? "your" : "your own"} Remix credits. Above the limit, the agent prices it and waits for you.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={primaryButtonClass}
              disabled={busy !== null || (picked.length === 0 && pickedElements.length === 0) || !instruction.trim()}
              onClick={() =>
                run(
                  startLabel,
                  async () => {
                    await onStart({ deliverable_id: deliverableId, asset_ids: picked, subject_ids: pickedElements, instruction, spend_limit: spend, auto_submit: autoSubmit });
                    setOpen(false);
                  },
                  "Sent to the Remix Studio agent.",
                )
              }
            >
              {starting ? "The agent is reading your files… this can take a minute or two" : "Send to the agent"}
            </button>
            <button className={secondaryButtonClass} disabled={starting} onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

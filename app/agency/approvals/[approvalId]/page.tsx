"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, MessageSquare } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { STATUS_LABELS, type ApprovalStatus, type ApprovalStep } from "@/lib/enterprise/approvalRules";
import { dangerButtonClass, inputClass, Notice, Panel, primaryButtonClass, relativeTime, ScoreBadge, secondaryButtonClass } from "../../ui";
import { STATUS_TONE } from "../shared";

interface Detail {
  approval: {
    id: string;
    title: string;
    note: string | null;
    client_name: string | null;
    campaign_name: string | null;
    status: ApprovalStatus;
    steps: ApprovalStep[];
    current_step: number;
    created_by_label: string;
    created_at: string;
    decided_at: string | null;
  };
  files: Array<{ id: string; title: string | null; file_name: string | null; modality: string; score: number | null; thumbnail_url: string | null }>;
  events: Array<{ id: number; step: number; decision: string; actor_label: string; note: string | null; created_at: string }>;
  client_link: { id: string; label: string; url: string | null; revoked: boolean; expires_at: string | null; views: number } | null;
  feedback: Array<{ id: string; library_asset_id: string | null; kind: string; name: string; body: string | null; created_at: string }>;
  can: { decide: boolean; self_blocked: boolean; resubmit: boolean; cancel: boolean; comment: boolean };
}

const EVENT_LABELS: Record<string, string> = {
  submitted: "sent it for approval",
  approved: "approved",
  changes_requested: "asked for changes",
  comment: "commented",
  resubmitted: "sent the changes back",
  cancelled: "cancelled it",
};

export default function ApprovalPage() {
  const { approvalId } = useParams<{ approvalId: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<Detail>(`/api/agency/approvals/${approvalId}`)
      .then((data) => !cancelled && setDetail(data))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [approvalId, version]);

  const act = async (body: Record<string, unknown>, message: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await postJson(`/api/agency/approvals/${approvalId}`, body);
      setNote("");
      setNotice({ tone: "success", text: message });
      refresh();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (error && !detail) return <Notice tone="error">{error}</Notice>;
  if (!detail) return <Skeleton className="h-96 w-full bg-white/10" />;
  const { approval } = detail;
  const step = approval.steps[approval.current_step];

  return (
    <div className="space-y-4 md:space-y-6">
      <Link href="/agency/approvals" className="inline-block text-[13px] text-gray-400 hover:text-white">
        ← All approvals
      </Link>

      <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] uppercase tracking-[0.2em] text-gray-400">{[approval.client_name, approval.campaign_name].filter(Boolean).join(" · ") || "Approval"}</p>
            <h2 className="mt-1 text-2xl font-semibold text-white">{approval.title}</h2>
            <p className="mt-1 text-[13px] text-gray-400">
              Sent by {approval.created_by_label} {relativeTime(approval.created_at)} · {detail.files.length} files
            </p>
            {approval.note && <p className="mt-3 max-w-3xl whitespace-pre-wrap text-[13px] text-gray-200">{approval.note}</p>}
          </div>
          <span className={`rounded-full border px-3 py-1 text-[13px] ${STATUS_TONE[approval.status]}`}>{STATUS_LABELS[approval.status]}</span>
        </div>

        {/* The chain, step by step */}
        <ol className="mt-5 flex flex-wrap items-center gap-2" aria-label="Approval steps">
          {approval.steps.map((s, index) => {
            const done = approval.status === "approved" || index < approval.current_step;
            const current = index === approval.current_step && approval.status !== "approved" && approval.status !== "cancelled";
            return (
              <li key={index} className="flex items-center gap-2">
                <span
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] ${
                    done ? "border-emerald-400/40 text-emerald-200" : current ? "border-rose-500 bg-rose-500/10 text-white" : "border-white/10 text-gray-400"
                  }`}
                  aria-current={current ? "step" : undefined}
                >
                  {done && <Check className="h-3 w-3" aria-hidden />}
                  {s.name}
                  {s.kind === "client" ? " (client)" : ""}
                </span>
                {index < approval.steps.length - 1 && <span className="text-gray-600" aria-hidden>→</span>}
              </li>
            );
          })}
        </ol>
      </section>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {/* What can be done now */}
      {approval.status === "in_review" && step?.kind === "client" && (
        <Panel title={`Waiting for the client: ${step.name}`} description="Send the client this private link. They comment, then approve or ask for changes, without an account.">
          {detail.client_link?.url ? (
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-[12px] text-gray-200">{detail.client_link.url}</code>
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={async () => {
                  await navigator.clipboard.writeText(detail.client_link!.url!);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          ) : (
            <p className="text-[13px] text-gray-400">The link is being made. Reload in a moment.</p>
          )}
          {detail.client_link && (
            <p className="mt-2 text-[12px] text-gray-400">
              Opened {detail.client_link.views} times
              {detail.client_link.expires_at ? ` · works until ${new Date(detail.client_link.expires_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
            </p>
          )}
        </Panel>
      )}

      {(detail.can.decide || detail.can.resubmit || detail.can.self_blocked) && (
        <Panel title={detail.can.resubmit ? "Send the changes back" : `Your decision: ${step?.name ?? ""}`}>
          {detail.can.self_blocked ? (
            <p className="text-[13px] text-gray-400">You sent this for approval, so someone else decides this step.</p>
          ) : (
            <>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={2000}
                className={`${inputClass} resize-y`}
                placeholder={detail.can.resubmit ? "What changed (optional)" : "A note for the team. Required when you ask for changes."}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {detail.can.decide && (
                  <>
                    <button type="button" disabled={busy} className={primaryButtonClass} onClick={() => act({ action: "decide", decision: "approved", note }, "Approved.")}>
                      Approve
                    </button>
                    <button type="button" disabled={busy || !note.trim()} className={secondaryButtonClass} onClick={() => act({ action: "decide", decision: "changes_requested", note }, "Changes requested.")}>
                      Ask for changes
                    </button>
                  </>
                )}
                {detail.can.resubmit && (
                  <button type="button" disabled={busy} className={primaryButtonClass} onClick={() => act({ action: "resubmit", note }, "Sent back for approval.")}>
                    Send back for approval
                  </button>
                )}
              </div>
            </>
          )}
        </Panel>
      )}

      <Panel title="Files">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {detail.files.map((file) => {
            const notes = detail.feedback.filter((f) => f.library_asset_id === file.id);
            return (
              <Link key={file.id} href={`/agency/library?asset=${file.id}`} className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#0d0d0f] hover:border-white/20">
                <div className="flex aspect-square items-center justify-center bg-white/[0.03]">
                  {file.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL
                    <img src={file.thumbnail_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-[12px] uppercase tracking-wider text-gray-500">{file.modality}</span>
                  )}
                </div>
                <div className="space-y-1 p-2">
                  <p className="truncate text-[12px] text-white">{file.title || file.file_name}</p>
                  <div className="flex items-center gap-2">
                    <ScoreBadge score={file.score} />
                    {notes.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-gray-300">
                        <MessageSquare className="h-3 w-3" aria-hidden /> {notes.length}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </Panel>

      <Panel title="History and comments">
        <ul className="space-y-3">
          {[
            ...detail.events.map((e) => ({ at: e.created_at, who: e.actor_label, what: EVENT_LABELS[e.decision] ?? e.decision, note: e.note, step: approval.steps[e.step]?.name, file: null as string | null })),
            ...detail.feedback.map((f) => ({
              at: f.created_at,
              who: `${f.name} (client)`,
              what: f.kind === "comment" ? "commented" : f.kind === "approved" ? "approved" : "asked for changes",
              note: f.body,
              step: null as string | null | undefined,
              file: f.library_asset_id ? detail.files.find((x) => x.id === f.library_asset_id)?.title ?? "a file" : null,
            })),
          ]
            .sort((a, b) => a.at.localeCompare(b.at))
            .map((entry, index) => (
              <li key={index} className="text-[13px]">
                <p className="text-gray-300">
                  <span className="text-white">{entry.who}</span> {entry.what}
                  {entry.step ? ` · ${entry.step}` : ""}
                  {entry.file ? ` on ${entry.file}` : ""} <span className="text-gray-500">· {relativeTime(entry.at)}</span>
                </p>
                {entry.note && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-white/[0.03] px-3 py-2 text-gray-200">{entry.note}</p>}
              </li>
            ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-white/[0.06] pt-4">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} className={`${inputClass} min-w-[240px] flex-1 resize-y`} placeholder="Add a comment" />
          <button type="button" disabled={busy || !note.trim()} className={secondaryButtonClass} onClick={() => act({ action: "comment", note }, "Comment added.")}>
            Comment
          </button>
        </div>
        {detail.can.cancel && (
          <button
            type="button"
            disabled={busy}
            className={`${dangerButtonClass} mt-4`}
            onClick={() => {
              if (window.confirm("Cancel this approval? The client's link stops working and the files go back to no status.")) act({ action: "cancel" }, "Cancelled.");
            }}
          >
            Cancel approval
          </button>
        )}
      </Panel>
    </div>
  );
}

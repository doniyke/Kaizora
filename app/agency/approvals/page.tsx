"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { STATUS_LABELS, type ApprovalStatus } from "@/lib/enterprise/approvalRules";
import { useAgency } from "../context";
import { EmptyState, Notice, Panel, relativeTime, secondaryButtonClass } from "../ui";
import { StepsEditor } from "./StepsEditor";
import { STATUS_TONE } from "./shared";

interface ApprovalCard {
  id: string;
  title: string;
  client_name: string | null;
  campaign_name: string | null;
  status: ApprovalStatus;
  step: { index: number; name: string; kind: "team" | "client" } | null;
  steps: number;
  files: number;
  created_by_label: string;
  updated_at: string;
  waiting_for_me: boolean;
}

const TABS: Array<{ key: string; label: string }> = [
  { key: "mine", label: "Waiting for me" },
  { key: "in_review", label: "In review" },
  { key: "changes_requested", label: "Changes requested" },
  { key: "approved", label: "Approved" },
  { key: "all", label: "All" },
];

export default function ApprovalsPage() {
  const { actor } = useAgency();
  const [approvals, setApprovals] = useState<ApprovalCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("mine");
  const [editing, setEditing] = useState(false);
  const admin = actor.role === "owner" || actor.role === "admin";

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ approvals: ApprovalCard[] }>("/api/agency/approvals")
      .then((data) => {
        if (cancelled) return;
        setApprovals(data.approvals);
        if (!data.approvals.some((a) => a.waiting_for_me)) setTab("in_review");
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const shown = useMemo(() => {
    if (!approvals) return null;
    if (tab === "mine") return approvals.filter((a) => a.waiting_for_me);
    if (tab === "all") return approvals;
    return approvals.filter((a) => a.status === tab);
  }, [approvals, tab]);

  return (
    <div className="space-y-4 md:space-y-6">
      <Panel
        title="Approvals"
        description="Work goes through each step in order: your team's (creative lead, legal…) in the workspace, the client's on their review link."
        actions={
          <>
            <Link href="/agency/library" className={secondaryButtonClass} title="Select files in the library, then Send for approval">
              Send files for approval
            </Link>
            {admin && (
              <button type="button" onClick={() => setEditing((v) => !v)} className={secondaryButtonClass} aria-expanded={editing}>
                {editing ? "Close steps" : "Approval steps"}
              </button>
            )}
          </>
        }
      >
        {editing && (
          <div className="mb-5 rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-4">
            <StepsEditor onSaved={() => setEditing(false)} />
          </div>
        )}
        <nav className="mb-4 flex gap-2 overflow-x-auto pb-1" aria-label="Approval status">
          {TABS.map((t) => {
            const count = approvals
              ? t.key === "mine"
                ? approvals.filter((a) => a.waiting_for_me).length
                : t.key === "all"
                  ? approvals.length
                  : approvals.filter((a) => a.status === t.key).length
              : 0;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${tab === t.key ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300 hover:border-white/30"}`}
              >
                {t.label} {approvals ? <span className="text-gray-400">{count}</span> : null}
              </button>
            );
          })}
        </nav>
        {error && <Notice tone="error">{error}</Notice>}
        {!shown && !error && <Skeleton className="h-48 w-full bg-white/10" />}
        {shown && shown.length === 0 && (
          <EmptyState title={tab === "mine" ? "Nothing is waiting for you" : "Nothing here"}>
            In the library, select files and choose Send for approval.
          </EmptyState>
        )}
        {shown && shown.length > 0 && (
          <ul className="divide-y divide-white/[0.06]">
            {shown.map((a) => (
              <li key={a.id}>
                <Link href={`/agency/approvals/${a.id}`} className="flex flex-wrap items-center gap-3 py-3 hover:text-white">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-white">{a.title}</span>
                    <span className="block text-[12px] text-gray-400">
                      {[a.client_name, a.campaign_name, `${a.files} files`, `sent by ${a.created_by_label}`, relativeTime(a.updated_at)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {a.step && a.status === "in_review" && (
                    <span className="text-[12px] text-gray-300">
                      Step {a.step.index + 1} of {a.steps}: {a.step.name}
                      {a.step.kind === "client" ? " (client)" : ""}
                    </span>
                  )}
                  {a.waiting_for_me && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white">Your turn</span>}
                  <span className={`rounded-full border px-2 py-0.5 text-[12px] ${STATUS_TONE[a.status]}`}>{STATUS_LABELS[a.status]}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

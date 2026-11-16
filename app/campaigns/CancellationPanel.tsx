"use client";

// Cancelling once a creator is hired (Charles 2026-11-16, on the pattern of Fiverr's Resolution
// Center): either side asks with a reason and sees the proposed split; the other side accepts,
// counters with a different split, or disputes within the answer time; no answer accepts it; a dispute
// is decided by KAIZORA while the payment stays held. lib/campaigns/cancellations.ts does the work.

import { useState } from "react";
import { dangerButtonClass, inputClass, primaryButtonClass, secondaryButtonClass } from "./ui";

export type CancellationState = {
  open: {
    id: string;
    requested_by: "brand" | "creator";
    mine: boolean;
    reason: string;
    status: "open" | "disputed" | string;
    respond_by: string;
    response_note: string | null;
    creator_share_bps: number;
    payout_cents: number;
    refund_cents: number;
    sentence: string;
  } | null;
  preview: { shareBps: number; payoutCents: number; refundCents: number; sentence: string; needsAnswer: boolean } | null;
  total_cents: number | null;
  fee_cents: number | null;
  response_hours: number;
  done: { requested_by: string; status: string; refund_cents: number | null; payout_cents: number | null; executed_at: string; resolution_note: string | null } | null;
};

type Props = {
  state: CancellationState;
  viewer: "brand" | "creator";
  busy: boolean;
  /** Posts an action to this side's endpoint: cancel/withdraw (ask), cancellation_accept, _counter, _dispute, _withdraw. */
  send: (action: string, body: Record<string, unknown>, done: string) => Promise<void>;
};

const money = (cents: number | null | undefined) => `$${((cents ?? 0) / 100).toFixed(2)}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", month: "short", day: "numeric" });

/** Whether the panel has anything to show for this campaign. */
export function hasCancellation(state: CancellationState | null | undefined): state is CancellationState {
  return Boolean(state && (state.open || state.preview?.needsAnswer || state.done));
}

export function CancellationPanel({ state, viewer, busy, send }: Props) {
  const [mode, setMode] = useState<null | "ask" | "counter" | "dispute">(null);
  const [text, setText] = useState("");
  const [counterDollars, setCounterDollars] = useState("");
  const otherSide = viewer === "brand" ? "the creator" : "the brand";
  const creatorPart = Math.max(0, (state.total_cents ?? 0) - (state.fee_cents ?? 0));

  if (state.done && !state.open) {
    return (
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-300">
        Cancelled: {money(state.done.payout_cents)} to the creator, {money(state.done.refund_cents)} back to the brand.
        {state.done.resolution_note ? <span className="block mt-1 text-gray-400">KAIZORA: {state.done.resolution_note}</span> : null}
      </div>
    );
  }

  const open = state.open;
  if (open?.status === "disputed") {
    return (
      <div className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] p-3 text-xs text-amber-50">
        <p className="font-medium text-white">Cancellation disputed: KAIZORA is deciding</p>
        <p>The payment stays held until then. Asked by {open.requested_by === viewer ? "you" : otherSide}: “{open.reason}”</p>
        {open.response_note && <p>Dispute: “{open.response_note}”</p>}
      </div>
    );
  }

  if (open && open.mine) {
    return (
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-200">
        <p className="font-medium text-white">You asked to cancel</p>
        <p>“{open.reason}”</p>
        <p>{open.sentence}</p>
        <p className="text-gray-400">
          Waiting for {otherSide} until {when(open.respond_by)}. With no answer by then, it&apos;s accepted.
        </p>
        <button className={secondaryButtonClass} disabled={busy} onClick={() => void send("cancellation_withdraw", { cancellation_id: open.id }, "Request withdrawn. The campaign goes on.")}>
          Withdraw the request
        </button>
      </div>
    );
  }

  if (open) {
    const counterCents = Math.round(Number(counterDollars) * 100);
    const counterValid = Number.isFinite(counterCents) && counterCents >= 0 && counterCents <= creatorPart && counterDollars.trim() !== "";
    return (
      <div className="space-y-2 rounded-lg border border-rose-400/30 bg-rose-500/[0.06] p-3 text-xs text-gray-100">
        <p className="font-medium text-white">{open.requested_by === "brand" ? "The brand" : "The creator"} asked to cancel</p>
        <p>“{open.reason}”</p>
        <p>{open.sentence}</p>
        <p className="text-gray-400">Answer by {when(open.respond_by)}. With no answer, it&apos;s accepted.</p>
        {mode === null && (
          <div className="flex flex-wrap gap-2">
            <button className={primaryButtonClass} disabled={busy} onClick={() => void send("cancellation_accept", { cancellation_id: open.id }, "Accepted. The campaign is cancelled.")}>
              Accept
            </button>
            <button className={secondaryButtonClass} disabled={busy} onClick={() => setMode("counter")}>
              Offer a different split
            </button>
            <button className={secondaryButtonClass} disabled={busy} onClick={() => setMode("dispute")}>
              Dispute
            </button>
          </div>
        )}
        {mode === "counter" && (
          <div className="space-y-2">
            <label className="block">
              <span className="text-gray-300">The creator gets (of {money(creatorPart)})</span>
              <input className={`${inputClass} mt-1`} inputMode="decimal" value={counterDollars} onChange={(e) => setCounterDollars(e.target.value)} placeholder="0.00" />
            </label>
            <textarea className={`${inputClass} min-h-16`} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Why this split (optional)" />
            <div className="flex flex-wrap gap-2">
              <button
                className={primaryButtonClass}
                disabled={busy || !counterValid}
                onClick={() => void send("cancellation_counter", { cancellation_id: open.id, note: text, creator_share_bps: creatorPart ? Math.round((counterCents / creatorPart) * 10000) : 0 }, "Counter-offer sent.")}
              >
                Send the offer
              </button>
              <button className={secondaryButtonClass} onClick={() => setMode(null)}>Back</button>
            </div>
          </div>
        )}
        {mode === "dispute" && (
          <div className="space-y-2">
            <textarea className={`${inputClass} min-h-20`} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Why you dispute it: KAIZORA reads both sides." />
            <p className="text-gray-400">KAIZORA decides; the payment stays held until then.</p>
            <div className="flex flex-wrap gap-2">
              <button className={dangerButtonClass} disabled={busy || !text.trim()} onClick={() => void send("cancellation_dispute", { cancellation_id: open.id, note: text }, "Disputed. KAIZORA will decide.")}>
                Send the dispute
              </button>
              <button className={secondaryButtonClass} onClick={() => setMode(null)}>Back</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const preview = state.preview;
  if (!preview?.needsAnswer) return null;
  if (mode !== "ask") {
    return (
      <button className={`${dangerButtonClass} w-full`} disabled={busy} onClick={() => setMode("ask")}>
        {viewer === "brand" ? "Ask to cancel the campaign" : "Ask to stop this job"}
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-200">
      <p className="font-medium text-white">{viewer === "brand" ? "Ask to cancel" : "Ask to stop the job"}</p>
      <p>{preview.sentence}</p>
      <textarea className={`${inputClass} min-h-20`} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Why (both sides and KAIZORA see it)" />
      <p className="text-gray-400">
        {otherSide.charAt(0).toUpperCase() + otherSide.slice(1)} has {state.response_hours} hours to accept, offer a different split, or dispute. With no answer, it&apos;s accepted.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className={dangerButtonClass}
          disabled={busy || !text.trim()}
          onClick={() => void send(viewer === "brand" ? "cancel" : "withdraw", viewer === "brand" ? { note: text } : { reason: text }, "Request sent.")}
        >
          Send the request
        </button>
        <button className={secondaryButtonClass} onClick={() => setMode(null)}>Back</button>
      </div>
    </div>
  );
}

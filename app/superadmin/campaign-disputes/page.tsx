"use client";

// Campaign disputes (Charles 2026-11-16): cancellations one side disputed wait here for KAIZORA's
// decision, with the payment held. Set the creator's share; the refund and the payout go out at once.
// Also the cancellation numbers both sides work with.

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";

type Settings = { responseHours: number; graceHours: number; killFeePercent: number; inProgressPercent: number; autoApproveDays: number };
type Item = {
  id: string;
  status: "open" | "disputed";
  requested_by: "brand" | "creator";
  reason: string;
  response_note: string | null;
  escalation_note?: string | null;
  creator_share_bps: number;
  respond_by: string;
  created_at: string;
  campaign: { id: string; name: string; due_date: string | null; hired_at: string | null } | null;
  payment: { total_cents: number; fee_cents: number; paid_pieces_cents?: number } | null;
  deliverables: Array<{ title: string; status: string }>;
};

const SETTING_LABELS: Record<keyof Settings, string> = {
  responseHours: "Hours to answer a request (no answer accepts it)",
  graceHours: "Hours after hiring a brand can cancel for a full refund",
  killFeePercent: "Kill fee: % the creator keeps when nothing was delivered yet",
  inProgressPercent: "% of a delivered, not yet approved deliverable the creator keeps",
  autoApproveDays: "Days before an unreviewed delivery is approved automatically",
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default function CampaignDisputesPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    adminFetch("/api/admin/campaign-disputes")
      .then(async (res) => ({ ok: res.ok, data: await res.json() }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) return setError(data.error || "Could not load.");
        setItems(data.items);
        setSettings(data.settings);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [version]);

  async function post(label: string, body: Record<string, unknown>) {
    setBusy(label);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/campaign-disputes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "That didn't work.");
      setVersion((v) => v + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-4xl space-y-8 p-6 text-white">
      <div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight font-semibold">Campaign disputes</h1>
        <p className="mt-1 text-sm text-gray-400">
          Cancellations one side disputed. The payment stays held until you decide: set what the creator gets, and the refund and payout go out at once.
        </p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      <section className="space-y-3">
        {items === null ? (
          <p className="text-sm text-gray-400">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-gray-400">No open cancellation requests.</p>
        ) : (
          items.map((item) => <DisputeCard key={item.id} item={item} busy={busy === item.id} onResolve={(bps, note) => post(item.id, { action: "resolve", id: item.id, creator_share_bps: bps, note })} />)
        )}
      </section>

      {settings && (
        <section className="space-y-3 rounded-xl border border-white/10 p-4 bg-[#121214]">
          <h2 className="text-lg font-medium">Cancellation rules</h2>
          {(Object.keys(SETTING_LABELS) as Array<keyof Settings>).map((key) => (
            <label key={key} className="flex items-center justify-between gap-4 text-sm">
              <span className="text-gray-300">{SETTING_LABELS[key]}</span>
              <input
                type="number"
                className="w-24 rounded-lg border border-white/10 bg-black px-2 py-1 text-right"
                value={settings[key]}
                onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
          <button
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium hover:bg-rose-500 disabled:opacity-40"
            disabled={busy === "settings"}
            onClick={() => void post("settings", { action: "settings", settings })}
          >
            Save the rules
          </button>
        </section>
      )}
    </div>
  );
}

function DisputeCard({ item, busy, onResolve }: { item: Item; busy: boolean; onResolve: (bps: number, note: string) => void }) {
  const creatorPart = item.payment ? item.payment.total_cents - item.payment.fee_cents : 0;
  const proposed = Math.round((creatorPart * item.creator_share_bps) / 10000);
  const [dollars, setDollars] = useState((proposed / 100).toFixed(2));
  const [note, setNote] = useState("");
  const cents = Math.round(Number(dollars) * 100);
  // Approved pieces were paid as they were approved (like Fiverr milestones): never less than those.
  const paidPieces = item.payment?.paid_pieces_cents ?? 0;
  const valid = Number.isFinite(cents) && cents >= paidPieces && cents <= creatorPart;
  return (
    <article className="space-y-2 rounded-xl border border-white/10 p-4 text-sm bg-[#121214]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{item.campaign?.name ?? item.id}</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs ${item.status === "disputed" ? "bg-amber-400/15 text-amber-200" : "bg-white/10 text-gray-300"}`}>
          {item.status === "disputed" ? "Disputed: your decision" : `Waiting for an answer until ${new Date(item.respond_by).toLocaleString()}`}
        </span>
      </div>
      <p className="text-gray-300">
        Asked by the {item.requested_by}: “{item.reason}”
      </p>
      {item.response_note && <p className="text-gray-300">Answer: “{item.response_note}”</p>}
      {item.escalation_note && <p className="text-gray-300">Why KAIZORA should decide: “{item.escalation_note}”</p>}
      <p className="text-gray-400">
        Paid {item.payment ? money(item.payment.total_cents) : "nothing"} · proposed for the creator {money(proposed)} of {money(creatorPart)} · hired {item.campaign?.hired_at ? new Date(item.campaign.hired_at).toLocaleDateString() : "?"} · due {item.campaign?.due_date ?? "?"}
      </p>
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {item.deliverables.map((d, i) => (
          <li key={i} className="rounded-full bg-white/5 px-2 py-0.5 text-gray-300">
            {d.title}: {d.status.replace(/_/g, " ")}
          </li>
        ))}
      </ul>
      {item.status === "disputed" && (
        <div className="space-y-2 border-t border-white/10 pt-3">
          <label className="flex flex-wrap items-center gap-2">
            <span className="text-gray-300">The creator gets $</span>
            <input className="w-28 rounded-lg border border-white/10 bg-black px-2 py-1" inputMode="decimal" value={dollars} onChange={(e) => setDollars(e.target.value)} />
            <span className="text-gray-400">
              of {money(creatorPart)}{paidPieces > 0 ? `, at least ${money(paidPieces)} already paid for approved pieces` : ""}; the brand gets the rest back (KAIZORA keeps its fee on the creator&apos;s part).
            </span>
          </label>
          <textarea className="w-full rounded-lg border border-white/10 bg-black px-2 py-1" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note both sides see (optional)" />
          <button
            className="rounded-lg bg-rose-600 px-4 py-2 font-medium hover:bg-rose-500 disabled:opacity-40"
            disabled={busy || !valid}
            onClick={() => {
              if (confirm(`Decide: ${money(cents)} to the creator, the rest back to the brand? The money moves at once.`)) onResolve(creatorPart ? Math.round((cents / creatorPart) * 10000) : 0, note);
            }}
          >
            Decide and move the money
          </button>
        </div>
      )}
    </article>
  );
}

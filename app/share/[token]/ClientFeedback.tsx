"use client";

// A client's notes and decision on a review link that takes feedback. No account: they give their name
// (kept in this browser for next time), comment on files, and approve the set or ask for changes.

import { useState, type FormEvent } from "react";

export interface FeedbackNote {
  id: string;
  library_asset_id: string | null;
  kind: "comment" | "approved" | "changes_requested";
  name: string;
  body: string | null;
  created_at: string;
}

export interface FeedbackDecision {
  title: string;
  step: string;
  open: boolean;
  status: string;
}

const NAME_KEY = "kaizora.share.name";

export function ClientFeedback({
  token,
  password,
  items,
  feedback,
  decision,
  onSent,
}: {
  token: string;
  password: string | null;
  items: Array<{ id: string; title: string }>;
  feedback: FeedbackNote[];
  decision: FeedbackDecision | null;
  onSent: () => void;
}) {
  // Remembered in this browser for next time (this part only renders in the browser).
  const [name, setName] = useState(() => {
    try {
      return window.localStorage.getItem(NAME_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [email, setEmail] = useState("");
  const [body, setBody] = useState("");
  const [assetId, setAssetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const send = async (kind: FeedbackNote["kind"], event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      window.localStorage.setItem(NAME_KEY, name);
    } catch {
      // Private mode.
    }
    const response = await fetch(`/api/share/${encodeURIComponent(token)}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, name, email: email || null, kind, body: body || null, asset_id: kind === "comment" && assetId ? assetId : null }),
    });
    const result = (await response.json().catch(() => ({}))) as { status?: string; error?: string };
    setBusy(false);
    if (!response.ok) {
      setMessage({ tone: "error", text: result.error ?? (result.status === "rate_limited" ? "That's a lot of notes at once. Wait a few minutes." : "Your note couldn't be sent. Try again.") });
      return;
    }
    setBody("");
    setMessage({ tone: "ok", text: kind === "approved" ? "Approved. The team has been told." : kind === "changes_requested" ? "Sent. The team has your changes." : "Comment sent." });
    onSent();
  };

  const titleOf = (id: string | null) => (id ? items.find((i) => i.id === id)?.title ?? "a file" : null);

  return (
    <section className="mb-8 rounded-2xl border border-white/10 bg-[#121214] p-4 md:p-6" aria-labelledby="feedback-title">
      <h2 id="feedback-title" className="text-lg font-semibold text-white">
        {decision?.open ? `Your review: ${decision.step}` : "Comments"}
      </h2>
      <p className="mt-1 text-sm text-gray-400">
        {decision?.open
          ? "Look through the files, leave notes on any of them, then approve the set or ask for changes."
          : decision && decision.status === "approved"
            ? "This set is approved. You can still leave a comment."
            : "Leave notes for the team on the whole set or on one file."}
      </p>

      {feedback.length > 0 && (
        <ul className="mt-4 space-y-3">
          {feedback.map((note) => (
            <li key={note.id} className="text-sm">
              <p className="text-gray-300">
                <span className="text-white">{note.name}</span>{" "}
                {note.kind === "approved" ? <span className="text-emerald-300">approved</span> : note.kind === "changes_requested" ? <span className="text-rose-300">asked for changes</span> : "commented"}
                {titleOf(note.library_asset_id) ? ` on ${titleOf(note.library_asset_id)}` : ""}
                <span className="text-gray-500"> · {new Date(note.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              </p>
              {note.body && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-white/[0.03] px-3 py-2 text-gray-200">{note.body}</p>}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => send("comment", e)} className="mt-5 grid gap-3 md:grid-cols-2">
        <label className="block text-xs text-gray-400">
          Your name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white focus:border-white/30 focus:outline-none" />
        </label>
        <label className="block text-xs text-gray-400">
          Email (optional, so the team can reply)
          <input type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white focus:border-white/30 focus:outline-none" />
        </label>
        <label className="block text-xs text-gray-400 md:col-span-2">
          About
          <select value={assetId} onChange={(e) => setAssetId(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white">
            <option value="">The whole set</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-gray-400 md:col-span-2">
          Your note
          <textarea rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full resize-y rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white focus:border-white/30 focus:outline-none" />
        </label>
        {message && (
          <p role="status" className={`rounded-xl border px-3 py-2 text-sm md:col-span-2 ${message.tone === "ok" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100" : "border-red-500/40 bg-red-500/10 text-red-200"}`}>
            {message.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button type="submit" disabled={busy || !name.trim() || !body.trim()} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-gray-100 hover:border-white/30 disabled:opacity-50">
            Send comment
          </button>
          {decision?.open && (
            <>
              <button type="button" disabled={busy || !name.trim()} onClick={() => send("approved")} className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
                Approve the set
              </button>
              <button type="button" disabled={busy || !name.trim() || !body.trim()} onClick={() => send("changes_requested")} className="rounded-xl border border-rose-400/40 px-4 py-2 text-sm text-rose-100 hover:bg-rose-500/10 disabled:opacity-50">
                Ask for changes
              </button>
            </>
          )}
        </div>
      </form>
    </section>
  );
}

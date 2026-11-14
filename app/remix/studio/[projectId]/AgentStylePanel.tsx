"use client";

// What the Kaizora Agent has learned about the creator (creatorStyle.ts): their style, line by
// line, and their recent corrections in their own words. They can remove any of it, or forget
// everything. It is stored information about them, so it is theirs to see and clear.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";

type Correction = { brief: string; said: string; at: string };
type Style = { available: boolean; lines: string[]; corrections: Correction[]; evidence: number; updated_at: string | null };

export default function AgentStylePanel({ onClose }: { onClose: () => void }) {
  const [style, setStyle] = useState<Style | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ style: Style }>("/api/remix/style")
      .then((d) => !cancelled && setStyle(d.style))
      .catch(() => !cancelled && setStyle({ available: false, lines: [], corrections: [], evidence: 0, updated_at: null }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function edit(key: string, body: Record<string, unknown>) {
    setBusy(key);
    try {
      const d = await remixFetch<{ style: Style }>("/api/remix/style", { method: "PATCH", body });
      setStyle(d.style);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not remove it.");
    } finally {
      setBusy(null);
    }
  }

  async function forgetAll() {
    setBusy("all");
    try {
      await remixFetch("/api/remix/style", { method: "DELETE" });
      setStyle((s) => (s ? { ...s, lines: [], corrections: [], evidence: 0 } : s));
      setConfirming(false);
      showGlobalToast("success", "The agent has forgotten what it learned about you.");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not clear it.");
    } finally {
      setBusy(null);
    }
  }

  const empty = style && style.lines.length === 0 && style.corrections.length === 0;

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/75 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-style-title"
        onClick={(e) => e.stopPropagation()}
        className="kz-rise flex flex-col w-full max-w-2xl h-[min(82vh,760px)] rounded-2xl bg-[#131315] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-3 px-5 h-14 flex-shrink-0 border-b border-white/[0.06]">
          <h2 id="agent-style-title" className="text-[15px] font-medium text-white">What the agent knows about you</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" aria-hidden />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6" data-lenis-prevent>
          <p className="text-[13px] leading-relaxed text-gray-300">
            The agent learns from the changes you ask for on a result and from the results you save. It uses this to understand what you mean
            and to make what you like. Only you and the agent see it. Remove anything that&apos;s wrong, or forget all of it.
          </p>

          {style === null ? (
            <div className="grid place-items-center py-12"><Dots /></div>
          ) : !style.available ? (
            <p className="text-[13px] text-gray-400">Learning isn&apos;t switched on for this studio yet.</p>
          ) : empty ? (
            <p className="text-[13px] text-gray-400">
              Nothing yet. Ask for a change on one of your results, or save one to your library, and the agent starts learning your style.
            </p>
          ) : (
            <>
              {style.lines.length > 0 && (
                <section aria-labelledby="style-lines">
                  <h3 id="style-lines" className="mb-2 text-[13px] font-medium text-white">Your style</h3>
                  <ul className="space-y-1.5">
                    {style.lines.map((line) => (
                      <li key={line} className="flex items-start gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
                        <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-gray-200">{line.replace(/^-\s*/, "")}</span>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void edit(`line:${line}`, { removeLine: line })}
                          aria-label={`Remove: ${line.replace(/^-\s*/, "")}`}
                          className="p-1 rounded-md text-gray-400 hover:text-red-300 hover:bg-white/[0.06] disabled:opacity-50"
                        >
                          {busy === `line:${line}` ? <Dots /> : <Trash2 className="w-3.5 h-3.5" aria-hidden />}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {style.corrections.length > 0 && (
                <section aria-labelledby="style-corrections">
                  <h3 id="style-corrections" className="mb-2 text-[13px] font-medium text-white">Changes you asked for</h3>
                  <ul className="space-y-1.5">
                    {style.corrections.map((c) => (
                      <li key={`${c.at}:${c.said}`} className="flex items-start gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] text-gray-200">&ldquo;{c.said}&rdquo;</span>
                          {c.brief && <span className="mt-0.5 block text-[12px] text-gray-400 line-clamp-2">On: {c.brief}</span>}
                          <span className="mt-0.5 block text-[11px] text-gray-400">{new Date(c.at).toLocaleDateString()}</span>
                        </span>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void edit(`c:${c.at}`, { removeCorrection: { at: c.at, said: c.said } })}
                          aria-label={`Remove the correction: ${c.said}`}
                          className="p-1 rounded-md text-gray-400 hover:text-red-300 hover:bg-white/[0.06] disabled:opacity-50"
                        >
                          {busy === `c:${c.at}` ? <Dots /> : <Trash2 className="w-3.5 h-3.5" aria-hidden />}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
        {style?.available && !empty && (
          <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/[0.06]">
            {confirming ? (
              <>
                <span className="mr-auto text-[12px] text-gray-300">Forget everything it learned about you?</span>
                <button type="button" onClick={() => setConfirming(false)} className="h-8 px-3 text-[12px] text-gray-300 hover:text-white">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void forgetAll()}
                  className="h-8 px-3 rounded-lg bg-red-500/90 hover:bg-red-500 text-[12px] font-medium text-white disabled:opacity-50"
                >
                  {busy === "all" ? <Dots /> : "Forget everything"}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className="h-8 px-3 rounded-lg border border-white/10 text-[12px] text-gray-300 hover:text-white hover:border-white/20">
                Forget everything
              </button>
            )}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
